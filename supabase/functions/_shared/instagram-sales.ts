// Vendas pelo Instagram — regras e acesso a dados usados pelo instagram-webhook e pelo instagram-sales-processor.
// Só vale para empresas com tenants.menu_flags.instagram_vendas = true. Sem a flag, nada aqui é chamado.
// deno-lint-ignore-file no-explicit-any

import { extractProductEntries } from './live-comment-codes.ts';
import { nextLinkSendAt } from './sale-bag-send.ts';

export type LiveMode = 'on_screen' | 'all_codes';

export interface InstagramSalesSettings {
  live_mode: LiveMode;
  reservation_minutes: number;
  post_send_delay_minutes: number;
  ignored_usernames: string[];
  reservation_enabled?: boolean;
  msg_payment_link?: string | null;
  msg_ask_phone?: string | null;
}

export interface InstagramLiveSession {
  id: string;
  live_mode: LiveMode;
  showing_product_id: number | null;
  media_id: string | null;
}

export interface InstagramSalePost {
  media_id: string;
  accepted_codes: string[] | null;
  ends_at: string | null;
  is_active: boolean;
}

export interface InstagramSalesContext {
  tenantId: string;
  settings: InstagramSalesSettings;
  session: InstagramLiveSession | null;
}

export const DEFAULT_SETTINGS: InstagramSalesSettings = {
  live_mode: 'on_screen',
  reservation_minutes: 15,
  reservation_enabled: true,
  post_send_delay_minutes: 30,
  ignored_usernames: [],
};

const normUser = (u: string | null | undefined) => String(u || '').trim().replace(/^@+/, '').toLowerCase();

/**
 * Primeiro código do comentário no formato do parser compartilhado (C123x2, 2xC123, C370/24...).
 * Comentário do Instagram aceita também "C 48834", "C 48834 x2" e o número puro "48834" (bare: o webhook
 * só aceita se existir na loja um produto com prefixo e esse número).
 */
export function firstProductEntry(text: string): { normalized: string; qty: number; bare?: boolean; spaced?: boolean } | null {
  const entries = extractProductEntries(text || '', { live: true });
  if (!entries.length) return null;
  const e = entries[0];
  return { normalized: e.code, qty: e.qty, ...(e.bare ? { bare: true } : {}), ...(e.spaced ? { spaced: true } : {}) };
}

/** @ que a loja pôs na lista de bloqueio da live (settings.ignored_usernames). Dono da conta não entra aqui. */
export function isListedBlocked(username: string, settings: InstagramSalesSettings): boolean {
  const u = normUser(username);
  if (!u) return false;
  return (settings.ignored_usernames || []).some((x) => normUser(x) === u);
}

/** Dono da conta ou @ da lista "nunca compra". */
export function isIgnoredCommenter(
  username: string,
  isOwner: boolean,
  settings: InstagramSalesSettings,
): boolean {
  if (isOwner) return true;
  const u = normUser(username);
  if (!u) return false;
  return (settings.ignored_usernames || []).some((x) => normUser(x) === u);
}

/** Post só vende se estiver cadastrado, ativo, dentro do prazo e (se houver lista) com o código aceito. */
export function postAcceptsCode(post: InstagramSalePost | null, code: string, now = new Date()): boolean {
  if (!post || !post.is_active) return false;
  if (post.ends_at && new Date(post.ends_at).getTime() < now.getTime()) return false;
  if (!post.accepted_codes || post.accepted_codes.length === 0) return true;
  const c = code.toUpperCase();
  return post.accepted_codes.some((x) => String(x).trim().toUpperCase() === c);
}

/** Na live em modo "só produto em tela", o código tem que ser o do produto mostrado agora. */
export function liveAcceptsProduct(
  session: InstagramLiveSession | null,
  settings: InstagramSalesSettings,
  productId: number,
): boolean {
  // Sem sessão aberta (a live é detectada sozinha pelos comentários), todos os códigos valem.
  if (!session) return true;
  const mode = session.live_mode || settings.live_mode;
  if (mode === 'all_codes') return true;
  return !!session?.showing_product_id && Number(session.showing_product_id) === Number(productId);
}

/** Sessão de live aberta há mais que isto é ignorada (o painel não tem mais o botão Encerrar). */
export const SESSION_MAX_AGE_MS = 12 * 60 * 60_000;

