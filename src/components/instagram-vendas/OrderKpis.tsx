import { useEffect, useState } from 'react';
import { KpiCard, KpiGrid } from './KpiCard';
import { Hash, ShoppingBag, DollarSign, Wallet, Users, Receipt, CheckCircle2 } from 'lucide-react';
import { money } from './data';
import { fetchLiveOrders, originHint, spDay, totalsOf, type LiveOrderTotals } from './liveOrders';

const EMPTY: LiveOrderTotals = { orders: 0, paidOrders: 0, sold: 0, paid: 0, clients: 0, fromComments: 0, fromPanel: 0, fromOther: 0 };

/**
 * Cards da live a partir dos PEDIDOS reais: todos os pedidos de live do dia (comentário + lançados no painel),
 * igual à tela Pedidos filtrada por Live no mesmo dia. Live que vira a meia-noite pega os dois dias.
 */
export function OrderKpis({ tenantId, codes, from, to }: { tenantId: string; codes?: number; from: string | null; to: string | null }) {
  const [k, setK] = useState<LiveOrderTotals>(EMPTY);

  useEffect(() => {
    if (!from) return;
    let alive = true;
    const load = () => fetchLiveOrders(tenantId, spDay(from), spDay(to || from))
      .then((rows) => { if (alive) setK(totalsOf(rows)); })
      .catch(() => { /* mantém o último valor */ });
    load();
    // Pedidos lançados no painel e pagamentos não geram comentário: atualiza a cada minuto.
    const t = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [tenantId, from, to]);

  return (
    <KpiGrid>
      <KpiCard label="Valor vendido" value={money(k.sold)} icon={DollarSign} color="blue" hint="todos os pedidos de live do dia" />
      <KpiCard label="Valor pago" value={money(k.paid)} icon={Wallet} color="green"
        hint={k.sold ? `${Math.round((k.paid / k.sold) * 100)}% do vendido` : undefined} />
      <KpiCard label="Pedidos" value={k.orders.toLocaleString('pt-BR')} icon={ShoppingBag} color="amber" hint={originHint(k)} />
      <KpiCard label="Pedidos pagos" value={k.paidOrders.toLocaleString('pt-BR')} icon={CheckCircle2} color="green"
        hint={k.orders ? `${Math.round((k.paidOrders / k.orders) * 100)}% dos pedidos` : undefined} />
      <KpiCard label="Ticket médio" value={money(k.orders ? k.sold / k.orders : 0)} icon={Receipt} color="gray" />
      <KpiCard label="Clientes" value={k.clients.toLocaleString('pt-BR')} icon={Users} color="red" />
      {codes != null && <KpiCard label="Comentários com código" value={codes.toLocaleString('pt-BR')} icon={Hash} color="purple" />}
    </KpiGrid>
  );
}
