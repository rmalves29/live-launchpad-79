// Roleta da Loja da Live: cálculo de giros (espelha public.live_roulette_spins_for_order, que é a regra
// que vale de verdade, no pagamento) e marcos da trilha de progresso da vitrine.

export type RouletteSettings = { enabled: boolean; mode: 'per_order' | 'per_value'; step: number; max: number };

export type SpinLine = { price: number; qty: number; extraSpins?: number };

/** Base dos giros: produtos − cupom (frete fora). */
export function spinBase(lines: SpinLine[], couponDiscount = 0): number {
  const sub = lines.reduce((s, l) => s + l.price * l.qty, 0);
  return Math.max(0, Math.round((sub - Math.max(0, couponDiscount)) * 100) / 100);
}

export function spinsFor(cfg: RouletteSettings | null | undefined, lines: SpinLine[], couponDiscount = 0): number {
  if (!cfg?.enabled) return 0;
  const base = spinBase(lines, couponDiscount);
  if (base <= 0) return 0;
  let spins: number;
  if (cfg.mode === 'per_value') {
    if (!(cfg.step > 0)) return 0;
    spins = Math.floor(base / cfg.step + 1e-9);
  } else {
    spins = 1;
  }
  spins += lines.reduce((s, l) => s + Math.max(0, Math.floor(l.extraSpins || 0)) * l.qty, 0);
  if (cfg.max > 0) spins = Math.min(spins, cfg.max);
  return Math.max(0, Math.min(spins, 100));
}

/**
 * Marcos da trilha (modo por valor): R$ step × k, até o teto (ou 5 marcos sem teto).
 * Cada marco diz quantos giros garante e se já foi atingido.
 */
export function trailMilestones(cfg: RouletteSettings | null | undefined, base: number): Array<{ value: number; spins: number; reached: boolean }> {
  if (!cfg?.enabled || cfg.mode !== 'per_value' || !(cfg.step > 0)) return [];
  const count = cfg.max > 0 ? Math.min(cfg.max, 10) : 5;
  return Array.from({ length: count }, (_, i) => {
    const spins = i + 1;
    const value = Math.round(cfg.step * spins * 100) / 100;
    return { value, spins, reached: base + 1e-9 >= value };
  });
}
