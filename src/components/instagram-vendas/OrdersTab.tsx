/**
 * OrdersTab — aba "Pedidos" do painel Vendas pelo Instagram.
 *
 * O que faz: lista os pedidos do Instagram dos últimos 90 dias (até 1000, sem cancelados), com filtro
 * Todos/Pagos/Não pagos, busca por nº do pedido, nome ou @, totais e a origem de cada pedido
 * (Live, Reels, Post, Stories ou "Instagram" quando não dá para saber).
 *
 * Quem usa: painel src/pages/instagram/Index.tsx.
 * Banco (só leitura): orders (tipos INSTAGRAM_*), instagram_live_comments (qual comentário gerou o pedido)
 *   e instagram_sale_posts (se o post é reels, post ou stories).
 */
import { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Receipt, Search } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { dt, money } from './data';

/** Cliente do Supabase sem tipagem (tabelas do Instagram não estão nos tipos gerados). */
const db = supabase as any;

/** Pedido como vem da tabela orders (só os campos usados aqui). */
interface OrderRow {
  id: number;
  created_at: string;
  customer_name: string | null;
  customer_phone: string | null;
  total_amount: number | null;
  is_paid: boolean | null;
  is_cancelled: boolean | null;
  event_type: string | null;
}

/** De onde veio o pedido e a cor da etiqueta de cada origem. */
type Origin = 'Live' | 'Reels' | 'Post' | 'Stories' | 'Instagram';
const ORIGIN_STYLE: Record<Origin, string> = {
  Live: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  Reels: 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300',
  Post: 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  Stories: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300',
  Instagram: 'bg-muted text-muted-foreground',
};

