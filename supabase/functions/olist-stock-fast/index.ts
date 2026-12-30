// Estoque Olist → Cartzy, conferência rápida (agendador a cada 1 minuto).
// Lê o estoque da Olist em páginas de 100 (GET /estoque), continua de onde parou na rodada anterior e corrige no Cartzy
// os produtos ligados. Com 30 páginas por rodada, uma loja com 6.000 produtos na Olist dá a volta completa em ~2-3 min.
// A conferência geral (erp-stock-reconcile, a cada 15 min) continua rodando como garantia.
//
// Regras:
//  - Mesmas regras de saldo da conferência geral (_shared/erp-stock-apply.ts): saldo do ERP − reservado no Cartzy,
//    produto pai de variações não recebe estoque, nunca cria nem apaga produto.
//  - Só lojas com Olist ativa (status "ativa"); quem precisa reautorizar fica de fora, para não forçar renovação de token.
//  - Só depois da primeira volta completa da conferência geral (trava de segurança) e se a loja não estiver pausada.
//  - Uma rodada por loja de cada vez (trava de 2 min), para duas rodadas não lerem as mesmas páginas.
//  - Até 30 leituras por minuto por loja (a Olist aceita 60); a outra metade fica para pedidos e cadastros.
//
// Chamadas aceitas: só o agendador (x-olist-cron-secret) ou a service role. Com { tenant_id } roda só aquela loja.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
import { olistRequest } from "../_shared/olist.ts";
import { olistItemSaldo, olistSweepStep, stockDepositIds } from "../_shared/olist-stock.ts";
import { matchAndApply, touchStockState, type Ctx } from "../_shared/erp-stock-apply.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const norm = (v: any) => String(v ?? "").trim();

const RUN_BUDGET_MS = 50_000;   // o agendador chama a cada 60 s
const PAGES = 30;               // páginas de 100 por loja e rodada
const LOCK_MS = 120_000;

async function depositId(supabase: any, tenantId: string, integ: any): Promise<number> {
  const id = num(integ.deposit_id);
  if (id) return id;
  const r = await olistRequest(supabase, tenantId, "GET", "/depositos");
  const lista: any[] = Array.isArray(r.data) ? r.data : r.data?.itens || r.data?.data || [];
  const padrao = lista.find((d) => d?.padrao) || (lista.length === 1 ? lista[0] : null);
  return num(padrao?.id);
}

async function runTenant(supabase: any, integ: any, deadline: number) {
  const tenantId = integ.tenant_id as string;
  const { data: state } = await supabase.from("erp_stock_sync_state").select("*").eq("tenant_id", tenantId).eq("erp", "olist").maybeSingle();
  const st = state || {};
  if (st.paused_reason && !st.safety_ack) return { tenantId, skipped: "pausada" };
  if (!st.last_full_cycle_at && !st.safety_ack) return { tenantId, skipped: "aguardando_volta_completa" };

  // trava: uma rodada por loja de cada vez
  const now = new Date();
  const lockLimit = new Date(now.getTime() - LOCK_MS).toISOString();
  const { data: claimed } = await supabase.from("erp_stock_sync_state")
    .update({ fast_lock_at: now.toISOString() })
    .eq("tenant_id", tenantId).eq("erp", "olist")
    .or(`fast_lock_at.is.null,fast_lock_at.lt.${lockLimit}`)
    .select("tenant_id").maybeSingle();
  if (!claimed) return { tenantId, skipped: "rodada_anterior_em_andamento" };

  const out: Record<string, any> = { tenantId };
  try {
    const dep = await depositId(supabase, tenantId, integ);
    if (!dep) return { tenantId, skipped: "sem_deposito" };
    const ids = stockDepositIds(dep, integ.extra_deposit_ids);
    const ctx: Ctx = { supabase, tenantId, erp: "olist", state: st, deadline };
    let offset = num(st.fast_cursor), changed = 0, lidos = 0, voltas = 0, erro: string | null = null;
    for (let page = 0; page < PAGES && Date.now() < deadline; page++) {
      const r = await olistRequest(supabase, tenantId, "GET", `/estoque?limit=100&offset=${offset}`);
      if (!r.ok) { erro = `A Olist respondeu ${r.status} ao ler o estoque.`; break; }
      const itens: any[] = r.data?.itens || [];
      lidos += itens.length;
      const rows = itens
        .map((i) => ({ ext: num(i.idProduto), sku: norm(i.sku), saldo: olistItemSaldo(i, ids, !!integ.use_multiempresa) }))
        .filter((x) => x.ext > 0 && x.saldo !== null) as Array<{ ext: number; sku: string; saldo: number }>;
      changed += (await matchAndApply(ctx, rows, "olist_product_id")).changed;
      const step = olistSweepStep(offset, itens.length);
      offset = step.next;
      if (step.wrapped) {
        // fim da lista: registra a volta completa e para; a próxima rodada recomeça do início
        voltas++;
        await touchStockState(supabase, tenantId, "olist", { fast_full_cycle_at: new Date().toISOString() });
        break;
      }
    }
    const patch: Record<string, any> = { fast_cursor: offset, fast_last_run_at: now.toISOString(), fast_changes: changed, fast_error: erro };
    if (changed > 0) patch.last_change_at = new Date().toISOString();
    await touchStockState(supabase, tenantId, "olist", patch);
    Object.assign(out, { lidos, changed, voltas, cursor: offset, erro });
  } finally {
    await supabase.from("erp_stock_sync_state").update({ fast_lock_at: null }).eq("tenant_id", tenantId).eq("erp", "olist");
  }
  return out;
}

Deno.serve(async (req) => {
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const body = await req.json().catch(() => ({}));
  const started = Date.now();

  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  let system = Boolean(serviceKey && bearer && bearer === serviceKey);
  if (!system) {
    const cronSecret = req.headers.get("x-olist-cron-secret") || "";
    if (/^[a-f0-9]{64}$/.test(cronSecret)) {
      const { data, error } = await supabase.rpc("olist_cron_authorized", { p_secret: cronSecret });
      system = !error && data === true;
    }
  }
  if (!system) return json({ error: "Nao autorizado" }, 403);

  let q = supabase.from("integration_olist").select("tenant_id, deposit_id, extra_deposit_ids, use_multiempresa").eq("is_active", true).eq("status", "ativa");
  if (body?.tenant_id) q = q.eq("tenant_id", norm(body.tenant_id));
  const { data: lojas } = await q;
  const deadline = started + RUN_BUDGET_MS;
  // cada loja tem o próprio limite na Olist: rodam em paralelo
  const result = await Promise.all((lojas || []).map((integ: any) =>
    runTenant(supabase, integ, deadline).catch((e) => ({ tenantId: integ.tenant_id, error: String((e as any)?.message || e).slice(0, 200) }))));
  console.log("[olist-stock-fast]", JSON.stringify(result).slice(0, 3000));
  return json({ ok: true, ms: Date.now() - started, result });
});
