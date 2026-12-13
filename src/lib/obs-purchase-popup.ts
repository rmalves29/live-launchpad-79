/**
 * Pop-up de compra na live (OBS): o Cartzy manda um BroadcastCustomEvent pelo OBS WebSocket
 * e a página /obs/popup-compra (aberta no OBS como fonte "Navegador") mostra o card.
 * Os dados vão do navegador da lojista direto para o OBS do computador dela: nada passa pelos servidores do Cartzy.
 */

export const PURCHASE_POPUP_KIND = 'cartzy_compra';

export interface PurchasePopup {
  kind: typeof PURCHASE_POPUP_KIND;
  /** "Maria D." */
  nome: string;
  /** "Cascavel/PR", ou '' sem cidade */
  local: string;
  produto: string;
  imagem: string;
  /** segundos na tela */
  segundos: number;
}

const cap = (w: string) => (w ? w.charAt(0).toLocaleUpperCase('pt-BR') + w.slice(1).toLocaleLowerCase('pt-BR') : '');
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/** "maria das dores silva" -> "Maria S."; sem nome usa o @ do Instagram. Nunca mostra o sobrenome inteiro. */
export function buyerName(name: string | null | undefined, instagram?: string | null): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length) {
    const first = cap(parts[0]);
    const rest = parts.slice(1).filter((p) => !PARTICULAS.has(p.toLowerCase()));
    const last = rest[rest.length - 1];
    return last ? `${first} ${last.charAt(0).toLocaleUpperCase('pt-BR')}.` : first;
  }
  const ig = String(instagram || '').trim().replace(/^@+/, '');
  return ig ? `@${ig}` : 'Cliente';
}

export function buyerPlace(city: string | null | undefined, state: string | null | undefined): string {
  const c = String(city || '').trim().split(/\s+/).filter(Boolean).map((w) => (PARTICULAS.has(w.toLowerCase()) ? w.toLowerCase() : cap(w))).join(' ');
  const uf = String(state || '').trim().toUpperCase();
  if (c && uf) return `${c}/${uf}`;
  return c || uf;
}

export function clampSeconds(n: unknown): number {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 6;
  return Math.min(30, Math.max(3, v));
}

export function purchasePopup(input: {
  name?: string | null; instagram?: string | null; city?: string | null; state?: string | null;
  product: string; image?: string | null; seconds?: number;
}): PurchasePopup {
  return {
    kind: PURCHASE_POPUP_KIND,
    nome: buyerName(input.name, input.instagram),
    local: buyerPlace(input.city, input.state),
    produto: String(input.product || '').trim(),
    imagem: String(input.image || ''),
    segundos: clampSeconds(input.seconds ?? 6),
  };
}

/** Valida o que chegou do OBS (pode vir qualquer CustomEvent de outros programas). */
export function readPurchasePopup(data: any): PurchasePopup | null {
  if (!data || data.kind !== PURCHASE_POPUP_KIND || typeof data.produto !== 'string' || !data.produto) return null;
  return {
    kind: PURCHASE_POPUP_KIND,
    nome: String(data.nome || 'Cliente'),
    local: String(data.local || ''),
    produto: data.produto,
    imagem: /^https:\/\//.test(String(data.imagem || '')) ? String(data.imagem) : '',
    segundos: clampSeconds(data.segundos),
  };
}

/** Endereço da página para colar no OBS. A senha vai depois do "#", que o navegador não manda para servidor nenhum. */
export function overlayUrl(origin: string, cfg: { host: string; port: number; password: string }): string {
  const h = new URLSearchParams();
  if (cfg.host && cfg.host !== 'localhost') h.set('host', cfg.host);
  if (cfg.port && cfg.port !== 4455) h.set('port', String(cfg.port));
  if (cfg.password) h.set('senha', cfg.password);
  const hash = h.toString();
  return `${origin.replace(/\/+$/, '')}/obs/popup-compra${hash ? `#${hash}` : ''}`;
}

export function readOverlayHash(hash: string): { host: string; port: number; password: string; demo: boolean } {
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  return {
    host: h.get('host') || 'localhost',
    port: Number(h.get('port')) || 4455,
    password: h.get('senha') || '',
    demo: h.get('demo') === '1',
  };
}
