// Vendas pelo Instagram — processador da sacola.
// action "tick" (cron a cada minuto, sem dado sensível na resposta):
//   1) sacolas de POST cujo prazo (N min após o último código) venceu → manda o link de pagamento pelo WhatsApp;
//   2) sacolas de POST com link enviado e reserva vencida (pedido não pago) → numa transação só tira os itens
//      do carrinho e devolve o estoque (expire_sale_bag), cancela o pedido e avisa a fila de espera.
//      Live não vence e o carrinho da live nunca é fechado aqui;
//   3) sacolas pagas → marca como "paid".
// action "end_live" {tenant_id, session_id} (usuário logado da empresa): encerra a live e manda o link de todas as sacolas dela.
// action "list_media" {tenant_id, kind: reels|posts|stories, limit?, after?} (usuário logado): galeria de posts da conta conectada.
// action "send_now" {tenant_id, bag_id} (usuário logado): manda o link de uma sacola agora.
// action "charge_media" {tenant_id, media_id} (usuário logado): cobra todas as sacolas sem pagamento de uma live/post/reels/story.
// Só age em empresas com tenants.menu_flags.instagram_vendas = true.
// deno-lint-ignore-file no-explicit-any

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { authorizeTenantCaller, guardResponse } from '../_shared/auth-guard.ts';
import { DEFAULT_SETTINGS, renderPaymentLinkMessage } from '../_shared/instagram-sales.ts';
import { bagSignature, classifyWhatsAppResult } from '../_shared/sale-bag-send.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const BATCH = 40;

async function tenantInfo(supabase: any, cache: Map<string, any>, tenantId: string) {
  if (cache.has(tenantId)) return cache.get(tenantId);
  const [{ data: t }, { data: s }] = await Promise.all([
    supabase.from('tenants').select('slug, menu_flags').eq('id', tenantId).maybeSingle(),
    supabase.from('instagram_sales_settings').select('*').eq('tenant_id', tenantId).maybeSingle(),
  ]);
  const info = {
    enabled: t?.menu_flags?.instagram_vendas === true,
    slug: t?.slug || '',
    settings: { ...DEFAULT_SETTINGS, ...(s || {}) },
  };
  cache.set(tenantId, info);
  return info;
}

async function resolvePhone(supabase: any, bag: any): Promise<{ phone: string | null; name: string | null }> {
  if (bag.customer_phone) {
    const { data } = await supabase.from('customers').select('name').eq('tenant_id', bag.tenant_id).eq('phone', bag.customer_phone).maybeSingle();
    return { phone: bag.customer_phone, name: data?.name || null };
  }
  const u = String(bag.username || '').replace(/^@+/, '').trim();
  if (!u) return { phone: null, name: null };
  const { data } = await supabase
    .from('customers')
    .select('phone, name, instagram')
    .eq('tenant_id', bag.tenant_id)
    .or(`instagram.ilike.${u},instagram.ilike.@${u}`)
    .limit(1)
    .maybeSingle();
  const phone = data?.phone && !String(data.phone).startsWith('@') ? data.phone : null;
  return { phone, name: data?.name || null };
}

