/**
 * OrderKpis — cartões de números de uma live calculados a partir dos PEDIDOS reais do Instagram.
 *
 * O que faz: busca os pedidos da loja (tipos INSTAGRAM_*) criados entre 5 min antes do início da live e 6 h
 * depois do último comentário, ignora cancelados e mostra pedidos, pagos, valor vendido, valor pago, clientes
 * e ticket médio (o nº de códigos vem pronto por props).
 *
 * Quem usa: LiveTab (e outras abas do painel Vendas pelo Instagram).
 * Banco: tabela orders (só leitura, até 5000 linhas).
 */
import { useEffect, useState } from 'react';
import { StatCard } from '@/components/ui/stat-card';
import { Hash, ShoppingBag, DollarSign, Wallet, Users, Receipt, CheckCircle2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { money } from './data';

/** Cliente do Supabase sem tipagem (as tabelas usadas aqui não estão nos tipos gerados). */
const db = supabase as any;
/** Tipos de pedido que vêm do Instagram. */
const IG_TYPES = ['INSTAGRAM_COMMENT', 'INSTAGRAM_LIVE', 'INSTAGRAM_LIVE_MANYCHAT'];

/** Cards da live a partir dos PEDIDOS reais do Instagram no período (não do comentário). */
export function OrderKpis({ tenantId, codes, from, to }: { tenantId: string; codes: number; from: string | null; to: string | null }) {
  const [k, setK] = useState({ orders: 0, paidOrders: 0, sold: 0, paid: 0, clients: 0 });

  useEffect(() => {
    if (!from) return;
    let alive = true;
    (async () => {
      const start = new Date(new Date(from).getTime() - 5 * 60_000).toISOString();
      // Pedido pode fechar depois que a live acaba (link chega depois): janela até 6h após o último comentário.
      const end = new Date(new Date(to || from).getTime() + 6 * 3600_000).toISOString();
      const { data } = await db.from('orders')
        .select('id, total_amount, is_paid, is_cancelled, customer_phone, customer_name')
        .eq('tenant_id', tenantId).in('event_type', IG_TYPES)
        .gte('created_at', start).lte('created_at', end).limit(5000);
            // Clientes únicas pelo telefone (ou nome/@), sem diferenciar maiúsculas
      const rows = (data || []).filter((o: any) => !o.is_cancelled);
      const clients = new Set(rows.map((o: any) => String(o.customer_phone || o.customer_name || o.id).replace(/^@/, '').toLowerCase()));
      if (alive) setK({
        orders: rows.length,
        paidOrders: rows.filter((o: any) => o.is_paid).length,
        sold: rows.reduce((n: number, o: any) => n + Number(o.total_amount || 0), 0),
        paid: rows.filter((o: any) => o.is_paid).reduce((n: number, o: any) => n + Number(o.total_amount || 0), 0),
        clients: clients.size,
      });
    })();
    return () => { alive = false; };
  }, [tenantId, from, to]);

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-7 gap-3">
      <StatCard label="Códigos" value={codes.toLocaleString('pt-BR')} icon={Hash} color="purple" />
      <StatCard label="Pedidos" value={k.orders.toLocaleString('pt-BR')} icon={ShoppingBag} color="amber" />
      <StatCard label="Pedidos pagos" value={k.paidOrders.toLocaleString('pt-BR')} icon={CheckCircle2} color="green"
        hint={k.orders ? `${Math.round((k.paidOrders / k.orders) * 100)}% dos pedidos` : undefined} />
      <StatCard label="Valor vendido" value={money(k.sold)} icon={DollarSign} color="blue" />
      <StatCard label="Valor pago" value={money(k.paid)} icon={Wallet} color="green" />
      <StatCard label="Clientes" value={k.clients.toLocaleString('pt-BR')} icon={Users} color="red" />
      <StatCard label="Ticket médio" value={money(k.orders ? k.sold / k.orders : 0)} icon={Receipt} color="gray" />
    </div>
  );
}
