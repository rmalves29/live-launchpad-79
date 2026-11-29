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

/** Interruptores da vitrine (live_shop_settings.features). Chave ausente = desligado. */
// deno-lint-ignore no-explicit-any
export function liveFeatures(raw: any): { precadastro: boolean } {
  const f = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return { precadastro: f.precadastro === true };
}