/** Manda o link pelo Direct: resposta privada ao último comentário (vale 7 dias) ou mensagem direta (resposta de story / janela de 24h). */
async function sendLinkByDirect(supabase: any, bag: any, message: string, linkUrl?: string): Promise<{ success: boolean; error?: string; channel?: string }> {
  const { data: integ } = await supabase
    .from('integration_instagram')
    .select('page_access_token, access_token')
    .eq('tenant_id', bag.tenant_id)
    .eq('is_active', true)
    .maybeSingle();
  const token = integ?.page_access_token || integ?.access_token;
  if (!token) return { success: false, error: 'Instagram sem token' };
  const base = integ?.page_access_token ? 'https://graph.facebook.com/v19.0' : 'https://graph.instagram.com/v21.0';
  const send = async (recipient: Record<string, string>, msg: Record<string, unknown>) => {
    const r = await fetch(`${base}/me/messages?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient, message: msg }),
    });
    if (r.ok) return { success: true };
    const j = await r.json().catch(() => ({}));
    return { success: false, error: j?.error?.message || `HTTP ${r.status}` };
  };
  // Primeiro com o botão "Pagar agora" (o texto sem a linha do link). Se o Instagram recusar o botão
  // nesse tipo de envio, manda o texto completo com o link, como antes.
  const buttonText = linkUrl ? message.split(linkUrl).join('').replace(/é só acessar:[ \t]*$/m, 'toque no botão abaixo 👇').replace(/\n{3,}/g, '\n\n').trim().slice(0, 640) : '';
  const post = async (recipient: Record<string, string>) => {
    if (linkUrl && buttonText) {
      const withButton = await send(recipient, {
        attachment: { type: 'template', payload: { template_type: 'button', text: buttonText, buttons: [{ type: 'web_url', url: linkUrl, title: 'Pagar agora' }] } },
      });
      if (withButton.success) return withButton;
      console.warn(`[instagram-sales-processor] botão recusado (${withButton.error}); enviando texto com link`);
    }
    return await send(recipient, { text: message });
  };

  const { data: last } = await supabase
    .from('instagram_live_comments')
    .select('comment_id')
    .eq('tenant_id', bag.tenant_id)
    .eq('instagram_user_id', bag.instagram_user_id)
    .not('comment_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const commentId: string | null = last?.comment_id || null;

  let result: { success: boolean; error?: string; channel?: string } = { success: false, error: 'sem comentário' };
  if (commentId && !commentId.startsWith('story_') && !commentId.startsWith('sim_')) {
    result = { ...(await post({ comment_id: commentId })), channel: 'private_reply' };
  }
  if (!result.success) {
    const direct = await post({ id: String(bag.instagram_user_id) });
    result = direct.success ? { ...direct, channel: 'direct' } : { success: false, error: `${result.error} / ${direct.error}` };
  }
  try {
    await supabase.from('instagram_dm_log').insert({
      tenant_id: bag.tenant_id,
      comment_id: commentId,
      order_id: bag.order_id ?? null,
      instagram_user_id: bag.instagram_user_id,
      username: bag.username ?? null,
      dm_type: 'payment_link',
      message: message.slice(0, 2000),
      status: result.success ? 'sent' : 'failed',
      channel: result.channel ?? null,
      error: result.success ? null : (result.error || 'unknown').slice(0, 500),
    });
  } catch (_) { /* log é best-effort */ }
  return result;
}

const WHATSAPP_TIMEOUT_MS = 60_000;

/**
 * Manda o link de pagamento de uma sacola. Retorna o novo status, ou:
 *  'unchanged' — o pedido não ganhou produto novo desde o último link (nada sai; só manual com force);
 *  'busy'      — outro processamento está mandando esta sacola agora.
 * O envio é gravado ANTES de chamar o WhatsApp; tempo esgotado conta como enviado (sem nova tentativa).
 */
async function sendBagLink(supabase: any, cache: Map<string, any>, bag: any, opts: { prefix?: string; force?: boolean } = {}): Promise<string> {
  const prefix = opts.prefix || '';
  const info = await tenantInfo(supabase, cache, bag.tenant_id);
  if (!info.enabled) return bag.status;
  const now = new Date();

  const { data: items } = await supabase.from('cart_items').select('product_id, qty, product_name, unit_price').eq('cart_id', bag.cart_id);
  if (!items || items.length === 0) {
    await supabase.from('instagram_sale_bags').update({ status: 'cancelled', last_error: 'sacola vazia', updated_at: now.toISOString() }).eq('id', bag.id);
    return 'cancelled';
  }

  const signature = bagSignature(items);
  const total = items.reduce((s: number, i: any) => s + Number(i.unit_price) * Number(i.qty), 0);
  if (!opts.force && bag.last_sent_signature && bag.last_sent_signature === signature) {
    // Nenhum produto novo desde o último link: não reenvia o mesmo conteúdo.
    await supabase.from('instagram_sale_bags')
      .update({ status: 'link_sent', send_after: null, total_amount: total, updated_at: now.toISOString() })
      .eq('id', bag.id).in('status', ['open', 'pending_phone']);
    return 'unchanged';
  }

  // Trava: só um processamento manda esta sacola (o cron roda a cada minuto e pode encavalar).
  const staleLock = new Date(now.getTime() - 3 * 60_000).toISOString();
  const { data: claimed } = await supabase
    .from('instagram_sale_bags')
    .update({ sending_at: now.toISOString(), send_after: null })
    .eq('id', bag.id)
    .or(`sending_at.is.null,sending_at.lt.${staleLock}`)
    .select('id');
  if (!claimed || claimed.length === 0) return 'busy';

  const isLive = bag.source === 'live';
  // Live: sem vencimento de reserva. Post: reserva de N minutos (se a loja usa reserva).
  const reservedUntil = isLive || info.settings.reservation_enabled === false
    ? null
    : new Date(now.getTime() + info.settings.reservation_minutes * 60_000).toISOString();
  const prev = { status: bag.status, last_sent_signature: bag.last_sent_signature ?? null };

  const { phone, name } = await resolvePhone(supabase, bag);
  const checkoutUrl = `https://app.cartzy.com.br/t/${info.slug}/checkout`;
  const message = prefix + renderPaymentLinkMessage({
    name,
    items,
    total,
    checkoutUrl,
    reservationMinutes: reservedUntil ? info.settings.reservation_minutes : 0,
    template: info.settings.msg_payment_link,
  });

  // Grava o envio ANTES de mandar: se a função cair no meio, o link não sai duas vezes.
  await supabase
    .from('instagram_sale_bags')
    .update({
      status: 'link_sent',
      customer_phone: phone,
      link_sent_at: now.toISOString(),
      reserved_until: reservedUntil,
      total_amount: total,
      last_sent_signature: signature,
      last_error: null,
      updated_at: now.toISOString(),
    })
    .eq('id', bag.id);

  const unlock = (patch: Record<string, unknown> = {}) =>
    supabase.from('instagram_sale_bags').update({ sending_at: null, ...patch }).eq('id', bag.id);

  if (!phone) {
    // Só tem Instagram: o mesmo link vai pelo Direct (resposta rápida da Meta: sucesso ou erro claro).
    const dm = await sendLinkByDirect(supabase, bag, message, checkoutUrl);
    if (!dm.success) {
      await unlock({
        status: 'pending_phone', last_sent_signature: prev.last_sent_signature, link_sent_at: bag.link_sent_at ?? null,
        last_error: `Direct: ${(dm.error || 'falhou').slice(0, 200)}`, updated_at: new Date().toISOString(),
      });
      return 'pending_phone';
    }
    await unlock();
    return 'link_sent';
  }

  let res: { ok: boolean; status: number; body: string } | null = null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), WHATSAPP_TIMEOUT_MS);
  try {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/zapi-send-message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE_KEY}` },
      // typing:false — link de pagamento sai sem "digitando" (a simulação passava de 150 s e gerava reenvio).
      body: JSON.stringify({ tenant_id: bag.tenant_id, phone, message, typing: false }),
      signal: ctrl.signal,
    });
    res = { ok: r.ok, status: r.status, body: await r.text().catch(() => '') };
  } catch (_) {
    res = null; // tempo esgotado / conexão caiu
  } finally {
    clearTimeout(timer);
  }

  const outcome = classifyWhatsAppResult(res);
  if (outcome === 'failed') {
    // Falha clara do WhatsApp (sem conexão, número inválido...): volta como estava e tenta de novo em 5 min.
    await unlock({
      status: prev.status, last_sent_signature: prev.last_sent_signature, link_sent_at: bag.link_sent_at ?? null,
      last_error: `WhatsApp ${res?.status}: ${(res?.body || '').slice(0, 200)}`,
      send_after: new Date(Date.now() + 5 * 60_000).toISOString(), updated_at: new Date().toISOString(),
    });
    return prev.status;
  }
  await unlock(outcome === 'unknown'
    ? { last_error: `WhatsApp sem resposta (${res ? `HTTP ${res.status}` : 'tempo esgotado'}): considerado enviado, sem nova tentativa` }
    : {});
  return 'link_sent';
}

/**
 * Reserva vencida sem pagamento (só post; live não vence): tira os itens do carrinho e devolve o estoque
 * na MESMA transação (RPC expire_sale_bag). Nunca devolve estoque com o item ainda no pedido.
 */
async function expireBag(supabase: any, bag: any): Promise<boolean> {
  const { data: released, error } = await supabase.rpc('expire_sale_bag', { p_bag_id: bag.id });
  if (error) {
    console.error('[instagram-sales-processor] expire_sale_bag:', error.message);
    return false;
  }
  const list: Array<{ product_id: number; qty: number }> = Array.isArray(released) ? released : [];
  for (const it of list) {
    // Próximas da fila ficam "available" para a loja chamar (aparece no painel).
    const { data: next } = await supabase
      .from('instagram_waitlist')
      .select('id')
      .eq('tenant_id', bag.tenant_id)
      .eq('product_id', it.product_id)
      .eq('status', 'waiting')
      .order('created_at', { ascending: true })
      .limit(Math.max(1, Number(it.qty) || 1));
    if (next?.length) {
      await supabase.from('instagram_waitlist').update({ status: 'available' }).in('id', next.map((n: any) => n.id));
    }
  }
  return list.length > 0;
}

async function tick(supabase: any) {
  const cache = new Map<string, any>();
  const nowIso = new Date().toISOString();
  const out = { sent: 0, pending_phone: 0, expired: 0, paid: 0, unchanged: 0 };

  // 1) Posts com prazo vencido + sacolas aguardando telefone (tenta de novo)
  const { data: due } = await supabase
    .from('instagram_sale_bags')
    .select('*')
    .in('status', ['open', 'pending_phone'])
    .not('send_after', 'is', null)
    .lte('send_after', nowIso)
    .order('send_after', { ascending: true })
    .limit(BATCH);
  for (const bag of due || []) {
    const st = await sendBagLink(supabase, cache, bag);
    if (st === 'link_sent') out.sent++;
    if (st === 'unchanged') out.unchanged++;
    if (st === 'pending_phone') {
      out.pending_phone++;
      // tenta de novo em 10 min (cliente pode se cadastrar depois do pedido de WhatsApp)
      await supabase.from('instagram_sale_bags').update({ send_after: new Date(Date.now() + 10 * 60_000).toISOString() }).eq('id', bag.id);
    }
  }

  // 2/3) Reservas: pagas viram "paid"; vencidas são liberadas
  const { data: sent } = await supabase
    .from('instagram_sale_bags')
    .select('*')
    .eq('status', 'link_sent')
    .limit(BATCH * 5);
  const orderIds = (sent || []).map((b: any) => b.order_id).filter(Boolean);
  const paidSet = new Set<number>();
  if (orderIds.length) {
    const { data: paid } = await supabase.from('orders').select('id').in('id', orderIds).eq('is_paid', true);
    for (const p of paid || []) paidSet.add(Number(p.id));
  }
  for (const bag of sent || []) {
    if (bag.order_id && paidSet.has(Number(bag.order_id))) {
      await supabase.from('instagram_sale_bags').update({ status: 'paid', updated_at: nowIso }).eq('id', bag.id);
      out.paid++;
      continue;
    }
    if (bag.reserved_until && bag.reserved_until <= nowIso) {
      const info = await tenantInfo(supabase, cache, bag.tenant_id);
      if (!info.enabled || info.settings.reservation_enabled === false) continue;
      if (await expireBag(supabase, bag)) out.expired++;
    }
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);
  const body = await req.json().catch(() => ({}));
  const action = body?.action || 'tick';

  try {
    if (action === 'tick') {
      return json({ ok: true, ...(await tick(supabase)) });
    }

    const tenantId = String(body?.tenant_id || '');
    if (!tenantId) return json({ error: 'tenant_id obrigatório' }, 400);
    const guard = await authorizeTenantCaller(req, supabase, tenantId);
    if (!guard.ok) return guardResponse(guard, corsHeaders);

    const cache = new Map<string, any>();
    const info = await tenantInfo(supabase, cache, tenantId);
    if (!info.enabled) return json({ error: 'Vendas pelo Instagram não está liberado para esta empresa' }, 403);

    if (action === 'end_live') {
      const sessionId = String(body?.session_id || '');
      const { data: session } = await supabase
        .from('instagram_live_sessions')
        .select('id, status')
        .eq('id', sessionId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (!session) return json({ error: 'Live não encontrada' }, 404);
      if (session.status === 'active') {
        await supabase.from('instagram_live_sessions').update({ status: 'ended', ended_at: new Date().toISOString() }).eq('id', sessionId);
      }
      const { data: bags } = await supabase
        .from('instagram_sale_bags')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('live_session_id', sessionId)
        .in('status', ['open', 'pending_phone']);
      const result = { sent: 0, pending_phone: 0, failed: 0, unchanged: 0 };
      for (const bag of bags || []) {
        const st = await sendBagLink(supabase, cache, bag);
        if (st === 'link_sent') result.sent++;
        else if (st === 'unchanged' || st === 'busy') result.unchanged++;
        else if (st === 'pending_phone') {
          result.pending_phone++;
          await supabase.from('instagram_sale_bags').update({ send_after: new Date(Date.now() + 10 * 60_000).toISOString() }).eq('id', bag.id);
        } else result.failed++;
      }
      return json({ ok: true, ...result });
    }

    if (action === 'send_media') {
      // Manda agora o link de todas as sacolas abertas de uma live (media_id), sem precisar de sessão.
      const mediaId = String(body?.media_id || '');
      if (!mediaId) return json({ error: 'media_id obrigatório' }, 400);
      const { data: bags } = await supabase
        .from('instagram_sale_bags')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('media_id', mediaId)
        .in('status', ['open', 'pending_phone']);
      const result = { sent: 0, pending_phone: 0, failed: 0, unchanged: 0 };
      for (const bag of bags || []) {
        const st = await sendBagLink(supabase, cache, bag);
        if (st === 'link_sent') result.sent++;
        else if (st === 'unchanged' || st === 'busy') result.unchanged++;
        else if (st === 'pending_phone') result.pending_phone++;
        else result.failed++;
      }
      return json({ ok: true, ...result });
    }

    if (action === 'charge_media') {
      // Cobra de uma vez quem ainda não pagou numa live/post/reels/story: link de novo, com lembrete na frente.
      const mediaId = String(body?.media_id || '');
      if (!mediaId) return json({ error: 'media_id obrigatório' }, 400);
      const { data: bags } = await supabase
        .from('instagram_sale_bags')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('media_id', mediaId)
        .in('status', ['open', 'pending_phone', 'link_sent']);
      const orderIds = (bags || []).map((b: any) => b.order_id).filter(Boolean);
      const paidSet = new Set<number>();
      if (orderIds.length) {
        const { data: paid } = await supabase.from('orders').select('id').in('id', orderIds).eq('is_paid', true);
        for (const p of paid || []) paidSet.add(Number(p.id));
      }
      const result = { sent: 0, pending_phone: 0, failed: 0, paid: 0 };
      const prefix = '⏰ Lembrete: seu pedido ainda está aguardando pagamento.\n\n';
      for (const bag of bags || []) {
        if (bag.order_id && paidSet.has(Number(bag.order_id))) {
          await supabase.from('instagram_sale_bags').update({ status: 'paid', updated_at: new Date().toISOString() }).eq('id', bag.id);
          result.paid++;
          continue;
        }
        // Cobrança manual do administrador: manda mesmo sem produto novo.
        const st = await sendBagLink(supabase, cache, bag, { prefix, force: true });
        if (st === 'link_sent') result.sent++;
        else if (st === 'pending_phone') result.pending_phone++;
        else result.failed++;
      }
      return json({ ok: true, ...result });
    }

    if (action === 'list_media') {
      // Galeria: últimos posts/reels da conta conectada (5 por página, "ver mais" usa o cursor `after`).
      const { data: integ } = await supabase
        .from('integration_instagram')
        .select('page_access_token, access_token, instagram_username')
        .eq('tenant_id', tenantId)
        .eq('is_active', true)
        .maybeSingle();
      const token = integ?.page_access_token || integ?.access_token;
      if (!token) return json({ error: 'Conecte o Instagram da empresa primeiro' }, 400);
      const limit = Math.min(Math.max(Number(body?.limit) || 5, 1), 25);
      const kind = ['reels', 'posts', 'stories'].includes(body?.kind) ? String(body.kind) : 'all';
      const fields = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,comments_count,media_product_type';
      const toItem = (m: any) => ({
        id: String(m.id),
        caption: m.caption ? String(m.caption).slice(0, 300) : null,
        image: m.media_type === 'VIDEO' ? (m.thumbnail_url || m.media_url || null) : (m.media_url || m.thumbnail_url || null),
        is_video: m.media_type === 'VIDEO',
        permalink: m.permalink || null,
        timestamp: m.timestamp || null,
        comments_count: m.comments_count ?? null,
      });
      const base = 'https://graph.instagram.com/v21.0';

      if (kind === 'stories') {
        // Só existem stories no ar agora (24h). A cliente compra respondendo o story no Direct.
        const res = await fetch(`${base}/me/stories?fields=id,media_type,media_url,thumbnail_url,permalink,timestamp&access_token=${encodeURIComponent(token)}`);
        const mj = await res.json().catch(() => ({}));
        if (!res.ok) return json({ error: mj?.error?.message || 'Não consegui buscar os stories do Instagram' }, 502);
        return json({ ok: true, username: integ?.instagram_username || null, items: (mj?.data || []).map(toItem), next: null });
      }

      // Reels x Posts: o filtro é por tipo, então pode precisar de mais de uma página da Meta para juntar `limit` itens.
      const want = (m: any) => m.media_product_type !== 'LIVE' && m.media_product_type !== 'STORY'
        && (kind === 'all' || (kind === 'reels' ? m.media_product_type === 'REELS' : m.media_product_type !== 'REELS'));
      // `after` é o cursor da Meta ou "id:<último usado>|<cursor da página>" quando a página anterior foi usada pela metade.
      let cursor: string | null = body?.after ? String(body.after) : null;
      let skipUntil: string | null = null;
      if (cursor?.startsWith('id:')) {
        const [idPart, ...rest] = cursor.slice(3).split('|');
        skipUntil = idPart || null;
        cursor = rest.join('|') || null;
      }
      const items: any[] = [];
      let next: string | null = null;
      for (let page = 0; page < 6 && items.length < limit; page++) {
        const after = cursor ? `&after=${encodeURIComponent(cursor)}` : '';
        const res = await fetch(`${base}/me/media?fields=${fields}&limit=25${after}&access_token=${encodeURIComponent(token)}`);
        const mj = await res.json().catch(() => ({}));
        if (!res.ok) return json({ error: mj?.error?.message || 'Não consegui buscar os posts do Instagram' }, 502);
        const data: any[] = Array.isArray(mj?.data) ? mj.data : [];
        let stoppedAt = -1;
        let startAt = 0;
        if (skipUntil) {
          const idx = data.findIndex((m) => String(m.id) === skipUntil);
          startAt = idx >= 0 ? idx + 1 : 0;
          skipUntil = null;
        }
        for (let i = startAt; i < data.length; i++) {
          if (!want(data[i])) continue;
          items.push(toItem(data[i]));
          if (items.length >= limit) { stoppedAt = i; break; }
        }
        const hasMore = !!mj?.paging?.next;
        if (stoppedAt >= 0 && stoppedAt < data.length - 1) {
          // Parou no meio da página: o próximo "Ver mais" recomeça depois do último item usado.
          next = `id:${data[stoppedAt].id}|${cursor || ''}`;
          break;
        }
        cursor = hasMore ? (mj?.paging?.cursors?.after || null) : null;
        next = cursor;
        if (!cursor) break;
      }
      return json({ ok: true, username: integ?.instagram_username || null, items, next });
    }

    if (action === 'message' || action === 'mark_sent') {
      // Cobrança manual pelo Direct: devolve o texto para copiar, ou registra que a loja já mandou.
      const { data: bag } = await supabase
        .from('instagram_sale_bags')
        .select('*')
        .eq('id', String(body?.bag_id || ''))
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (!bag) return json({ error: 'Sacola não encontrada' }, 404);
      if (!['open', 'pending_phone', 'link_sent'].includes(bag.status)) return json({ error: `Sacola ${bag.status}` }, 409);
      const { data: items } = await supabase.from('cart_items').select('product_id, qty, product_name, unit_price').eq('cart_id', bag.cart_id);
      if (!items?.length) return json({ error: 'Sacola vazia' }, 409);
      const total = items.reduce((s: number, i: any) => s + Number(i.unit_price) * Number(i.qty), 0);
      if (action === 'mark_sent') {
        const now = new Date().toISOString();
        const { error } = await supabase.from('instagram_sale_bags')
          .update({ status: 'link_sent', send_after: null, link_sent_at: now, total_amount: total, last_sent_signature: bagSignature(items), last_error: null, updated_at: now })
          .eq('id', bag.id);
        if (error) return json({ error: 'Não consegui registrar' }, 500);
        return json({ ok: true });
      }
      const { name } = await resolvePhone(supabase, bag);
      const message = renderPaymentLinkMessage({
        name,
        items,
        total,
        checkoutUrl: `https://app.cartzy.com.br/t/${info.slug}/checkout`,
        reservationMinutes: 0,
        template: info.settings.msg_payment_link,
      });
      return json({ ok: true, message });
    }

    if (action === 'send_now') {
      const { data: bag } = await supabase
        .from('instagram_sale_bags')
        .select('*')
        .eq('id', String(body?.bag_id || ''))
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (!bag) return json({ error: 'Sacola não encontrada' }, 404);
      if (!['open', 'pending_phone', 'link_sent'].includes(bag.status)) return json({ error: `Sacola ${bag.status}` }, 409);
      // Envio manual de uma sacola pelo administrador: manda mesmo sem produto novo.
      const st = await sendBagLink(supabase, cache, bag, { force: true });
      return json({ ok: st === 'link_sent', status: st });
    }

    return json({ error: 'Ação desconhecida' }, 400);
  } catch (e: any) {
    console.error('[instagram-sales-processor] error:', e?.message || e);
    return json({ error: 'Erro interno' }, 500);
  }
});
