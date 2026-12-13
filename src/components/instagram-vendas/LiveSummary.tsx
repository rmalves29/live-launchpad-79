import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { KpiCard, KpiGrid } from './KpiCard';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { MessageCircle, Hash, ShoppingBag, DollarSign, Users, Receipt, Package, Crown, Flame } from 'lucide-react';
import type { Summary } from './data';
import { money } from './data';

function Thumb({ src }: { src?: string | null }) {
  return src ? (
    <img src={src} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover border" loading="lazy" />
  ) : (
    <div className="h-11 w-11 shrink-0 rounded-lg bg-muted flex items-center justify-center">
      <Package className="h-5 w-5 text-muted-foreground" aria-hidden />
    </div>
  );
}

function Stock({ stock }: { stock: number | null | undefined }) {
  if (stock == null) return <span className="text-muted-foreground">—</span>;
  if (stock <= 0) return <Badge variant="destructive">Esgotado</Badge>;
  return <span className={`tabular-nums ${stock <= 2 ? 'text-amber-600 font-semibold' : ''}`}>{stock}</span>;
}

export function SummaryKpis({ s }: { s: Summary }) {
  return (
    <KpiGrid>
      <KpiCard label="Comentários" value={s.comments.toLocaleString('pt-BR')} icon={MessageCircle} color="blue" />
      <KpiCard label="Com código" value={s.withCode.toLocaleString('pt-BR')} icon={Hash} color="purple"
        hint={s.comments ? `${Math.round((s.withCode / s.comments) * 100)}% dos comentários` : undefined} />
      <KpiCard label="Pedidos" value={s.orders} icon={ShoppingBag} color="amber" hint={`${s.pieces} peças`} />
      <KpiCard label="Faturado" value={money(s.revenue)} icon={DollarSign} color="green" />
      <KpiCard label="Clientes" value={s.clients} icon={Users} color="red" />
      <KpiCard label="Ticket médio" value={money(s.ticket)} icon={Receipt} color="gray" />
    </KpiGrid>
  );
}

export function TopCommented({ s }: { s: Summary }) {
  const top = s.products.slice(0, 10);
  const max = Math.max(1, ...top.map((p) => p.comments));
  return (
    <Card className="h-full">
      <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><Flame className="h-4 w-4 text-orange-500" /> Mais comentados</CardTitle></CardHeader>
      <CardContent className="space-y-2.5">
        {top.length === 0 && <p className="text-sm text-muted-foreground">Nenhum código comentado ainda.</p>}
        {top.map((p, i) => (
          <div key={p.code} className="flex items-center gap-3">
            <span className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{i + 1}</span>
            <Thumb src={p.product?.image_url} />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <b className="shrink-0">{p.code}</b>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  <b className="text-sm text-foreground">{p.comments}</b> coment. · {p.qty} vend.{p.product && p.product.stock <= 0 && <span className="text-destructive font-medium"> · esgotado</span>}
                </span>
              </div>
              <div className="truncate text-xs text-muted-foreground" title={p.product?.name}>{p.product?.name || 'Código não cadastrado'}</div>
              <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                <div className="h-full rounded-full bg-gradient-to-r from-pink-500 via-fuchsia-500 to-purple-600" style={{ width: `${(p.comments / max) * 100}%` }} />
              </div>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function TopClients({ s, limit = 8 }: { s: Summary; limit?: number }) {
  return (
    <Card className="h-full">
      <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><Crown className="h-4 w-4 text-amber-500" /> Top clientes</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {s.clientsTop.length === 0 && <p className="text-sm text-muted-foreground">Ninguém comprou ainda.</p>}
        {s.clientsTop.slice(0, limit).map((c, i) => (
          <div key={c.username} className="flex items-center gap-3 text-sm">
            <div className={`h-7 w-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold text-white ${i === 0 ? 'bg-amber-500' : i === 1 ? 'bg-slate-400' : i === 2 ? 'bg-orange-700' : 'bg-gradient-to-br from-pink-500 to-purple-600'}`}>{i + 1}</div>
            <div className="min-w-0 flex-1"><div className="font-medium truncate">@{c.username}</div><div className="text-xs text-muted-foreground">{c.pieces} peça{c.pieces === 1 ? '' : 's'}</div></div>
            <div className="font-semibold tabular-nums">{money(c.revenue)}</div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function ProductsTable({ s }: { s: Summary }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><Package className="h-4 w-4 text-purple-600" /> Produtos comentados</CardTitle></CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Produto</TableHead>
              <TableHead className="text-right">Comentários</TableHead>
              <TableHead className="text-right">Compradoras</TableHead>
              <TableHead className="text-right">Vendidas</TableHead>
              <TableHead className="text-right">Faturado</TableHead>
              <TableHead className="text-right">Estoque</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {s.products.length === 0 && (
              <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-8">Quando alguém comentar um código, o produto aparece aqui.</TableCell></TableRow>
            )}
            {s.products.map((p) => {
              return (
                <TableRow key={p.code}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Thumb src={p.product?.image_url} />
                      <div className="min-w-0">
                        <div className="font-semibold">{p.code}</div>
                        <div className="text-xs text-muted-foreground line-clamp-2 max-w-[320px]">{p.product?.name || 'Código não cadastrado'}</div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{p.comments}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.buyers}</TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">{p.qty}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.revenue)}</TableCell>
                  <TableCell className="text-right">
                    <Stock stock={p.product?.stock} />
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

/** Resumo completo de uma live (usado na aba Live e nos Relatórios). */
export function LiveSummary({ s, kpis = true }: { s: Summary; kpis?: boolean }) {
  return (
    <div className="space-y-4">
      {kpis && <SummaryKpis s={s} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <TopCommented s={s} />
        <TopClients s={s} />
      </div>
      <ProductsTable s={s} />
    </div>
  );
}
