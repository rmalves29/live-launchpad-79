import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelLiveOrder } from '../supabase/functions/_shared/live-order-cancellation.ts';

const input = { tenantId: 'store-a', orderId: 42, phone: '11999990001' };
test('cancelamento confirma somente a resposta validada do banco', async () => {
  let calls = 0;
  const result = await cancelLiveOrder({ rpc: async (name, args) => {
    calls++;
    assert.equal(name, 'live_shop_cancel_order');
    assert.deepEqual(args, { p_tenant_id: 'store-a', p_order_id: 42, p_phone: '11999990001', p_discard: false });
    return { data: { cancelled: true, deleted: false }, error: null };
  } }, input);
  assert.deepEqual(result, { cancelled: true, deleted: false });
  assert.equal(calls, 1);
});
test('carrinho vazio usa a mesma operação transacional', async () => {
  const result = await cancelLiveOrder({ rpc: async (_, args) => {
    assert.equal(args.p_discard, true);
    return { data: { cancelled: true, deleted: true }, error: null };
  } }, { ...input, discard: true });
  assert.equal(result.deleted, true);
});
test('recusa do banco não é apresentada como cancelamento', async () => {
  const result = await cancelLiveOrder({ rpc: async () => ({ data: { cancelled: false, deleted: false }, error: null }) }, input);
  assert.equal(result.cancelled, false);
});
for (const data of [null, {}, { cancelled: true }, { cancelled: 'true', deleted: false }]) {
  test('resposta incompleta não confirma cancelamento: ' + JSON.stringify(data), async () => {
    await assert.rejects(cancelLiveOrder({ rpc: async () => ({ data, error: null }) }, input), /confirmar o cancelamento/);
  });
}
test('erro do banco não confirma sucesso mesmo com dados na resposta', async () => {
  await assert.rejects(cancelLiveOrder({ rpc: async () => ({ data: { cancelled: true, deleted: false }, error: { message: 'database failure' } }) }, input), /confirmar o cancelamento/);
});
test('interrupção de conexão não vira cancelamento confirmado', async () => {
  await assert.rejects(cancelLiveOrder({ rpc: async () => { throw Error('connection lost'); } }, input), /connection lost/);
});
test('identificadores inválidos não chegam ao banco', async () => {
  for (const orderId of [NaN, 0, -1, 1.5, Infinity]) {
    const result = await cancelLiveOrder({ rpc: () => { throw Error('must not call'); } }, { ...input, orderId });
    assert.equal(result.cancelled, false);
  }
});
