// Loja da Live: selos dinâmicos (nome + cor, marcados pela loja) e o selo automático "Mais vendido".

export type BadgesConfig = { enabled: boolean; mais_vendido: boolean };
export type Badge = { name: string; color: string; text: string };

export const BEST_SELLER = { name: 'Mais vendido', color: '#f59e0b' };
export const BEST_TOP = 3;
export const BEST_MIN_QTY = 2;
export const MAX_BADGES_PER_CARD = 3;

/** features.selos. Ausente = desligado; "Mais vendido" só vale com os selos ligados. */
// deno-lint-ignore no-explicit-any
export function badgesConfig(raw: any): BadgesConfig {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const enabled = r.enabled === true;
  return { enabled, mais_vendido: enabled && r.mais_vendido === true };
}

export function cleanColor(v: unknown): string | null {
  const c = String(v ?? '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(c) ? c.toLowerCase() : null;
}

/** Texto preto ou branco, o que tiver mais contraste com a cor do selo (luminância relativa WCAG). */
export function textColorFor(hex: string): '#000000' | '#ffffff' {
  const c = cleanColor(hex) || '#000000';
  const ch = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? '#000000' : '#ffffff';
}

export function makeBadge(name: unknown, color: unknown): Badge | null {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 24);
  const c = cleanColor(color);
  if (!n || !c) return null;
  return { name: n, color: c, text: textColorFor(c) };
}

export type SoldItem = { product_id: number; parent_id: number | null; qty: number };

/** Ids dos cards (produto pai ou avulso) "Mais vendido": os 3 com mais peças, com pelo menos 2; empate = menor id. */
export function bestSellers(items: SoldItem[], top = BEST_TOP, minQty = BEST_MIN_QTY): number[] {
  const sum = new Map<number, number>();
  for (const it of items) {
    const id = Number(it.parent_id || it.product_id);
    const q = Math.max(0, Math.floor(Number(it.qty) || 0));
    if (!id || !q) continue;
    sum.set(id, (sum.get(id) || 0) + q);
  }
  return Array.from(sum).filter(([, q]) => q >= minQty).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, top).map(([id]) => id);
}

/** Selos de cada card: os da loja (na ordem dela) e, se for o caso, "Mais vendido" na frente. No máximo 3. */
export function cardBadges(manual: Map<number, Badge[]>, best: number[], cfg: BadgesConfig): Record<string, Badge[]> {
  const out: Record<string, Badge[]> = {};
  if (!cfg.enabled) return out;
  const bestB = makeBadge(BEST_SELLER.name, BEST_SELLER.color)!;
  const ids = new Set<number>([...manual.keys(), ...(cfg.mais_vendido ? best : [])]);
  for (const id of ids) {
    const list = [...(cfg.mais_vendido && best.includes(id) ? [bestB] : []), ...(manual.get(id) || [])];
    const seen = new Set<string>();
    const uniq = list.filter((b) => { const k = b.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    if (uniq.length) out[String(id)] = uniq.slice(0, MAX_BADGES_PER_CARD);
  }
  return out;
}