/** Pedidos que vieram do Instagram (comentário em post/reels/story e live). */
export function OrdersTab({ tenantId }: { tenantId: string }) {
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'paid' | 'pending'>('all');
  const [origins, setOrigins] = useState<Record<number, Origin>>({});
    /** Origem do pedido: tipo INSTAGRAM_LIVE* = Live; senão a origem descoberta pelos comentários. */
  const originOf = (o: OrderRow): Origin => String(o.event_type || '').startsWith('INSTAGRAM_LIVE') ? 'Live' : (origins[o.id] || 'Instagram');

    // Carrega os pedidos e descobre a origem dos que não são de live
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      const since = new Date(Date.now() - 90 * 86400_000).toISOString();
      const { data } = await db
        .from('orders')
        .select('id, created_at, customer_name, customer_phone, total_amount, is_paid, is_cancelled, event_type')
        .eq('tenant_id', tenantId)
        .in('event_type', ['INSTAGRAM_COMMENT', 'INSTAGRAM_LIVE', 'INSTAGRAM_LIVE_MANYCHAT'])
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(1000);
      const list: OrderRow[] = data || [];
      // Origem: live pelo tipo do pedido; senão pelo comentário que gerou o pedido (story_ = resposta de story)
      // e pela aba da galeria em que o post foi ativado (reels/posts).
      const ids = list.filter((o) => !String(o.event_type || '').startsWith('INSTAGRAM_LIVE')).map((o) => o.id);
      const map: Record<number, Origin> = {};
      if (ids.length) {
                // Só os 500 primeiros pedidos têm a origem procurada; os demais aparecem como "Instagram"
        const { data: cm } = await db.from('instagram_live_comments').select('order_id, comment_id, media_id, is_live')
          .eq('tenant_id', tenantId).in('order_id', ids.slice(0, 500));
        const medias = Array.from(new Set((cm || []).map((c: any) => c.media_id).filter(Boolean)));
        const kindByMedia: Record<string, string> = {};
        if (medias.length) {
          const { data: sp } = await db.from('instagram_sale_posts').select('media_id, media_kind').eq('tenant_id', tenantId).in('media_id', medias);
          for (const p of sp || []) if (p.media_kind) kindByMedia[p.media_id] = p.media_kind;
        }
        for (const c of cm || []) {
          if (!c.order_id || map[c.order_id]) continue;
          if (c.is_live) map[c.order_id] = 'Live';
          else if (String(c.comment_id || '').startsWith('story_') || kindByMedia[c.media_id] === 'stories') map[c.order_id] = 'Stories';
          else if (kindByMedia[c.media_id] === 'reels') map[c.order_id] = 'Reels';
          else if (kindByMedia[c.media_id] === 'posts') map[c.order_id] = 'Post';
        }
      }
      if (alive) { setRows(list); setOrigins(map); setLoading(false); }
    })();
    return () => { alive = false; };
  }, [tenantId]);

    /** Nome e telefone/@ da cliente para a coluna Cliente (não repete quando são iguais). */
  const client = (o: OrderRow) => {
    const name = (o.customer_name || '').trim();
    const phone = (o.customer_phone || '').trim();
    if (name && phone && name.replace(/^@/, '').toLowerCase() !== phone.replace(/^@/, '').toLowerCase()) return { main: name, sub: phone };
    return { main: name || phone || '—', sub: null as string | null };
  };

    // Aplica filtro (pago/não pago), busca e tira cancelados
  const list = useMemo(() => rows.filter((o) => {
    if (o.is_cancelled) return false;
    if (filter === 'paid' && !o.is_paid) return false;
    if (filter === 'pending' && o.is_paid) return false;
    if (!q.trim()) return true;
    const t = q.trim().toLowerCase().replace(/^#/, '');
    return String(o.id).includes(t) || (o.customer_name || '').toLowerCase().includes(t) || (o.customer_phone || '').toLowerCase().includes(t);
  }), [rows, q, filter]);

    // Total vendido e total pago da lista filtrada
  const totals = useMemo(() => list.reduce((a, o) => {
    a.total += Number(o.total_amount || 0);
    if (o.is_paid) a.paid += Number(o.total_amount || 0);
    return a;
  }, { total: 0, paid: 0 }), [list]);

    // ===== Seção: Tela (cabeçalho com filtros e tabela de pedidos) =====
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="text-base flex items-center gap-2"><Receipt className="h-4 w-4 text-pink-600" /> Pedidos do Instagram</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            {([['all', 'Todos'], ['paid', 'Pagos'], ['pending', 'Não pagos']] as const).map(([k, l]) => (
              <button key={k} onClick={() => setFilter(k)} className={`text-xs rounded-full px-3 py-1 border ${filter === k ? 'bg-primary text-primary-foreground border-primary' : 'bg-background'}`}>{l}</button>
            ))}
            <div className="relative"><Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8 w-56" placeholder="Pedido, nome ou @" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          </div>
        </div>
        <div className="text-xs text-muted-foreground">{list.length} pedido(s) · {money(totals.total)} em vendas · {money(totals.paid)} pagos · últimos 90 dias</div>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Data da compra</TableHead>
              <TableHead>Pedido</TableHead>
              <TableHead>Cliente</TableHead>
              <TableHead>Origem</TableHead>
              <TableHead className="text-right">Valor da compra</TableHead>
              <TableHead className="text-center">Pago</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={6} className="text-center text-sm text-muted-foreground py-10">Carregando…</TableCell></TableRow>
            ) : list.length === 0 ? (
              <TableRow><TableCell colSpan={6} className="text-center text-sm text-muted-foreground py-10">Nenhum pedido do Instagram ainda.</TableCell></TableRow>
            ) : list.map((o) => {
              const c = client(o);
              return (
                <TableRow key={o.id}>
                  <TableCell className="text-sm">{dt(o.created_at)}</TableCell>
                  <TableCell className="font-mono text-sm">#{o.id}</TableCell>
                  <TableCell>
                    <div className="text-sm font-medium">{c.main}</div>
                    {c.sub && <div className="text-xs text-muted-foreground">{c.sub}</div>}
                  </TableCell>
                  <TableCell><span className={`text-xs rounded-full px-2 py-0.5 ${ORIGIN_STYLE[originOf(o)]}`}>{originOf(o)}</span></TableCell>
                  <TableCell className="text-right text-sm font-semibold">{money(Number(o.total_amount || 0))}</TableCell>
                  <TableCell className="text-center">
                    {o.is_paid
                      ? <span className="text-xs rounded-full bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300 px-2 py-0.5">Pago</span>
                      : <span className="text-xs rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300 px-2 py-0.5">Pendente</span>}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
