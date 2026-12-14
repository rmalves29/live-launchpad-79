// Vendas pelo Instagram — tipos, carga de dados e agregações do painel.
// A live é detectada sozinha: cada media_id com comentários is_live = true é uma live.

export type LiveMode = 'on_screen' | 'all_codes';
export interface Settings { tenant_id: string; live_mode: LiveMode; reservation_minutes: number; post_send_delay_minutes: number; ignored_usernames: string[]; reservation_enabled?: boolean; msg_payment_link?: string | null; msg_ask_phone?: string | null }
export interface SalePost { id: string; media_id: string; title: string | null; permalink: string | null; accepted_codes: string[] | null; ends_at: string | null; is_active: boolean; created_at: string }
export interface Bag { id: string; username: string | null; customer_phone: string | null; source: string; status: string; items_count: number; total_amount: number; last_comment_at: string; send_after: string | null; link_sent_at: string | null; reserved_until: string | null; last_error: string | null; media_id: string | null; order_id: number | null; last_dm_at?: string | null }
export interface Product { id: number; code: string; name: string; stock: number; price: number; image_url: string | null }
export interface CommentRow { id: string; username: string | null; comment_text: string; product_code: string | null; comment_status: string | null; matched_qty: number | null; created_at: string; is_live: boolean | null; media_id: string | null; order_id: number | null }

export const SOLD = new Set(['added', 'repeat_added', 'processed', 'order_created', 'cart_added']);
export const isSold = (c: CommentRow) => !!c.product_code && (SOLD.has(String(c.comment_status)) || !!c.order_id);

export const money = (v: number) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const dt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
export const day = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });

