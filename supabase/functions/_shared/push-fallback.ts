// Helper compartilhado: dispara push antes do envio WhatsApp.
// Se um push for entregue com sucesso, o WhatsApp deve ser suprimido.
// Espelha as variáveis usadas nos templates de WhatsApp da tabela `whatsapp_templates`.
// Quem usa: zapi-send-item-added, zapi-send-paid-order, zapi-send-tracking, zapi-send-product-canceled e waitlist-process-next.
// Chama a Edge Function push-dispatch (que decide e envia a notificação push).

/** Tipos de mensagem que podem ir por push no lugar do WhatsApp. */
type TemplateType =
  | "cart_item_added"
  | "cart_item_removed"
  | "order_paid"
  | "tracking_code"
  | "waitlist"
  | "blocked_customer"
  | "instagram_signup";

/** Dados para tentar o push: loja, tipo, cliente (telefone ou id) e variáveis do texto. */
export interface TryPushArgs {
  tenantId: string;
  templateType: TemplateType;
  customerPhone?: string | null;
  customerId?: number | null;
  vars?: Record<string, string | number | undefined | null>;
}

/**
 * Tenta mandar a notificação push antes do WhatsApp (espera até 5 s).
 * Devolve true só se o push foi entregue (aí o WhatsApp não deve sair); qualquer erro devolve false.
 */
export async function tryPushBeforeWhatsApp(args: TryPushArgs): Promise<boolean> {
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return false;

    // Converte as variáveis em texto (vazio quando não tem valor)
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(args.vars || {})) {
      vars[k] = v == null ? "" : String(v);
    }

    // Chama a função push-dispatch com a chave de serviço
    const res = await fetch(`${supabaseUrl}/functions/v1/push-dispatch`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
      },
      body: JSON.stringify({
        tenant_id: args.tenantId,
        template_type: args.templateType,
        customer_phone: args.customerPhone || null,
        customer_id: args.customerId ?? null,
        vars,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({}));
    return Boolean(data?.sent_push);
  } catch (e) {
    console.warn("[push-fallback] erro invocando push-dispatch:", (e as any)?.message || e);
    return false;
  }
}
