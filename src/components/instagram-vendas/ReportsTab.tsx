import { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ArrowLeft, Download, FileBarChart, ChevronRight } from 'lucide-react';
import type { IgData } from './useInstagramVendas';
import { day, downloadCsv, money, summarize, summaryCsvRows, type Summary } from './data';
import { LiveSummary } from './LiveSummary';
import { OrderKpis } from './OrderKpis';
import { fetchLiveOrders, spDay, totalsOf, type LiveOrderRow, type LiveOrderTotals } from './liveOrders';

export function ReportsTab({ data, tenantId }: { data: IgData; tenantId: string }) {
  const { lives, comments, productsByCode, posts, reports } = data;
  const [open, setOpen] = useState<{ kind: 'live' | 'post'; id: string } | null>(null);

  // Pedidos de live por dia (comentário + lançados no painel), igual à tela Pedidos filtrada por Live.
  const [byDay, setByDay] = useState<Map<string, LiveOrderTotals> | null>(null);
  const range = useMemo(() => {
    const days = lives.flatMap((l) => [spDay(l.started_at), spDay(l.ended_at)]).sort();
    return days.length ? `${days[0]}|${days[days.length - 1]}` : '';
  }, [lives]);
  useEffect(() => {
    if (!range) return;
    let alive = true;
    const [fromDay, toDay] = range.split('|');
    fetchLiveOrders(tenantId, fromDay, toDay).then((rows) => {
      const g = new Map<string, LiveOrderRow[]>();
      for (const o of rows) if (o.event_date) g.set(o.event_date, [...(g.get(o.event_date) || []), o]);
      if (alive) setByDay(new Map([...g].map(([d, l]) => [d, totalsOf(l)])));
    }).catch(() => { if (alive) setByDay(null); });
    return () => { alive = false; };
  }, [tenantId, range]);
  // Ao vivo (pagamentos atualizados) quando carregou; senão a foto gravada no fechamento da live.
  const dayTotals = (r: { started_at: string; s: Summary }) => byDay?.get(spDay(r.started_at)) ?? r.s.dayOrders;

  const liveRows = useMemo(() => lives.map((l) => {
    // Live encerrada com resumo fechado: usa o resumo gravado (não muda se o preço mudar depois).
    const closed = !l.isNow ? reports.get(l.media_id) : undefined;
    if (closed) return { ...l, s: closed, closed: true };
    const cs = comments.filter((c) => c.is_live && (c.media_id || 'sem-id') === l.media_id);
    return { ...l, s: summarize(cs, productsByCode), closed: false };
  }), [lives, comments, productsByCode, reports]);

  const postRows = useMemo(() => posts.map((p) => {
    const cs = comments.filter((c) => !c.is_live && c.media_id === p.media_id);
    return { post: p, s: summarize(cs, productsByCode) };
  }), [posts, comments, productsByCode]);

  // Faturado em lives = soma dos pedidos de live de cada dia (cada dia conta uma vez, mesmo com 2 lives no dia).
  const totals = useMemo(() => {
    const t = liveRows.reduce((t, r) => ({ revenue: t.revenue + r.s.revenue, pieces: t.pieces + r.s.pieces }), { revenue: 0, pieces: 0 });
    if (!byDay) return t;
    const days = new Set(liveRows.map((r) => spDay(r.started_at)));
    return { ...t, revenue: [...days].reduce((n, d) => n + (byDay.get(d)?.sold || 0), 0) };
  }, [liveRows, byDay]);

  if (open) {
    const isLive = open.kind === 'live';
    const cs = comments.filter((c) => (isLive ? c.is_live && (c.media_id || 'sem-id') === open.id : !c.is_live && c.media_id === open.id));
    const live = lives.find((l) => l.media_id === open.id);
    const closed = isLive && live && !live.isNow ? reports.get(open.id) : undefined;
    const s = closed || summarize(cs, productsByCode);
    const post = posts.find((p) => p.media_id === open.id);
    const title = isLive ? `Live de ${live ? day(live.started_at) : ''}` : post?.title || 'Post';
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" onClick={() => setOpen(null)}><ArrowLeft className="h-4 w-4" /> Voltar aos relatórios</Button>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold">{title}</h2>
            {closed && <span className="text-xs rounded-full bg-muted px-2 py-0.5 text-muted-foreground">Resumo fechado no fim da live</span>}
            <Button variant="outline" onClick={() => downloadCsv(`instagram-${open.kind}-${open.id}.csv`, summaryCsvRows(s))}><Download className="h-4 w-4" /> Exportar CSV</Button>
          </div>
        </div>
        {isLive && live && <OrderKpis tenantId={tenantId} codes={s.withCode} from={live.started_at} to={live.ended_at} />}
        <LiveSummary s={s} kpis={!isLive || !live} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Card className="p-4"><div className="text-xs text-muted-foreground">Lives nos últimos 90 dias</div><div className="text-2xl font-bold">{lives.length}</div></Card>
        <Card className="p-4"><div className="text-xs text-muted-foreground">Peças vendidas em lives</div><div className="text-2xl font-bold">{totals.pieces}</div></Card>
        <Card className="p-4"><div className="text-xs text-muted-foreground">Vendido em lives (todos os pedidos de live)</div><div className="text-2xl font-bold">{money(totals.revenue)}</div></Card>
      </div>

      <Card>
        <CardHeader className="pb-2 flex-row items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2"><FileBarChart className="h-4 w-4 text-purple-600" /> Lives</CardTitle>
          <Button size="sm" variant="outline" disabled={!liveRows.length} onClick={() => downloadCsv('instagram-lives.csv', [
            ['Data', 'Comentários', 'Com código', 'Pedidos', 'Pelo comentário', 'Lançados no painel', 'Peças (comentários)', 'Vendido', 'Pago', 'Clientes'],
            ...liveRows.map((r) => {
              const t = dayTotals(r);
              const n = (v: number) => v.toFixed(2).replace('.', ',');
              return [day(r.started_at), r.s.comments, r.s.withCode, t?.orders ?? r.s.orders, t?.fromComments ?? '', t?.fromPanel ?? '', r.s.pieces, n(t?.sold ?? r.s.revenue), t ? n(t.paid) : '', t?.clients ?? r.s.clients];
            }),
          ])}><Download className="h-4 w-4" /> Exportar</Button>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Live</TableHead><TableHead className="text-right">Comentários</TableHead><TableHead className="text-right">Pedidos</TableHead>
              <TableHead className="text-right">Peças</TableHead><TableHead className="text-right">Clientes</TableHead><TableHead className="text-right">Vendido</TableHead><TableHead className="text-right">Pago</TableHead>
              <TableHead>Mais comentado</TableHead><TableHead />
            </TableRow></TableHeader>
            <TableBody>
              {liveRows.length === 0 && <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground py-8">As lives aparecem aqui assim que começam.</TableCell></TableRow>}
              {liveRows.map((r) => { const t = dayTotals(r); return (
                <TableRow key={r.media_id} className="cursor-pointer" onClick={() => setOpen({ kind: 'live', id: r.media_id })}>
                  <TableCell><div className="font-medium">{day(r.started_at)}</div><div className="text-xs text-muted-foreground">{new Date(r.started_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} – {new Date(r.ended_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div></TableCell>
                  <TableCell className="text-right tabular-nums">{r.s.comments}</TableCell>
                  <TableCell className="text-right tabular-nums">{t?.orders ?? r.s.orders}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.s.pieces}</TableCell>
                  <TableCell className="text-right tabular-nums">{t?.clients ?? r.s.clients}</TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">{money(t?.sold ?? r.s.revenue)}</TableCell>
                  <TableCell className="text-right tabular-nums">{t ? money(t.paid) : '—'}</TableCell>
                  <TableCell className="text-sm">{r.s.products[0] ? `${r.s.products[0].code} (${r.s.products[0].comments})` : '—'}</TableCell>
                  <TableCell><ChevronRight className="h-4 w-4 text-muted-foreground" /></TableCell>
                </TableRow>
              ); })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {postRows.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Posts que vendem</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Post</TableHead><TableHead className="text-right">Comentários</TableHead><TableHead className="text-right">Peças</TableHead><TableHead className="text-right">Faturado</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {postRows.map((r) => (
                  <TableRow key={r.post.id} className="cursor-pointer" onClick={() => setOpen({ kind: 'post', id: r.post.media_id })}>
                    <TableCell className="font-medium">{r.post.title || r.post.media_id}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.s.comments}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.s.pieces}</TableCell>
                    <TableCell className="text-right tabular-nums font-semibold">{money(r.s.revenue)}</TableCell>
                    <TableCell><ChevronRight className="h-4 w-4 text-muted-foreground" /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
