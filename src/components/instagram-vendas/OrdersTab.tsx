import { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Receipt, Search } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { dt, money } from './data';

const db = supabase as any;

interface OrderRow {
  id: number;
  created_at: string;
  customer_name: string | null;
  customer_phone: string | null;
  total_amount: number | null;
  is_paid: boolean | null;
  is_cancelled: boolean | null;
}

/** Pedidos que vieram do Instagram (comentário em post/reels/story e live). */
export function OrdersTab({ tenantId }: { tenantId: string }) {
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'paid' | 'pending'>('all');

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      const since = new Date(Date.now() - 90 * 86400_000).toISOString();
      const { data } = await db
        .from('orders')
        .select('id, created_at, customer_name, customer_phone, total_amount, is_paid, is_cancelled')
        .eq('tenant_id', tenantId)
        .in('event_type', ['INSTAGRAM_COMMENT', 'INSTAGRAM_LIVE', 'INSTAGRAM_LIVE_MANYCHAT'])
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(1000);
      if (alive) { setRows(data || []); setLoading(false); }
    })();
    return () => { alive = false; };
  }, [tenantId]);

  const client = (o: OrderRow) => {
    const name = (o.customer_name || '').trim();
    const phone = (o.customer_phone || '').trim();
    if (name && phone && name.replace(/^@/, '').toLowerCase() !== phone.replace(/^@/, '').toLowerCase()) return { main: name, sub: phone };
    return { main: name || phone || '—', sub: null as string | null };
  };

  const list = useMemo(() => rows.filter((o) => {
    if (o.is_cancelled) return false;
    if (filter === 'paid' && !o.is_paid) return false;
    if (filter === 'pending' && o.is_paid) return false;
    if (!q.trim()) return true;
    const t = q.trim().toLowerCase().replace(/^#/, '');
    return String(o.id).includes(t) || (o.customer_name || '').toLowerCase().includes(t) || (o.customer_phone || '').toLowerCase().includes(t);
  }), [rows, q, filter]);

  const totals = useMemo(() => list.reduce((a, o) => {
    a.total += Number(o.total_amount || 0);
    if (o.is_paid) a.paid += Number(o.total_amount || 0);
    return a;
  }, { total: 0, paid: 0 }), [list]);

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
              <TableHead className="text-right">Valor da compra</TableHead>
              <TableHead className="text-center">Pago</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={5} className="text-center text-sm text-muted-foreground py-10">Carregando…</TableCell></TableRow>
            ) : list.length === 0 ? (
              <TableRow><TableCell colSpan={5} className="text-center text-sm text-muted-foreground py-10">Nenhum pedido do Instagram ainda.</TableCell></TableRow>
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
