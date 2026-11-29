// Loja da Live: upsell "Só aparece uma vez". A loja escolhe um produto e um desconto (%).
// Regra de valor (servidor): o desconto vale em 1 unidade do produto (ou de uma variação dele) e só quando o pedido
// tem outro produto junto. A unidade com desconto conta como preço promocional e fica fora do preço por quantidade.

export type UpsellConfig = { enabled: boolean; product_id: number; discount_pct: number };

/** features.upsell. Faltou produto ou desconto válido (1 a 90%) = desligado. */
// deno-lint-ignore no-explicit-any
export function upsellConfig(raw: any): UpsellConfig {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const id = Math.floor(Number(r.product_id));
  const pct = Math.round(Number(r.discount_pct) * 100) / 100;
  const okId = Number.isFinite(id) && id > 0;
  const okPct = Number.isFinite(pct) && pct >= 1 && pct <= 90;
  return { enabled: r.enabled === true && okId && okPct, product_id: okId ? id : 0, discount_pct: okPct ? pct : 0 };
}

export type UpsellLine = { product_id: number; parent_id?: number | null; price: number; qty: number };

/**
 * Índice da linha que recebe o desconto e o novo preço unitário dela (null = não se aplica).
 * Linha única por produto: com qty > 1, o desconto de 1 unidade é diluído no preço unitário (arredondado para baixo).
 */
export function applyUpsell(lines: UpsellLine[], cfg: UpsellConfig): { index: number; unit: number; saving: number } | null {
  if (!cfg.enabled) return null;
  const isTarget = (l: UpsellLine) => Number(l.product_id) === cfg.product_id || (l.parent_id != null && Number(l.parent_id) === cfg.product_id);
  const index = lines.findIndex((l) => isTarget(l) && Math.floor(Number(l.qty) || 0) >= 1 && Number(l.price) > 0);
  if (index < 0) return null;
  // precisa de outro produto (que não seja o da oferta nem variação dele) no pedido
  if (!lines.some((l, i) => i !== index && !isTarget(l) && Math.floor(Number(l.qty) || 0) >= 1)) return null;
  const l = lines[index];
  const qty = Math.floor(Number(l.qty));
  const c = Math.round(Number(l.price) * 100);
  const off = Math.round((c * cfg.discount_pct) / 100);
  const unitC = Math.floor((c * qty - off) / qty);
  return { index, unit: unitC / 100, saving: (c * qty - unitC * qty) / 100 };
}
