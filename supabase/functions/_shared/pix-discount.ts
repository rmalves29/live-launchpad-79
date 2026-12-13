// Shared helper: resolve PIX discount on the server side.
// This is the source of truth — frontend values are advisory only.
//
// O desconto vem SEMPRE do gateway que vai cobrar o pedido (ver payment-provider.ts):
//   InfinitePay > Pagar.me > Mercado Pago.
// Se esse gateway não tem desconto configurado, não há desconto (nunca usa o de outro gateway).
//
// Returns { percent, value, source } where:
//   - percent is the configured discount % (0 if none / not PIX)
//   - value   is round(productsSubtotal * percent / 100, 2 decimals)
//   - source  is the provider name that supplied the discount, or null

//
// Quem usa: Edge Functions create-payment e create-infinitepay-payment, e _shared/cobranca-pedidos.ts.
// Tabelas lidas: integration_pagarme, integration_mp e integration_infinitepay (campo pix_discount_percent).
// deno-lint-ignore-file no-explicit-any
import { chargingProvider } from "./payment-provider.ts";

/** Resultado: porcentagem, valor em reais do desconto e gateway de onde veio. */
export type PixDiscountResult = {
  percent: number;
  value: number;
  source: string | null;
};

/** Converte texto ou número em número; inválido devolve o valor padrão. */
function toNum(v: unknown, fallback = 0): number {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** Arredonda para 2 casas (centavos). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Resolve the PIX discount for a tenant. Always recalculates server-side.
 *
 * @param sb              Supabase service-role client
 * @param tenantId        UUID of the tenant
 * @param paymentMethod   Payment method chosen by the customer ("pix", "card", etc.)
 * @param productsSubtotal Sum of (unit_price * qty) of the cart products (no shipping, no other discounts)
 */
export async function resolvePixDiscount(
  sb: any,
  tenantId: string,
  paymentMethod: string | null | undefined,
  productsSubtotal: number,
): Promise<PixDiscountResult> {
  const empty: PixDiscountResult = { percent: 0, value: 0, source: null };

  if (!tenantId) return empty;

  // Discount only applies when the customer is paying via PIX.
  const method = String(paymentMethod || "").toLowerCase().trim();
  if (method !== "pix") return empty;

  const subtotal = toNum(productsSubtotal, 0);
  if (subtotal <= 0) return empty;

  try {
    // Busca em paralelo as três integrações de pagamento da loja
    const [pagarmeRes, mpRes, infRes] = await Promise.all([
      sb.from("integration_pagarme")
        .select("pix_discount_percent, is_active, api_key")
        .eq("tenant_id", tenantId)
        .maybeSingle(),
      sb.from("integration_mp")
        .select("pix_discount_percent, is_active, access_token")
        .eq("tenant_id", tenantId)
        .maybeSingle(),
      sb.from("integration_infinitepay")
        .select("pix_discount_percent, is_active, handle")
        .eq("tenant_id", tenantId)
        .maybeSingle(),
    ]);

    // Escolhe o gateway que vai cobrar e usa só a porcentagem dele
    const rows = {
      pagarme: pagarmeRes?.data,
      mercado_pago: mpRes?.data,
      infinitepay: infRes?.data,
    };
    const source = chargingProvider(rows);
    const percent = source ? toNum(rows[source]?.pix_discount_percent) : 0;

    if (percent <= 0) return empty;

    // Calcula o valor do desconto sobre o subtotal dos produtos
    const value = round2((subtotal * percent) / 100);
    console.log(
      `[pix-discount] tenant=${tenantId} method=${method} subtotal=${subtotal.toFixed(2)} ` +
        `percent=${percent}% value=${value.toFixed(2)} source=${source}`,
    );
    return { percent, value, source };
  } catch (err) {
    console.error("[pix-discount] resolvePixDiscount failed:", err);
    return empty;
  }
}