export async function loadInstagramSalesContext(supabase: any, tenantId: string): Promise<InstagramSalesContext | null> {
  const { data: tenant } = await supabase.from('tenants').select('menu_flags').eq('id', tenantId).maybeSingle();
  if (tenant?.menu_flags?.instagram_vendas !== true) return null;

  const [{ data: s }, { data: session }] = await Promise.all([
    supabase.from('instagram_sales_settings').select('*').eq('tenant_id', tenantId).maybeSingle(),
    supabase
      .from('instagram_live_sessions')
      .select('id, live_mode, showing_product_id, media_id')
      .eq('tenant_id', tenantId)
      .eq('status', 'active')
      // Sessão esquecida aberta (ex.: de outro dia) não pode segurar os links: só vale a de até 12 h.
      .gte('started_at', new Date(Date.now() - SESSION_MAX_AGE_MS).toISOString())
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  return {
    tenantId,
    settings: { ...DEFAULT_SETTINGS, ...(s || {}) },
    session: session || null,
  };
}

export async function loadSalePost(supabase: any, tenantId: string, mediaId: string | null | undefined) {
  if (!mediaId) return null;
  const { data } = await supabase
    .from('instagram_sale_posts')
    .select('media_id, accepted_codes, ends_at, is_active')
    .eq('tenant_id', tenantId)
    .eq('media_id', mediaId)
    .maybeSingle();
  return (data || null) as InstagramSalePost | null;
}

export async function addToWaitlist(supabase: any, row: {
  tenant_id: string; product_id: number; product_code: string; instagram_user_id: string;
  username: string | null; qty: number; comment_id: string | null; live_session_id: string | null;
}) {
  const { error } = await supabase.from('instagram_waitlist').insert({ ...row, status: 'waiting' });
  if (error) console.warn('[instagram-sales] waitlist insert failed:', error.message);
}

/** Cria/atualiza a sacola aberta do @. Live: link sai no "Encerrar live". Post: link sai N min após o último código. */
export async function upsertSaleBag(supabase: any, ctx: InstagramSalesContext, row: {
  instagram_user_id: string; username: string | null; customer_phone: string | null;
  is_live: boolean; media_id: string | null; cart_id: number; order_id: number | null;
  items_count: number; total_amount: number;
}) {
  const now = new Date();
  // Ritmo do link: o relógio conta a partir do ÚLTIMO ENVIO, nunca do último código.
  // 1º pedido (nada enviado ainda) => sai na hora. Depois de um envio, peças novas esperam o fim dos N min
  // e saem juntas num link só; pedir mais durante a espera não empurra o horário. Sacola inteira, sempre.
  // Pelo WhatsApp se a cliente tem número cadastrado; senão pelo Direct.
  const phone = row.customer_phone && !row.customer_phone.startsWith('@') ? row.customer_phone : null;

  const { data: existing } = await supabase
    .from('instagram_sale_bags')
    .select('id, link_sent_at')
    .eq('tenant_id', ctx.tenantId)
    .eq('instagram_user_id', row.instagram_user_id)
    .in('status', ['open', 'pending_phone', 'link_sent'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const sendAfter = nextLinkSendAt(now, existing?.link_sent_at ?? null, ctx.settings.post_send_delay_minutes).toISOString();

  // Cliente pediu mais depois do link: a mesma sacola volta a "aberta" (o link sai de novo com tudo).
  const patch = {
    status: 'open',
    reserved_until: null,
    username: row.username,
    customer_phone: phone,
    cart_id: row.cart_id,
    order_id: row.order_id,
    items_count: row.items_count,
    total_amount: row.total_amount,
    last_comment_at: now.toISOString(),
    send_after: sendAfter,
    media_id: row.media_id,
    updated_at: now.toISOString(),
    ...(row.is_live && ctx.session ? { live_session_id: ctx.session.id, source: 'live' } : {}),
  };

  if (existing) {
    const { error } = await supabase.from('instagram_sale_bags').update(patch).eq('id', existing.id);
    if (error) console.warn('[instagram-sales] bag update failed:', error.message);
    return existing.id as string;
  }

  const { data, error } = await supabase
    .from('instagram_sale_bags')
    .insert({
      tenant_id: ctx.tenantId,
      instagram_user_id: row.instagram_user_id,
      source: row.is_live ? 'live' : 'post',
      live_session_id: row.is_live ? ctx.session?.id ?? null : null,
      status: 'open',
      ...patch,
    })
    .select('id')
    .single();
  if (error) {
    console.warn('[instagram-sales] bag insert failed:', error.message);
    return null;
  }
  return data.id as string;
}

export const money = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;

export const DEFAULT_PAYMENT_LINK_TEMPLATE =
  'Oi{{nome}}! Separamos as peças que você pediu no Instagram 🛍️\n\n{{itens}}\n\n' +
  '🛒 Total: {{total}}\n\nPara finalizar e pagar, é só acessar:\n{{link}}\n\n' +
  '⏳ Suas peças ficam reservadas por {{minutos}} minutos.';

export const DEFAULT_ASK_PHONE_TEMPLATE =
  '✅ *{{produto}}* separado para você!\n\n' +
  'Para receber o link de pagamento no seu WhatsApp, cadastre seu número aqui (leva 1 minuto):\n{{link}}';

const fill = (tpl: string, vars: Record<string, string>) =>
  tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in vars ? vars[k] : m));

export function renderPaymentLinkMessage(opts: {
  name?: string | null;
  items: Array<{ qty: number; product_name: string; unit_price: number }>;
  total: number;
  checkoutUrl: string;
  reservationMinutes: number;
  template?: string | null;
}): string {
  const lines = opts.items.map((i) => `• ${i.qty}x ${i.product_name} — ${money(i.unit_price * i.qty)}`).join('\n');
  const first = opts.name && !opts.name.startsWith('@') ? opts.name.split(' ')[0] : '';
  let tpl = opts.template && opts.template.trim() ? opts.template : DEFAULT_PAYMENT_LINK_TEMPLATE;
  const isDefault = tpl === DEFAULT_PAYMENT_LINK_TEMPLATE;
  // Reserva desligada: some a linha que fala do tempo de reserva.
  if (!(opts.reservationMinutes > 0)) {
    tpl = tpl.split('\n').filter((l) => !/\{\{\s*minutos\s*\}\}/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  // No padrão "Oi{{nome}}!" o nome vem com vírgula; em modelo próprio, {{nome}} é só o primeiro nome.
  const nome = isDefault ? (first ? `, ${first}` : '') : first;
  return fill(tpl, {
    nome,
    itens: lines,
    total: money(opts.total),
    link: opts.checkoutUrl,
    minutos: String(opts.reservationMinutes),
  });
}

export function renderAskPhoneMessage(opts: { productName: string; cadastroUrl: string; template?: string | null }): string {
  const tpl = opts.template && opts.template.trim() ? opts.template : DEFAULT_ASK_PHONE_TEMPLATE;
  return fill(tpl, { produto: opts.productName, link: opts.cadastroUrl });
}
