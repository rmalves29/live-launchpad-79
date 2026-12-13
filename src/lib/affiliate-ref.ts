/**
 * Lembra qual afiliada indicou o visitante do site do Cartzy (programa "Indique e Ganhe").
 * Quem usa: páginas de afiliados (Indicacao, ReferralRedirect) e o formulário SelfSignupForm.
 * Guarda o código no localStorage e também num cookie (para navegador de app / modo privado).
 * Regra: vale a PRIMEIRA indicação (first-click) por 60 dias; não usa banco nem API.
 */
// Referência de afiliado (first-click): o primeiro código vale por 60 dias.
/** Nome da chave no localStorage/cookie e por quantos dias a indicação vale. */
const KEY = 'cz_ref';
const DAYS = 60;

/** Lê o valor bruto (JSON) guardado no cookie; devolve null se não houver ou der erro. */
function readCookie(): string | null {
  try {
    const m = document.cookie.split('; ').find((c) => c.startsWith(`${KEY}=`));
    return m ? decodeURIComponent(m.slice(KEY.length + 1)) : null;
  } catch { return null; }
}

/**
 * Devolve o código da afiliada que ainda está valendo (dentro dos 60 dias) ou null.
 * Recebe "now" só para facilitar teste.
 */
export function getActiveRef(now = Date.now()): string | null {
  // localStorage primeiro; sem ele (navegador de app, modo privado) vale o cookie gravado junto
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* sem armazenamento */ }
  if (!raw) raw = readCookie();
  if (!raw) return null;
  try {
    const { codigo, at } = JSON.parse(raw);
    if (!codigo || !at || now - Number(at) > DAYS * 864e5) return null;
    return String(codigo);
  } catch { return null; }
}

/** Grava o código só se não houver outro ativo (primeiro afiliado vale). */
export function rememberRef(codigo: string, now = Date.now()): string {
  const active = getActiveRef(now);
  if (active) return active;
  const value = JSON.stringify({ codigo, at: now });
  try { localStorage.setItem(KEY, value); } catch { /* ignore */ }
  document.cookie = `${KEY}=${encodeURIComponent(value)}; max-age=${DAYS * 86400}; path=/; SameSite=Lax`;
  return codigo;
}

/** Monta o texto pronto da mensagem de WhatsApp, citando a afiliada quando houver indicação. */
export function whatsappText(affiliate: { nome: string; codigo: string } | null): string {
  return affiliate
    ? `Oi! Quero conhecer o Cartzy. Vim pela indicação de ${affiliate.nome} (cód. ${affiliate.codigo})`
    : 'Oi! Quero conhecer o Cartzy.';
}
