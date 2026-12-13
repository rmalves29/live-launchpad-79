/**
 * ReportsTab — aba "Relatórios" do painel Vendas pelo Instagram.
 *
 * O que faz: lista as lives dos últimos 90 dias e os posts que vendem, cada um com comentários, pedidos,
 * peças, clientes e faturado; ao clicar abre o resumo completo (LiveSummary) com exportação em CSV.
 * Live encerrada usa o resumo fechado gravado no fim dela (instagram_live_reports), que não muda depois;
 * as demais são calculadas na hora pelos comentários (summarize).
 *
 * Quem usa: painel src/pages/instagram/Index.tsx. Não busca nada no banco: usa os dados do useInstagramVendas.
 */
import { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ArrowLeft, Download, FileBarChart, ChevronRight } from 'lucide-react';
import type { IgData } from './useInstagramVendas';
import { day, downloadCsv, money, summarize, summaryCsvRows } from './data';
import { LiveSummary } from './LiveSummary';

/** Aba Relatórios. "open" guarda a live/post aberto em detalhe (null = lista). */
export function ReportsTab({ data }: { data: IgData }) {
  const { lives, comments, productsByCode, posts, reports } = data;
  const [open, setOpen] = useState<{ kind: 'live' | 'post'; id: string } | null>(null);

    // Uma linha por live com seu resumo
  const liveRows = useMemo(() => lives.map((l) => {
    // Live encerrada com resumo fechado: usa o resumo gravado (não muda se o preço mudar depois).
    const closed = !l.isNow ? reports.get(l.media_id) : undefined;
    if (closed) return { ...l, s: closed, closed: true };
    const cs = comments.filter((c) => c.is_live && (c.media_id || 'sem-id') === l.media_id);
    return { ...l, s: summarize(cs, productsByCode), closed: false };
  }), [lives, comments, productsByCode, reports]);

    // Uma linha por post que vende, com o resumo dos comentários dele (fora de live)
  const postRows = useMemo(() => posts.map((p) => {
    const cs = comments.filter((c) => !c.is_live && c.media_id === p.media_id);
    return { post: p, s: summarize(cs, productsByCode) };
  }), [posts, comments, productsByCode]);

    // Somatório de todas as lives (peças, faturado, pedidos) para os cartões do topo
  const totals = useMemo(() => liveRows.reduce((t, r) => ({ revenue: t.revenue + r.s.revenue, pieces: t.pieces + r.s.pieces, orders: t.orders + r.s.orders }), { revenue: 0, pieces: 0, orders: 0 }), [liveRows]);

    // ===== Seção: Detalhe de uma live/post =====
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
        <LiveSummary s={s} />
      </div>
    );
  }

    // ===== Seção: Lista (cartões do topo, tabela de lives e de posts) =====
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Card className="p-4"><div className="text-xs text-muted-foreground">Lives nos últimos 90 dias</div><div className="text-2xl font-bold">{lives.length}</div></Card>
        <Card className="p-4"><div className="text-xs text-muted-foreground">Peças vendidas em lives</div><div className="text-2xl font-bold">{totals.pieces}</div></Card>
        <Card className="p-4"><div className="text-xs text-muted-foreground">Faturado em lives</div><div className="text-2xl font-bold">{money(totals.revenue)}</div></Card>
      </div>

      <Card>
        <CardHeader className="pb-2 flex-row items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2"><FileBarChart className="h-4 w-4 text-purple-600" /> Lives</CardTitle>
          <Button size="sm" variant="outline" disabled={!liveRows.length} onClick={() => downloadCsv('instagram-lives.csv', [
            ['Data', 'Comentários', 'Com código', 'Pedidos', 'Peças', 'Faturado', 'Clientes', 'Ticket médio'],
            ...liveRows.map((r) => [day(r.started_at), r.s.comments, r.s.withCode, r.s.orders, r.s.pieces, r.s.revenue.toFixed(2).replace('.', ','), r.s.clients, r.s.ticket.toFixed(2).replace('.', ',')]),
          ])}><Download className="h-4 w-4" /> Exportar</Button>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader><TableRow>
              <TableHead>Live</TableHead><TableHead className="text-right">Comentários</TableHead><TableHead className="text-right">Pedidos</TableHead>
              <TableHead className="text-right">Peças</TableHead><TableHead className="text-right">Clientes</TableHead><TableHead className="text-right">Faturado</TableHead>
              <TableHead>Mais comentado</TableHead><TableHead />
            </TableRow></TableHeader>
            <TableBody>
              {liveRows.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-8">As lives aparecem aqui assim que começam.</TableCell></TableRow>}
              {liveRows.map((r) => (
                <TableRow key={r.media_id} className="cursor-pointer" onClick={() => setOpen({ kind: 'live', id: r.media_id })}>
                  <TableCell><div className="font-medium">{day(r.started_at)}</div><div className="text-xs text-muted-foreground">{new Date(r.started_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} – {new Date(r.ended_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div></TableCell>
                  <TableCell className="text-right tabular-nums">{r.s.comments}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.s.orders}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.s.pieces}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.s.clients}</TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">{money(r.s.revenue)}</TableCell>
                  <TableCell className="text-sm">{r.s.products[0] ? `${r.s.products[0].code} (${r.s.products[0].comments})` : '—'}</TableCell>
                  <TableCell><ChevronRight className="h-4 w-4 text-muted-foreground" /></TableCell>
                </TableRow>
              ))}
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
