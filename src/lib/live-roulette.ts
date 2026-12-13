// Quem usa: vitrine da Loja da Live (LiveShop, RouletteSpin, RouletteTrail, RouletteWheel) e a tela de config RouletteManager.
// Não acessa banco: só calcula. A quantidade de giros que vale de verdade é a da função SQL no pagamento.
// Roleta da Loja da Live: cálculo de giros (espelha public.live_roulette_spins_for_order, que é a regra
// que vale de verdade, no pagamento) e marcos da trilha de progresso da vitrine.

/** Configuração da roleta: por pedido (1 giro) ou por valor (1 giro a cada R$ step), teto de giros e cores. */
export type RouletteSettings = {
  enabled: boolean; mode: 'per_order' | 'per_value'; step: number; max: number;
  /** cores das fatias (até 8, "#rrggbb"); vazio = cores padrão */
  colors?: string[];
  /** cor da borda da roda; vazio = padrão */
  ring?: string;
};

/** Texto da fatia sem prêmio, cores padrão da roda e temas prontos de cores. */
export const NO_LUCK = 'Não foi dessa vez';
export const ROULETTE_DEFAULT_COLORS = ['#f2557a', '#7c3aed', '#1b97bd', '#f0a13a', '#22a06b', '#e5325a', '#5b5bd6', '#d9780f'];
export const ROULETTE_DEFAULT_RING = '#f2557a';
export const ROULETTE_PRESETS: Array<{ name: string; colors: string[]; ring: string }> = [
  { name: 'Padrão', colors: ROULETTE_DEFAULT_COLORS, ring: ROULETTE_DEFAULT_RING },
  { name: 'Rosa e dourado', colors: ['#e8588a', '#f3b43f', '#c2417a', '#f6cf6b', '#d94f8f', '#e09a1f', '#b83a72', '#f0b94d'], ring: '#e8588a' },
  { name: 'Azul', colors: ['#2563eb', '#60a5fa', '#1d4ed8', '#38bdf8', '#3b82f6', '#0ea5e9', '#1e40af', '#7dd3fc'], ring: '#2563eb' },
  { name: 'Verde natural', colors: ['#15803d', '#84cc16', '#166534', '#65a30d', '#22a06b', '#a3e635', '#14532d', '#4ade80'], ring: '#15803d' },
  { name: 'Preto e dourado', colors: ['#1f1f1f', '#d4a017', '#383838', '#e5b92e', '#2a2a2a', '#c9951a', '#4a4a4a', '#f0c94a'], ring: '#d4a017' },
];

const HEX = /^#[0-9a-f]{6}$/i;
/** Cores válidas da roleta (descarta o que não for "#rrggbb"); com menos de 2 cores volta ao padrão. */
export function rouletteColors(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw.filter((c): c is string => typeof c === 'string' && HEX.test(c)).slice(0, 8) : [];
  return list.length >= 2 ? list : ROULETTE_DEFAULT_COLORS;
}
/** Cor da borda da roda (usa a padrão se a salva não for "#rrggbb"). */
export function rouletteRing(raw: unknown): string {
  return typeof raw === 'string' && HEX.test(raw) ? raw : ROULETTE_DEFAULT_RING;
}

/** Fatias da roda: prêmios (até 9) + "Não foi dessa vez"; repete para a roda não ficar com poucas fatias. */
export function rouletteSegments(wheel: string[], prizes: string[]): string[] {
  const base = Array.from(new Set([...wheel.filter((n) => n && n !== NO_LUCK), ...prizes.filter((n) => n !== NO_LUCK)])).slice(0, 9);
  const unit = [...base, NO_LUCK];
  let out = [...unit];
  while (out.length < 6) out = out.concat(unit);
  return out.slice(0, Math.max(6, unit.length));
}

/** Linha do carrinho para contar giros (preço, quantidade e giros extras do produto). */
export type SpinLine = { price: number; qty: number; extraSpins?: number };

/** Base dos giros: produtos − cupom (frete fora). */
export function spinBase(lines: SpinLine[], couponDiscount = 0): number {
  const sub = lines.reduce((s, l) => s + l.price * l.qty, 0);
  return Math.max(0, Math.round((sub - Math.max(0, couponDiscount)) * 100) / 100);
}

/**
 * Quantos giros o pedido ganha: 1 por pedido ou 1 a cada "step" reais, mais os giros extras dos produtos.
 * Respeita o teto da loja (max) e nunca passa de 100.
 */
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
