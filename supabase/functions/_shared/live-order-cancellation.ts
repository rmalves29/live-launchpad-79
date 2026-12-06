type CancelClient = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};

export async function cancelLiveOrder(client: CancelClient, input: {
  tenantId: string; orderId: number; phone: string; discard?: boolean;
}): Promise<{ cancelled: boolean; deleted: boolean }> {
  if (!Number.isSafeInteger(input.orderId) || input.orderId <= 0) {
    return { cancelled: false, deleted: false };
  }
  const { data, error } = await client.rpc('live_shop_cancel_order', {
    p_tenant_id: input.tenantId, p_order_id: input.orderId,
    p_phone: input.phone, p_discard: input.discard === true,
  });
  if (error || !data || typeof data !== 'object'
      || typeof (data as any).cancelled !== 'boolean' || typeof (data as any).deleted !== 'boolean') {
    throw new Error('Não foi possível confirmar o cancelamento. Atualize o pedido antes de tentar novamente.');
  }
  return data as { cancelled: boolean; deleted: boolean };
}