export const BAG_STATUS: Record<string, { label: string; tone: string }> = {
  open: { label: 'Sacola aberta', tone: 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300' },
  pending_phone: { label: 'Sem WhatsApp', tone: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
  link_sent: { label: 'Link enviado', tone: 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300' },
  paid: { label: 'Pago', tone: 'bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300' },
  expired: { label: 'Reserva expirou', tone: 'bg-muted text-muted-foreground' },
  cancelled: { label: 'Cancelada', tone: 'bg-muted text-muted-foreground' },
};

export const COMMENT_STATUS: Record<string, string> = {
  added: 'Na sacola', repeat_added: 'Na sacola (+)', out_of_stock: 'Esgotado', not_found: 'Código não existe',
  not_for_live: 'Não é da live', not_on_screen: 'Fora do produto em tela', not_for_sale: 'Post não vende',
  ignored: 'Ignorado', no_code: 'Sem código', duplicate: 'Repetido', paused: 'Pausado (não lançado)',
  blocked: 'Bloqueada',
};

export interface LiveInfo { media_id: string; started_at: string; ended_at: string; comments: number; isNow: boolean }

export interface IgLiveRow { media_id: string; status: string | null; started_at: string | null; last_seen_at: string | null; ended_at: string | null }

/**
 * Lives do painel: as que o Instagram informou (instagram_lives) + as que só aparecem pelos comentários.
 * Uma live nova entra na lista assim que começa, mesmo sem nenhum comentário ainda.
 * "Agora" = o Instagram diz que está no ar e foi vista há menos de 15 min, ou último comentário há menos de 15 min.
 */
export function groupLives(comments: CommentRow[], igLives: IgLiveRow[] = []): LiveInfo[] {
  const now = Date.now();
  const recent = (iso: string | null) => !!iso && now - new Date(iso).getTime() < 15 * 60_000;
  const map = new Map<string, LiveInfo>();
  const onAir = new Set<string>();
  for (const l of igLives) {
    if (!l.media_id || !l.started_at) continue;
    const end = l.ended_at || l.last_seen_at || l.started_at;
    map.set(l.media_id, { media_id: l.media_id, started_at: l.started_at, ended_at: end, comments: 0, isNow: false });
    if (String(l.status).toUpperCase() === 'LIVE' && !l.ended_at && recent(l.last_seen_at)) onAir.add(l.media_id);
  }
  for (const c of comments) {
    if (!c.is_live) continue;
    const id = c.media_id || 'sem-id';
    const cur = map.get(id) || { media_id: id, started_at: c.created_at, ended_at: c.created_at, comments: 0, isNow: false };
    if (c.created_at < cur.started_at) cur.started_at = c.created_at;
    if (c.created_at > cur.ended_at) cur.ended_at = c.created_at;
    cur.comments++;
    map.set(id, cur);
  }
  return [...map.values()]
    .map((l) => ({ ...l, isNow: onAir.has(l.media_id) || recent(l.ended_at) && l.comments > 0 }))
    .sort((a, b) => Number(b.isNow) - Number(a.isNow) || b.started_at.localeCompare(a.started_at));
}

export interface ProductStat { code: string; product: Product | null; comments: number; buyers: number; qty: number; revenue: number }
export interface ClientStat { username: string; pieces: number; revenue: number; comments: number }
export interface Summary {
  comments: number; withCode: number; orders: number; revenue: number; clients: number; ticket: number; pieces: number;
  products: ProductStat[]; clientsTop: ClientStat[];
  /** Só no resumo fechado: pedidos de live do dia no momento em que a live terminou (ver liveOrders.ts). */
  dayOrders?: import('./liveOrders').LiveOrderTotals;
}

/** Resumo de um conjunto de comentários (uma live, um post ou um período). */
export function summarize(comments: CommentRow[], productsByCode: Map<string, Product>): Summary {
  const prod = new Map<string, ProductStat & { buyerSet: Set<string> }>();
  const cli = new Map<string, ClientStat>();
  const orders = new Set<string>();
  let withCode = 0, revenue = 0, pieces = 0;

  for (const c of comments) {
    const user = (c.username || '').replace(/^@+/, '') || 'desconhecido';
    const cs = cli.get(user) || { username: user, pieces: 0, revenue: 0, comments: 0 };
    cs.comments++;
    if (c.product_code) {
      withCode++;
      const code = c.product_code.toUpperCase();
      const p = productsByCode.get(code) || null;
      const ps = prod.get(code) || { code, product: p, comments: 0, buyers: 0, qty: 0, revenue: 0, buyerSet: new Set<string>() };
      ps.comments++;
      if (isSold(c)) {
        const q = c.matched_qty || 1;
        const v = q * Number(p?.price || 0);
        ps.qty += q; ps.revenue += v; ps.buyerSet.add(user);
        cs.pieces += q; cs.revenue += v;
        pieces += q; revenue += v;
        orders.add(c.order_id ? String(c.order_id) : `u:${user}`);
      }
      prod.set(code, ps);
    }
    cli.set(user, cs);
  }

  const buyers = [...cli.values()].filter((c) => c.pieces > 0);
  return {
    comments: comments.length,
    withCode,
    orders: orders.size,
    revenue,
    pieces,
    clients: buyers.length,
    ticket: buyers.length ? revenue / buyers.length : 0,
    products: [...prod.values()].map(({ buyerSet, ...p }) => ({ ...p, buyers: buyerSet.size })).sort((a, b) => b.comments - a.comments),
    clientsTop: buyers.sort((a, b) => b.revenue - a.revenue || b.pieces - a.pieces),
  };
}

/** Baixa um CSV (separador ;, compatível com Excel pt-BR). */
export function downloadCsv(filename: string, rows: Array<Array<string | number>>) {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const blob = new Blob(['﻿' + rows.map((r) => r.map(esc).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function summaryCsvRows(s: Summary): Array<Array<string | number>> {
  return [
    ['Resumo'],
    ['Comentários', s.comments], ['Com código', s.withCode], ['Pedidos', s.orders], ['Peças', s.pieces],
    ['Faturado', s.revenue.toFixed(2).replace('.', ',')], ['Clientes', s.clients], ['Ticket médio', s.ticket.toFixed(2).replace('.', ',')],
    [],
    ['Código', 'Produto', 'Comentários', 'Compradoras', 'Peças', 'Faturado', 'Estoque'],
    ...s.products.map((p) => [p.code, p.product?.name || '', p.comments, p.buyers, p.qty, p.revenue.toFixed(2).replace('.', ','), p.product?.stock ?? '']),
    [],
    ['Cliente', 'Peças', 'Valor', 'Comentários'],
    ...s.clientsTop.map((c) => ['@' + c.username, c.pieces, c.revenue.toFixed(2).replace('.', ','), c.comments]),
  ];
}
