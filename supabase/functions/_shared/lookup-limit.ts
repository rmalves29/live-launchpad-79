// Limite de consultas de cliente por celular na Loja da Live (ação customer_lookup).
// Regra: no máximo 5 celulares DIFERENTES a cada 10 min por aparelho (IP + id do navegador)
// e 60 celulares diferentes por IP na mesma janela (protege contra quem troca o id do navegador).
// Consultar de novo um celular já liberado não conta (o reconhecimento automático roda a cada recarga).
// Um celular barrado NÃO fica liberado depois: só é marcado como liberado quando passa no limite.
// Usa public.rate_limit_hits / rate_limit_hit (só o service role acessa). Falha aberta: erro no
// limitador nunca trava a live.
//
// Quem usa: Edge Function live-shop.

/** Janela (10 min) e limites de celulares diferentes por aparelho e por IP. */
export const LOOKUP_WINDOW_SECONDS = 600;
export const LOOKUP_MAX_PER_DEVICE = 5;
export const LOOKUP_MAX_PER_IP = 60;
const MARK_MAX = 1_000_000; // marcação "já liberado": nunca estoura

/** Cliente Supabase (sem tipo). */
// deno-lint-ignore no-explicit-any
type Db = any;

/**
 * Registra uma tentativa na chave pelo RPC rate_limit_hit. Devolve true se ainda está dentro do limite.
 * Em qualquer erro devolve true (falha aberta).
 */
async function hit(sb: Db, key: string, max: number, windowSeconds: number): Promise<boolean> {
  try {
    const { data, error } = await sb.rpc('rate_limit_hit', { p_key: key, p_max: max, p_window_seconds: windowSeconds });
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}

/** Já existe marcação válida (dentro da janela) para esta chave? Sem incrementar. Erro = não. */
async function marked(sb: Db, key: string, windowSeconds: number, now: number): Promise<boolean> {
  try {
    const { data, error } = await sb.from('rate_limit_hits').select('window_start, hits').eq('key', key).maybeSingle();
    if (error || !data) return false;
    const start = new Date(data.window_start).getTime();
    return Number(data.hits) > 0 && Number.isFinite(start) && start > now - windowSeconds * 1000;
  } catch {
    return false;
  }
}

/** Calcula o hash SHA-256 de um texto e devolve em hexadecimal (para não guardar IP nem telefone em claro). */
async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** id do navegador vindo do cliente: só aceita um formato curto e seguro; senão, ignora. */
export function cleanDeviceId(v: unknown): string {
  const s = String(v ?? '').trim();
  return /^[A-Za-z0-9-]{8,64}$/.test(s) ? s : '';
}

/**
 * Retorna true quando a consulta pode seguir. As chaves guardam só hashes (sem IP nem telefone em claro).
 */
export async function lookupAllowed(
  sb: Db,
  tenantId: string,
  ip: string,
  deviceId: string,
  phone: string,
  now = Date.now(),
): Promise<boolean> {
  // Monta as chaves (hashes) do aparelho, do IP, do celular e das marcações de "já liberado"
  const W = LOOKUP_WINDOW_SECONDS;
  const device = await sha256Hex(`${tenantId}:${ip}:${deviceId}`);
  const ipKey = await sha256Hex(`${tenantId}:${ip}`);
  const phoneKey = await sha256Hex(`${tenantId}:${phone}`);
  const okDevice = `live-lookup-ok:${device}:${phoneKey}`;
  const okIp = `live-lookup-ipok:${ipKey}:${phoneKey}`;

  // Celular já liberado neste aparelho na janela: não conta de novo.
  if (await marked(sb, okDevice, W, now)) return true;

  // Conta um celular novo no limite do aparelho (5 por janela)
  if (!(await hit(sb, `live-lookup-dev:${device}`, LOOKUP_MAX_PER_DEVICE, W))) return false;

  // Conta no limite do IP (60 por janela) só se esse celular ainda não foi liberado nesse IP; depois marca como liberado
  if (!(await marked(sb, okIp, W, now))) {
    if (!(await hit(sb, `live-lookup-ip:${ipKey}`, LOOKUP_MAX_PER_IP, W))) return false;
    await hit(sb, okIp, MARK_MAX, W);
  }
  await hit(sb, okDevice, MARK_MAX, W);
  return true;
}
