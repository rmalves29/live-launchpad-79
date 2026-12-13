// Checkout — resumo do valor que vai ser cobrado (fase 2 da unificação dos checkouts, 06/12/2026).
//
// A tela do checkout pergunta aqui o total em vez de calcular sozinha. A conta é a mesma da create-payment
// (_shared/cobranca-pedidos.ts), então o que a cliente vê é o que ela paga — inclusive com vários pedidos,
// cupom e Pix juntos (antes a tela mostrava alguns centavos a menos nesse caso).
//
// Não grava nada. Só responde para pedidos da loja, em aberto, do telefone informado (quem não sabe o telefone
// da cliente não consegue ler o valor dos pedidos dela só chutando números de pedido).
// Quem chama: checkout público (pages/pedidos/PublicCheckout.tsx e components/checkout/ResumoValores.tsx).
// Usa: tabela orders e a conta de _shared/cobranca-pedidos.ts. Limite anti-abuso: 120 chamadas a cada 60 segundos.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { carregarPedidosParaCobranca, resumoDaCobranca } from "../_shared/cobranca-pedidos.ts";

// ===== Seção: Configuração e utilitários =====
/** Cabeçalhos CORS: liberam a chamada vinda do navegador (qualquer origem). */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Monta a resposta JSON com os cabeçalhos CORS e o status HTTP informado. */
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

/** Confere se o valor tem o formato de UUID (id da loja). */
const isUuid = (v: unknown) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
/** Deixa só os números de um valor (usado no telefone). */
const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/** Mesmo telefone: compara os 8 últimos dígitos (o banco guarda com e sem 55/9º dígito). */
function mesmoTelefone(a: unknown, b: unknown): boolean {
  const x = digitos(a), y = digitos(b);
  if (x.length < 8 || y.length < 8) return false;
  return x.slice(-8) === y.slice(-8);
}

// ===== Seção: Rota principal (POST) =====
/** Recebe tenant_id, order_ids, phone, coupon_code, payment_method e shipping_cost; devolve o resumo do total. */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Método não permitido" }, 405);

  try {
    // Cliente com chave de serviço + limite de chamadas por IP
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const limitado = await enforceRateLimit(req, sb, "checkout-resumo", 120, 60);
    if (limitado) return limitado;

    // Lê o corpo e limpa a lista de pedidos (só números inteiros positivos, no máximo 50)
    const body = await req.json().catch(() => ({}));
    const tenantId = body?.tenant_id;
    const ids: number[] = (Array.isArray(body?.order_ids) ? body.order_ids : [])
      .map((x: unknown) => Number(x))
      .filter((x: number) => Number.isInteger(x) && x > 0)
      .slice(0, 50);
    if (!isUuid(tenantId) || ids.length === 0 || digitos(body?.phone).length < 8) {
      return json({ ok: false, error: "Dados incompletos" }, 400);
    }

    // Segurança: todos os pedidos têm que ser da loja, estar em aberto e ser do mesmo telefone informado
    const { data: donos } = await sb
      .from("orders")
      .select("id, tenant_id, customer_phone, is_paid, is_cancelled")
      .in("id", ids);
    const validos = (donos || []).filter((o: any) =>
      o.tenant_id === tenantId && !o.is_paid && !o.is_cancelled && mesmoTelefone(o.customer_phone, body.phone)
    );
    if (validos.length !== new Set(ids).size) {
      return json({ ok: false, error: "Pedido não encontrado" }, 404);
    }

    // Calcula o total com a mesma regra da create-payment (cupom, Pix, promoção e frete)
    const pedidos = await carregarPedidosParaCobranca(sb, ids);
    const frete = Number(body?.shipping_cost);
    const r = await resumoDaCobranca(sb, {
      tenantId,
      pedidos,
      codigo: typeof body?.coupon_code === "string" ? body.coupon_code.slice(0, 50) : null,
      metodo: typeof body?.payment_method === "string" ? body.payment_method.slice(0, 20) : null,
      frete: Number.isFinite(frete) && frete > 0 ? frete : 0,
    });
    // Devolve os valores separados para a tela montar o resumo
    return json({
      ok: true,
      subtotal: r.subtotal,
      pix: r.pix,
      pix_percent: r.pixPercent,
      cupom: r.cupom,
      promocao: r.promocao,
      desconto: r.desconto,
      codigo: r.codigo,
      frete: r.frete,
      total: r.total,
      pedidos: r.parcelas.map((p) => ({ id: p.id, total: p.total })),
    });
  } catch (e) {
    console.error("[checkout-resumo]", e);
    return json({ ok: false, error: "Erro ao calcular" }, 500);
  }
});
