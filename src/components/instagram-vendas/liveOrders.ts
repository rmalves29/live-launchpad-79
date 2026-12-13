// Pedidos da live: TODOS os pedidos de live do dia da loja, venham do comentário ou lançados no painel.
// "Live é uma coisa só": mesmo critério da tela Pedidos com o filtro Live
// (src/pages/pedidos/Index.tsx → event_type LIVE ou INSTAGRAM_LIVE, por event_date, não cancelados).
// Cada pedido tem uma origem só (não há duplicidade entre comentário e painel): soma tudo.
// A edge function supabase/functions/_shared/ig-live-report.ts repete esta conta: mantenha as duas iguais.
import { supabase } from '@/integrations/supabase/client';

const db = supabase as any;

export const LIVE_ORDER_EVENTS = ['LIVE', 'INSTAGRAM_LIVE'];

export interface LiveOrderRow { id: number; total_amount: number | null; is_paid: boolean | null; is_cancelled: boolean | null; customer_phone: string | null; customer_name: string | null; source: string | null; event_type: string | null; event_date: string | null }

export interface LiveOrderTotals {
  orders: number; paidOrders: number; sold: number; paid: number; clients: number;
  /** Origem: pelo comentário do Instagram, lançados no painel da live, e o resto (loja da live, lista de espera...). */
  fromComments: number; fromPanel: number; fromOther: number;
}

/** Dia (yyyy-MM-dd) no fuso de São Paulo — é o dia que vai em orders.event_date. */
export const spDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

export function totalsOf(rows: LiveOrderRow[]): LiveOrderTotals {
  const ok = rows.filter((o) => !o.is_cancelled);
  const paid = ok.filter((o) => o.is_paid);
  const sum = (l: LiveOrderRow[]) => l.reduce((n, o) => n + Number(o.total_amount || 0), 0);
  const fromComments = ok.filter((o) => o.source === 'instagram').length;
  const fromPanel = ok.filter((o) => o.source === 'live_admin').length;
  return {
    orders: ok.length, paidOrders: paid.length, sold: sum(ok), paid: sum(paid),
    clients: new Set(ok.map((o) => String(o.customer_phone || o.customer_name || o.id).replace(/^@/, '').toLowerCase())).size,
    fromComments, fromPanel, fromOther: ok.length - fromComments - fromPanel,
  };
}

/** "37 pelo comentário · 11 lançados no painel" (só as origens que existem). */
export function originHint(t: LiveOrderTotals): string | undefined {
  const parts = [
    t.fromComments ? `${t.fromComments} pelo comentário` : '',
    t.fromPanel ? `${t.fromPanel} lançado${t.fromPanel > 1 ? 's' : ''} no painel` : '',
    t.fromOther ? `${t.fromOther} por outros canais` : '',
  ].filter(Boolean);
  return parts.length > 1 ? parts.join(' · ') : undefined;
}

/** Pedidos de live (inclui cancelados; totalsOf tira) com event_date entre os dois dias, paginado. */
export async function fetchLiveOrders(tenantId: string, fromDay: string, toDay: string): Promise<LiveOrderRow[]> {
  const out: LiveOrderRow[] = [];
  for (let page = 0; page < 50; page++) {
    const { data, error } = await db.from('orders')
      .select('id, total_amount, is_paid, is_cancelled, customer_phone, customer_name, source, event_type, event_date')
      .eq('tenant_id', tenantId).in('event_type', LIVE_ORDER_EVENTS)
      .gte('event_date', fromDay).lte('event_date', toDay)
      .order('id').range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
