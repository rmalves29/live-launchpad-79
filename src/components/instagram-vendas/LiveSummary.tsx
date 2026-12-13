/**
 * LiveSummary — blocos de resumo de uma live (ou post/período) do painel Vendas pelo Instagram.
 *
 * O que faz: só desenha, a partir de um Summary já calculado (função summarize em ./data):
 * números do topo (SummaryKpis), mais comentados (TopCommented), top clientes (TopClients),
 * tabela de produtos comentados com estoque (ProductsTable) e o resumo completo (LiveSummary).
 *
 * Quem usa: LiveTab, ReportsTab e outras abas do painel src/pages/instagram/Index.tsx.
 */
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { StatCard } from '@/components/ui/stat-card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { MessageCircle, Hash, ShoppingBag, DollarSign, Users, Receipt, Package, Crown, Flame } from 'lucide-react';
import type { Summary } from './data';
import { money } from './data';

/** Foto pequena do produto; sem foto, mostra o código num quadradinho colorido. */
function Thumb({ src, code }: { src?: string | null; code: string }) {
  return src ? (
    <img src={src} alt="" className="h-11 w-11 rounded-lg object-cover border" loading="lazy" />
  ) : (
    <div className="h-11 w-11 rounded-lg bg-gradient-to-br from-pink-100 to-purple-100 dark:from-pink-950 dark:to-purple-950 flex items-center justify-center text-[10px] font-semibold text-purple-700 dark:text-purple-300">
      {code}
    </div>
  );
}

/** Cartões de números: comentários, com código, pedidos, faturado, clientes e ticket médio. */
export function SummaryKpis({ s }: { s: Summary }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
      <StatCard label="Comentários" value={s.comments.toLocaleString('pt-BR')} icon={MessageCircle} color="blue" />
      <StatCard label="Com código" value={s.withCode.toLocaleString('pt-BR')} icon={Hash} color="purple"
        hint={s.comments ? `${Math.round((s.withCode / s.comments) * 100)}% dos comentários` : undefined} />
      <StatCard label="Pedidos" value={s.orders} icon={ShoppingBag} color="amber" hint={`${s.pieces} peças`} />
      <StatCard label="Faturado" value={money(s.revenue)} icon={DollarSign} color="green" />
      <StatCard label="Clientes" value={s.clients} icon={Users} color="red" />
      <StatCard label="Ticket médio" value={money(s.ticket)} icon={Receipt} color="gray" />
    </div>
  );
}

/** Os 10 códigos mais comentados, com barra proporcional. */
export function TopCommented({ s }: { s: Summary }) {
  const top = s.products.slice(0, 10);
  const max = Math.max(1, ...top.map((p) => p.comments));
  return (
    <Card className="h-full">
      <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><Flame className="h-4 w-4 text-orange-500" /> Mais comentados</CardTitle></CardHeader>
      <CardContent className="space-y-2.5">
        {top.length === 0 && <p className="text-sm text-muted-foreground">Nenhum código comentado ainda.</p>}
        {top.map((p, i) => (
          <div key={p.code} className="space-y-1">
            <div className="flex items-center justify-between text-sm gap-2">
              <span className="truncate"><span className="text-muted-foreground mr-1.5">{i + 1}.</span><b>{p.code}</b> <span className="text-muted-foreground">{p.product?.name}</span></span>
              <span className="shrink-0 tabular-nums font-medium">{p.comments}</span>
            </div>
            <div className="h-2 rounded-full bg-muted overflow-hidden">
              <div className="h-full rounded-full bg-gradient-to-r from-pink-500 via-fuchsia-500 to-purple-600" style={{ width: `${(p.comments / max) * 100}%` }} />
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** Clientes que mais compraram (por valor), até "limit" (padrão 8). */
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

/** Tabela de todos os produtos comentados: comentários, compradoras, vendidas, faturado e estoque. */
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
              const stock = p.product?.stock;
              return (
                <TableRow key={p.code}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Thumb src={p.product?.image_url} code={p.code} />
                      <div className="min-w-0">
                        <div className="font-semibold">{p.code}</div>
                        <div className="text-xs text-muted-foreground truncate max-w-[260px]">{p.product?.name || 'Código não cadastrado'}</div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{p.comments}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.buyers}</TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">{p.qty}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.revenue)}</TableCell>
                  <TableCell className="text-right">
                    {stock == null ? '—' : stock <= 0 ? <Badge variant="destructive">Esgotado</Badge>
                      : <span className={`tabular-nums ${stock <= 2 ? 'text-amber-600 font-semibold' : ''}`}>{stock}</span>}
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
export function LiveSummary({ s }: { s: Summary }) {
  return (
    <div className="space-y-4">
      <SummaryKpis s={s} />
      <div className="grid gap-4 lg:grid-cols-2">
        <TopCommented s={s} />
        <TopClients s={s} />
      </div>
      <ProductsTable s={s} />
    </div>
  );
}
