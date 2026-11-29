// Loja da Live: preço por quantidade ("3 peças = R$ 99,90") e frete grátis a partir de X itens.
// ESTE ARQUIVO EXISTE IGUAL EM DOIS LUGARES: supabase/functions/_shared/live-qty-tiers.ts (servidor) e
// src/lib/live-qty-tiers.ts (vitrine). Mude os dois juntos; o teste tests/live-qty-tiers.test.mjs confere que são iguais.
//
// Regra: vale a MAIOR faixa que cabe na quantidade de peças elegíveis (uma vez só) e o resto sai pelo preço normal.
// Ex.: faixas 3 e 5, carrinho com 7 peças => faixa de 5 + 2 peças a preço normal. A faixa só entra se sair mais barata
// que o preço normal das peças que ela cobre; se a maior não compensar, tenta a menor seguinte.
// A faixa cobre as peças MAIS CARAS do carrinho (a cliente paga o preço normal só nas mais baratas).
//
// Três jeitos (config.unit):
// - "total" (padrão, combo): "3 peças por R$ 99,90"; a faixa cobre N peças e o resto sai pelo preço normal (regra acima).
// - "piece" (preço fixo por peça): "3 peças = R$ 179 cada". A maior faixa que cabe vale para TODAS as peças elegíveis,
//   seja qual for o preço de cada uma (7 peças com faixa máxima de 6 = as 7 no preço da de 6). Peça mais barata sobe para X.
// - "order" (preço fixo do pedido): "a partir de 3 peças, o pedido sai R$ 150". A maior faixa que cabe define o total de
//   TODAS as peças elegíveis juntas, dividido entre elas proporcional ao preço. Só entra se deixar o total mais barato.

export type QtyTier = { qty: number; price: number };
export type QtyFreeShip = { enabled: boolean; min_items: number; provider: string; service_id: string; service_name: string; company: string };
export type QtyUnit = 'total' | 'piece' | 'order';
export type QtyPricingConfig = { enabled: boolean; scope: 'all' | 'selected'; unit: QtyUnit; tiers: QtyTier[]; free_ship: QtyFreeShip };

const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

/** Configuração (live_shop_settings.features.qtd). Faltou algo = desligado. */
// deno-lint-ignore no-explicit-any
export function qtyPricingConfig(raw: any): QtyPricingConfig {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const byQty = new Map<number, number>();
  for (const t of Array.isArray(r.tiers) ? r.tiers : []) {
    const qty = Math.floor(Number(t?.qty));
    const price = Math.round(Number(t?.price) * 100) / 100;
    if (!Number.isFinite(qty) || qty < 2 || qty > 999) continue;
    if (!Number.isFinite(price) || price <= 0 || price > 1_000_000) continue;
    const prev = byQty.get(qty);
    if (prev == null || price < prev) byQty.set(qty, price);
  }
  const tiers = Array.from(byQty, ([qty, price]) => ({ qty, price })).sort((a, b) => a.qty - b.qty).slice(0, 20);
  const f = r.free_ship && typeof r.free_ship === 'object' ? r.free_ship : {};
  const minItems = Math.floor(Number(f.min_items));
  const free_ship: QtyFreeShip = {
    enabled: false,
    min_items: Number.isFinite(minItems) && minItems >= 1 ? Math.min(999, minItems) : 0,
    provider: str(f.provider, 40),
    service_id: str(f.service_id, 80),
    service_name: str(f.service_name, 120),
    company: str(f.company, 80),
  };
  free_ship.enabled = f.enabled === true && free_ship.min_items >= 1 && !!free_ship.service_id && !!free_ship.service_name;
  return { enabled: r.enabled === true && tiers.length > 0, scope: r.scope === 'selected' ? 'selected' : 'all', unit: r.unit === 'piece' || r.unit === 'order' ? r.unit : 'total', tiers, free_ship };
}

export type QtyLine = { price: number; qty: number; eligible: boolean };
export type QtyResult = {
  /** preço unitário de cada linha, na mesma ordem (já com a faixa) */
  units: number[];
  /** a linha tem peças dentro da faixa (conta como preço promocional para os cupons) */
  tiered: boolean[];
  tier: QtyTier | null;
  /** quanto a faixa economizou no total */
  saving: number;
  /** peças elegíveis no carrinho */
  eligibleQty: number;
};

const cents = (v: number) => Math.round((Number(v) || 0) * 100);

