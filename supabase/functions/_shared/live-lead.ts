// Pré-cadastro da Loja da Live: validação dos dados que a cliente envia na entrada da vitrine.
// Regras: nome com pelo menos 2 letras (não só números), celular com DDD (10 ou 11 dígitos),
// e-mail válido e aceite LGPD obrigatório.

export const LEAD_CONSENT_VERSION = 'v1';

export type LeadInput = { name: string; phone: string; email: string };
export type LeadResult = { ok: true; lead: LeadInput } | { ok: false; error: string; code: string };

function digits(v: unknown) { return String(v ?? '').replace(/\D/g, ''); }

export function normLeadPhone(v: unknown): string {
  let d = digits(v).replace(/^0+/, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  return d;
}

// deno-lint-ignore no-explicit-any
export function validateLead(body: any): LeadResult {
  const name = String(body?.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const phone = normLeadPhone(body?.phone);
  const email = String(body?.email ?? '').trim().toLowerCase().slice(0, 200);
  if (name.length < 2 || !/[A-Za-zÀ-ÿ]/.test(name)) return { ok: false, error: 'Digite seu nome.', code: 'INVALID_NAME' };
  if (phone.length < 10 || phone.length > 11) return { ok: false, error: 'Informe o celular com DDD.', code: 'INVALID_PHONE' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { ok: false, error: 'E-mail inválido.', code: 'INVALID_EMAIL' };
  if (body?.consent !== true) return { ok: false, error: 'Para continuar, aceite o uso dos seus dados.', code: 'CONSENT_REQUIRED' };
  return { ok: true, lead: { name, phone, email } };
}

export type RouletteConfig = { enabled: boolean; mode: 'per_order' | 'per_value'; step: number; max: number; colors?: string[]; ring?: string };

/** Roleta (features.roleta). Desligada se faltar algo; "por valor" sem valor válido também desliga. */
// deno-lint-ignore no-explicit-any
export function rouletteConfig(raw: any): RouletteConfig {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const mode = r.mode === 'per_value' ? 'per_value' : 'per_order';
  const step = Number(r.step);
  const max = Math.max(0, Math.floor(Number(r.max) || 0));
  const enabled = r.enabled === true && (mode === 'per_order' || (Number.isFinite(step) && step > 0));
  // cores da roda (opcionais): só "#rrggbb" vale; com menos de 2 cores a loja usa as cores padrão
  const hex = /^#[0-9a-f]{6}$/i;
  const colors = Array.isArray(r.colors) ? r.colors.filter((c: unknown): c is string => typeof c === 'string' && hex.test(c)).slice(0, 8) : [];
  const ring = typeof r.ring === 'string' && hex.test(r.ring) ? r.ring : undefined;
  return { enabled, mode, step: Number.isFinite(step) && step > 0 ? step : 0, max, ...(colors.length >= 2 ? { colors } : {}), ...(ring ? { ring } : {}) };
}

/** Interruptores da vitrine (live_shop_settings.features). Chave ausente = desligado. */
// deno-lint-ignore no-explicit-any
export function liveFeatures(raw: any): { precadastro: boolean; numero_sorte: boolean; roleta: RouletteConfig } {
  const f = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const precadastro = f.precadastro === true;
  // o número da sorte nasce do pré-cadastro: sem ele, fica desligado
  return { precadastro, numero_sorte: precadastro && f.numero_sorte === true, roleta: rouletteConfig(f.roleta) };
}

export const LUCKY_MIN = 100000;
export const LUCKY_MAX = 999999;

/**
 * Número da sorte do lead (6 dígitos, único por loja). Se o lead já tem, devolve o mesmo.
 * Sorteia, grava só se o lead ainda não tiver número e tenta de novo em caso de número repetido
 * (índice único tenant_id + lucky_number). Retorna null se não conseguir.
 */
export async function assignLuckyNumber(
  // deno-lint-ignore no-explicit-any
  db: any,
  tenantId: string,
  phone: string,
  rand: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32,
): Promise<number | null> {
  const current = async (): Promise<number | null> => {
    const { data } = await db.from('live_leads').select('lucky_number').eq('tenant_id', tenantId).eq('phone', phone).maybeSingle();
    return data?.lucky_number ?? null;
  };
  const existing = await current();
  if (existing != null) return existing;
  for (let i = 0; i < 12; i++) {
    const candidate = LUCKY_MIN + Math.floor(rand() * (LUCKY_MAX - LUCKY_MIN + 1));
    const { error } = await db.from('live_leads').update({ lucky_number: candidate })
      .eq('tenant_id', tenantId).eq('phone', phone).is('lucky_number', null);
    if (!error) return await current();
    if (error.code !== '23505') return null;
  }
  return null;
}
