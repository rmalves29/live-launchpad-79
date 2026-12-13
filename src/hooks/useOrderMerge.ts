/**
 * "Juntar com pedido anterior" no checkout público (pages/pedidos/PublicCheckout.tsx).
 * Se a loja permite juntar pedidos (order_merge_days > 0) e o cliente tem pedido PAGO nesse período,
 * o checkout oferece a opção de frete MERGE_ORDER_SHIPPING_OPTION (frete grátis, sai junto com o pedido anterior).
 * Banco (funções SECURITY DEFINER, porque o checkout é anônimo e as tabelas têm RLS):
 * `get_tenant_order_merge_days` e `get_paid_orders_for_merge`.
 */
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { normalizeForStorage } from '@/lib/phone-utils';

/** Pedido pago que pode ser juntado (id, data e total). */
export interface MergeableOrder {
  id: number;
  created_at: string;
  total_amount: number;
}

/** O que o hook devolve: se há pedido pago no período, quais são, quantos dias a loja permite e estado da busca. */
export interface OrderMergeResult {
  hasPaidOrderWithinPeriod: boolean;
  mergeableOrders: MergeableOrder[];
  orderMergeDays: number;
  loading: boolean;
  error: string | null;
}

/**
 * Hook para verificar se o cliente tem pedidos PAGOS recentes que permitem juntar frete
 * 
 * @param tenantId - ID do tenant
 * @param customerPhone - Telefone do cliente (normalizado internamente)
 * @returns Resultado da verificação de pedidos para merge
 */
export function useOrderMerge(
  tenantId: string | null,
  customerPhone: string | null
): OrderMergeResult {
  const [hasPaidOrderWithinPeriod, setHasPaidOrderWithinPeriod] = useState(false);
  const [mergeableOrders, setMergeableOrders] = useState<MergeableOrder[]>([]);
  const [orderMergeDays, setOrderMergeDays] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Lê quantos dias a loja permite e busca os pedidos pagos do cliente nesse período. */
  const checkMergeableOrders = useCallback(async () => {
    if (!tenantId || !customerPhone) {
      setHasPaidOrderWithinPeriod(false);
      setMergeableOrders([]);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      // Buscar configuração order_merge_days via RPC (SECURITY DEFINER)
      // Necessário pois tenants tem RLS que bloqueia anon (checkout público)
      const { data: mergeDaysData, error: tenantError } = await supabase
        .rpc('get_tenant_order_merge_days', { p_tenant_id: tenantId });

      if (tenantError) {
        console.error('Erro ao buscar configuração do tenant:', tenantError);
        throw tenantError;
      }

      const mergeDays = Number(mergeDaysData ?? 0);
      setOrderMergeDays(mergeDays);


      // Se merge está desabilitado (0 dias), não há pedidos para juntar
      if (mergeDays <= 0) {
        setHasPaidOrderWithinPeriod(false);
        setMergeableOrders([]);
        return;
      }

      // Calcular data limite (X dias atrás)
      const limitDate = new Date();
      limitDate.setDate(limitDate.getDate() - mergeDays);
      const limitDateISO = limitDate.toISOString();

      // Telefone no mesmo formato em que é salvo no banco
      const normalizedPhone = normalizeForStorage(customerPhone);

      // Buscar pedidos PAGOS do cliente dentro do período via RPC (SECURITY DEFINER)
      // Necessário pois a tabela orders tem RLS que bloqueia acesso anônimo direto
      const { data: matchingOrders, error: ordersError } = await supabase
        .rpc('get_paid_orders_for_merge', {
          p_tenant_id: tenantId,
          p_customer_phone: normalizedPhone,
          p_from_date: limitDateISO
        });

      if (ordersError) {
        console.error('Erro ao buscar pedidos pagos:', ordersError);
        throw ordersError;
      }

      if ((matchingOrders || []).length > 0) {
        setHasPaidOrderWithinPeriod(true);
        setMergeableOrders((matchingOrders || []).map(o => ({
          id: o.id,
          created_at: o.created_at,
          total_amount: o.total_amount
        })));
        console.log(`✅ Cliente tem ${matchingOrders.length} pedido(s) pago(s) nos últimos ${mergeDays} dias - frete grátis disponível`);
      } else {
        setHasPaidOrderWithinPeriod(false);
        setMergeableOrders([]);
        console.log(`ℹ️ Nenhum pedido pago nos últimos ${mergeDays} dias para este cliente`);
      }
    } catch (err: any) {
      console.error('Erro ao verificar pedidos para merge:', err);
      setError(err.message);
      setHasPaidOrderWithinPeriod(false);
      setMergeableOrders([]);
    } finally {
      setLoading(false);
    }
  }, [tenantId, customerPhone]);

  // Refaz a verificação quando muda a loja ou o telefone
  useEffect(() => {
    checkMergeableOrders();
  }, [checkMergeableOrders]);

  return {
    hasPaidOrderWithinPeriod,
    mergeableOrders,
    orderMergeDays,
    loading,
    error
  };
}

/**
 * Opção de frete grátis para juntar com pedido anterior (pago)
 */
export const MERGE_ORDER_SHIPPING_OPTION = {
  id: 'merge_order',
  name: 'Juntar com pedido anterior',
  company: 'Frete Grátis',
  price: '0.00',
  delivery_time: 'Mesmo envio do pedido anterior',
  custom_price: '0.00',
  isMergeOption: true
};