export function applyQtyTiers(lines: QtyLine[], tiers: QtyTier[], unit: QtyUnit = 'total'): QtyResult {
  if (unit === 'piece') return applyPieceTiers(lines, tiers);
  const whole = unit === 'order';
  const units = lines.map((l) => Number(l.price) || 0);
  const tiered = lines.map(() => false);
  const pool: Array<{ i: number; c: number }> = [];
  lines.forEach((l, i) => {
    if (!l.eligible) return;
    const q = Math.max(0, Math.floor(Number(l.qty) || 0));
    for (let k = 0; k < q; k++) pool.push({ i, c: cents(l.price) });
  });
  const eligibleQty = pool.length;
  const none: QtyResult = { units, tiered, tier: null, saving: 0, eligibleQty };
  if (!eligibleQty || !tiers.length) return none;

  pool.sort((a, b) => b.c - a.c || a.i - b.i);
  const desc = [...tiers].sort((a, b) => b.qty - a.qty);
  let pick: { tier: QtyTier; top: typeof pool; total: number; target: number } | null = null;
  for (const t of desc) {
    if (t.qty > eligibleQty) continue;
    const top = whole ? pool : pool.slice(0, t.qty);
    const total = top.reduce((s, u) => s + u.c, 0);
    const target = cents(t.price);
    if (target < total) { pick = { tier: t, top, total, target }; break; }
  }
  if (!pick) return none;

  // Divide o valor da faixa entre as peças, proporcional ao preço de cada uma, em centavos exatos.
  const alloc = pick.top.map((u) => Math.floor((pick!.target * u.c) / pick!.total));
  let rest = pick.target - alloc.reduce((s, a) => s + a, 0);
  for (let k = 0; rest > 0; k = (k + 1) % alloc.length, rest--) alloc[k]++;

  const amount = lines.map((l) => cents(l.price) * Math.max(0, Math.floor(Number(l.qty) || 0)));
  pick.top.forEach((u, k) => {
    amount[u.i] += alloc[k] - u.c;
    tiered[u.i] = true;
  });
  let before = 0;
  let after = 0;
  lines.forEach((l, i) => {
    const q = Math.max(0, Math.floor(Number(l.qty) || 0));
    before += cents(l.price) * q;
    if (!tiered[i] || q === 0) { after += cents(l.price) * q; return; }
    // uma linha por produto: o preço unitário é arredondado para BAIXO (a diferença de centavos fica com a cliente)
    const unitC = Math.floor(amount[i] / q);
    units[i] = unitC / 100;
    after += unitC * q;
  });
  return { units, tiered, tier: pick.tier, saving: Math.max(0, before - after) / 100, eligibleQty };
}

// Preço fixo por peça: a maior faixa que cabe vale para todas as peças elegíveis, todas no preço da faixa.
function applyPieceTiers(lines: QtyLine[], tiers: QtyTier[]): QtyResult {
  const units = lines.map((l) => Number(l.price) || 0);
  const tiered = lines.map(() => false);
  const qtyOf = (l: QtyLine) => Math.max(0, Math.floor(Number(l.qty) || 0));
  const eligibleQty = lines.reduce((s, l) => s + (l.eligible ? qtyOf(l) : 0), 0);
  const t = [...tiers].sort((a, b) => b.qty - a.qty).find((x) => x.qty <= eligibleQty);
  if (!t) return { units, tiered, tier: null, saving: 0, eligibleQty };
  const target = cents(t.price);
  let before = 0;
  let after = 0;
  lines.forEach((l, i) => {
    const q = qtyOf(l);
    if (!l.eligible || !q) return;
    before += cents(l.price) * q;
    after += target * q;
    units[i] = target / 100;
    tiered[i] = true;
  });
  return { units, tiered, tier: t, saving: Math.max(0, before - after) / 100, eligibleQty };
}

/** Texto do valor da faixa: "R$ 199,00 cada" (por peça), "R$ 150,00 o pedido" (pedido) ou "R$ 99,90" (combo). */
export function qtyTierPrice(t: QtyTier, unit: QtyUnit | undefined, fmt: (v: number) => string): string {
  if (unit === 'piece') return `${fmt(t.price)} cada`;
  if (unit === 'order') return `${fmt(t.price)} o pedido`;
  return fmt(t.price);
}

/** Próxima faixa acima da quantidade atual (para o aviso "faltam N peças"). */
export function nextQtyTier(tiers: QtyTier[], eligibleQty: number): { tier: QtyTier; missing: number } | null {
  const t = [...tiers].sort((a, b) => a.qty - b.qty).find((x) => x.qty > eligibleQty);
  return t ? { tier: t, missing: t.qty - eligibleQty } : null;
}

/** O produto entra na faixa? "selected": marcado nele ou no produto pai. */
export function qtyEligible(cfg: QtyPricingConfig, ids: ReadonlySet<number> | null, productId: number, parentId?: number | null): boolean {
  if (!cfg.enabled) return false;
  if (cfg.scope === 'all') return true;
  if (!ids) return false;
  return ids.has(Number(productId)) || (parentId != null && ids.has(Number(parentId)));
}
