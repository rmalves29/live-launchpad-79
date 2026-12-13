// Mensagens de WhatsApp dos pedidos da Loja da Live (source = 'live_shop').
// O lojista escolhe, na página Loja da Live > WhatsApp, quais mensagens saem e com qual texto.
// Sem configuração para o tipo = comportamento padrão (template normal da loja).
// deno-lint-ignore-file no-explicit-any

/**
 * live-whatsapp.ts — Diz se uma mensagem de WhatsApp de pedido da Loja da Live deve usar texto próprio ou ser desligada.
 * Quem usa: Edge Functions zapi-send-item-added, zapi-send-paid-order e zapi-send-tracking.
 * Tabelas: orders (campo source) e live_shop_whatsapp (configuração por tipo de mensagem).
 */

/** Resposta: se o pedido é da live, se a mensagem foi desligada e o texto próprio (ou null). */
export type LiveTemplateOverride = {
  /** true quando o pedido é da Loja da Live e existe configuração própria para este tipo */
  isLive: boolean;
  /** true = o lojista desligou esta mensagem para pedidos da live */
  disabled: boolean;
  /** texto próprio da live (null = usa o template normal da loja) */
  content: string | null;
};

/** Resposta padrão "não é da live": segue o envio normal. */
const NONE: LiveTemplateOverride = { isLive: false, disabled: false, content: null };

/**
 * Consulta se o pedido veio da Loja da Live e, se sim, a configuração do lojista para esse tipo de mensagem
 * (item adicionado, pedido pago ou rastreio). Qualquer erro devolve "não é da live".
 */
export async function liveTemplateOverride(
  supabase: any,
  tenantId: string,
  orderId: number | string | null | undefined,
  type: "ITEM_ADDED" | "PAID_ORDER" | "TRACKING",
): Promise<LiveTemplateOverride> {
  try {
    if (!orderId || !tenantId) return NONE;
    // Só pedidos com origem "live_shop" têm regra própria
    const { data: order } = await supabase
      .from("orders")
      .select("source")
      .eq("id", orderId)
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (order?.source !== "live_shop") return NONE;

    // Busca a configuração da loja para esse tipo; sem configuração = usa o template normal
    const { data: cfg } = await supabase
      .from("live_shop_whatsapp")
      .select("is_active, content")
      .eq("tenant_id", tenantId)
      .eq("message_type", type)
      .maybeSingle();
    if (!cfg) return { isLive: true, disabled: false, content: null };

    const content = typeof cfg.content === "string" && cfg.content.trim() ? cfg.content : null;
    return { isLive: true, disabled: cfg.is_active === false, content };
  } catch (e: any) {
    console.warn("[live-whatsapp] override lookup failed:", e?.message || e);
    return NONE; // nunca bloqueia o envio normal por falha na consulta
  }
}
