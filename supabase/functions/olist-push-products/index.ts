// Olist ERP (Tiny, API v3): envia produtos do Cartzy para o Tiny (paridade com o "enviar produto" do Bling).
// Ações (usuário da empresa ou super admin):
//   count   quantos produtos ativos ainda não têm vínculo com o Tiny e quantos já têm (para atualizar preço).
//   push    até 15 produtos sem vínculo por chamada (cursor after_id): vincula se o código já existe no Tiny, senão
//           cadastra como produto simples SEM estoque inicial (o saldo continua vindo do Tiny). Variações viram produtos simples;
//           o produto "pai" de variações não é enviado.
//   prices  até 20 produtos vinculados por chamada (cursor after_id): atualiza preço e preço promocional no Tiny.
// Ritmo: a Olist limita a 60 requisições por minuto, então cada chamada é pequena e o painel repete até acabar.
// Quem chama: a tela Integrações > Olist ERP (botões de enviar produtos e atualizar preços), repetindo até "done".
// Tabelas: integration_olist (confere se está ativa) e products. Envio ao Tiny: _shared/olist-push.ts.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
import { authorizeTenantCaller, guardResponse } from "../_shared/auth-guard.ts";
import { linkOrCreateOlistProduct, pushOlistPrice } from "../_shared/olist-push.ts";

/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
/** Monta resposta JSON com CORS. */
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
// Ajudantes: número seguro e pausa em milissegundos
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Entre os ids recebidos, devolve os que são "pai" de variações (têm produtos filhos apontando para eles). */
async function parentIdsAmong(supabase: any, tenantId: string, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const { data } = await supabase.from("products").select("parent_product_id").eq("tenant_id", tenantId).in("parent_product_id", ids).limit(5000);
  return new Set((data || []).map((r: any) => Number(r.parent_product_id)));
}

// ===== Seção: Entrada da função =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const tenantId = String(body.tenant_id ?? "").trim();
    if (!tenantId) return json({ success: false, error: "tenant_id é obrigatório" }, 400);
    const guard = await authorizeTenantCaller(req, supabase, tenantId);
    if (!guard.ok) return guardResponse(guard, corsHeaders);
    const { data: integ } = await supabase.from("integration_olist").select("is_active").eq("tenant_id", tenantId).maybeSingle();
    if (!integ?.is_active) return json({ success: false, error: "A Olist não está conectada para esta empresa." });

    const action = String(body.action ?? "");
    const afterId = Math.max(0, Math.floor(num(body.after_id)));

    // Contagem de produtos ativos com e sem vínculo
    if (action === "count") {
      const base = () => supabase.from("products").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("is_active", true);
      const [semVinculo, comVinculo] = await Promise.all([base().is("olist_product_id", null), base().not("olist_product_id", "is", null)]);
      return json({ success: true, unlinked: semVinculo.count || 0, linked: comVinculo.count || 0 });
    }

    // Envia/vincula até 15 produtos sem vínculo a partir do cursor
    if (action === "push") {
      const { data: rows } = await supabase.from("products").select("id, code, sku_erp, name")
        .eq("tenant_id", tenantId).eq("is_active", true).is("olist_product_id", null).gt("id", afterId).order("id").limit(15);
      const list = rows || [];
      const parents = await parentIdsAmong(supabase, tenantId, list.map((r: any) => Number(r.id)));
      let created = 0, linked = 0, skipped = 0;
      const errors: string[] = [];
      const started = Date.now();
      let last = afterId;
      for (const p of list) {
        if (Date.now() - started > 90_000) break;
        last = Number(p.id);
        if (parents.has(Number(p.id))) { skipped++; continue; } // produto "pai": as variações é que vão
        const r = await linkOrCreateOlistProduct(supabase, tenantId, Number(p.id), true);
        if (r.id) { if (r.created) created++; else linked++; } else errors.push(r.error || `Produto ${p.code || p.id}`);
        await sleep(2000); // até 2 requisições por produto: fica abaixo de 60/min
      }
      const done = list.length < 15 && last === Number(list[list.length - 1]?.id ?? last);
      return json({ success: true, created, linked, skipped, errors: errors.slice(0, 10), next_after_id: last, done: done || list.length === 0 });
    }

    // Atualiza preço e promoção no Tiny de até 20 produtos vinculados a partir do cursor
    if (action === "prices") {
      const { data: rows } = await supabase.from("products").select("id, olist_product_id, price, promotional_price")
        .eq("tenant_id", tenantId).eq("is_active", true).not("olist_product_id", "is", null).gt("id", afterId).order("id").limit(20);
      const list = rows || [];
      let updated = 0;
      const errors: string[] = [];
      let last = afterId;
      const started = Date.now();
      for (const p of list) {
        if (Date.now() - started > 90_000) break;
        last = Number(p.id);
        const r = await pushOlistPrice(supabase, tenantId, p);
        if (r.ok) updated++; else if (r.error && r.error !== "Sem vínculo ou sem preço") errors.push(`#${p.id}: ${r.error}`);
        await sleep(1100);
      }
      return json({ success: true, updated, errors: errors.slice(0, 10), next_after_id: last, done: list.length < 20 && last === Number(list[list.length - 1]?.id ?? last) || list.length === 0 });
    }

    return json({ success: false, error: "Ação inválida" }, 400);
  } catch (e) {
    console.error("[olist-push-products]", (e as Error).message);
    return json({ success: false, error: "Erro interno" }, 500);
  }
});
