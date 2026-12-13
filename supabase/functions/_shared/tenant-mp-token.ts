// Token do Mercado Pago da própria loja (integration_mp) e a resposta padrão quando a loja não tem gateway.
// Quem usa: Edge Functions create-payment e mp-webhook, e _shared/payment-provider.ts.

/** Linha da integração do Mercado Pago da loja (só os campos usados aqui). */
type TenantMpIntegration = {
  is_active?: boolean | null;
  access_token?: string | null;
} | null | undefined;

// Tokens da plataforma nunca são aceitos para pagamentos de pedidos de lojas.
export function getActiveTenantMpToken(integration: TenantMpIntegration): string | null {
  if (!integration?.is_active) return null;
  return integration.access_token?.trim() || null;
}

/** Texto mostrado quando a loja não tem nenhum sistema de pagamento ativo. */
export const MISSING_PAYMENT_PROVIDER_ERROR =
  "Não há sistema de pagamento cadastrado.";

/** Resposta HTTP (status 200, success false) avisando que não há sistema de pagamento cadastrado. */
export function missingPaymentProviderResponse(headers: HeadersInit): Response {
  return new Response(JSON.stringify({ success: false, error: MISSING_PAYMENT_PROVIDER_ERROR }), {
    status: 200,
    headers,
  });
}