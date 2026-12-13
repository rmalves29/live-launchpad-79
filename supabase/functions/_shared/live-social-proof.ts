// Loja da Live: prova social ("Ana comprou Brinco Gota"). Só vendas reais (pedidos da live pagos nas últimas 24 h),
// só o primeiro nome da cliente. A vitrine mostra um aviso por vez, no intervalo que a loja escolher.
// Quem usa: Edge Function live-shop (vitrine da Loja da Live). Não acessa banco: recebe os pedidos já buscados.

/** Configuração da prova social: ligada ou não e de quantos em quantos segundos mostra um aviso. */
export type SocialProofConfig = { enabled: boolean; interval_sec: number };
/** Limites e padrão do intervalo entre avisos (em segundos). */
export const PROOF_MIN_SEC = 8;
export const PROOF_MAX_SEC = 600;
export const PROOF_DEFAULT_SEC = 20;

/** features.prova_social. Faltou algo = desligado; intervalo sempre entre 8 s e 10 min. */
// deno-lint-ignore no-explicit-any
export function socialProofConfig(raw: any): SocialProofConfig {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const n = Math.floor(Number(r.interval_sec));
  const interval_sec = Number.isFinite(n) && n > 0 ? Math.min(PROOF_MAX_SEC, Math.max(PROOF_MIN_SEC, n)) : PROOF_DEFAULT_SEC;
  return { enabled: r.enabled === true, interval_sec };
}

/** Primeiro nome, com a primeira letra maiúscula. Vazio, só números (telefone) ou "@usuario" = null. */
export function firstName(full: unknown): string | null {
  const w = String(full ?? '').trim().split(/\s+/)[0] || '';
  if (!w || w.startsWith('@') || !/[A-Za-zÀ-ÿ]/.test(w) || /\d/.test(w)) return null;
  const clean = w.replace(/[^A-Za-zÀ-ÿ'-]/g, '').slice(0, 20);
  if (clean.length < 2) return null;
  return clean.split('-').map((part) => part.charAt(0).toLocaleUpperCase('pt-BR') + part.slice(1).toLocaleLowerCase('pt-BR')).join('-');
}

/** Pedido de entrada (nome da cliente, item comprado, data do pagamento) e aviso de saída (nome, item, há quantos minutos). */
export type ProofOrder = { customer_name: unknown; item: unknown; paid_at: unknown };
export type Proof = { name: string; item: string; ago_min: number };

/** Monta os avisos: um por pedido, sem nome inválido, item com até 60 caracteres, no máximo 20. */
export function buildProofs(orders: ProofOrder[], now = Date.now()): Proof[] {
  const out: Proof[] = [];
  for (const o of orders) {
    const name = firstName(o.customer_name);
    const item = String(o.item ?? '').trim().replace(/\s+/g, ' ');
    if (!name || !item) continue;
    const t = Date.parse(String(o.paid_at ?? ''));
    const ago = Number.isFinite(t) ? Math.max(0, Math.round((now - t) / 60000)) : 0;
    out.push({ name, item: item.length > 60 ? `${item.slice(0, 57).trimEnd()}…` : item, ago_min: ago });
    if (out.length >= 20) break;
  }
  return out;
}
