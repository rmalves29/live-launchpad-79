// Run with Node 24+: node --test tests/payment-return.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paymentReturnUrl } from '../supabase/functions/_shared/payment-return.ts';

test('volta do pagamento: mesmo formato para todo gateway', () => {
  assert.equal(paymentReturnUrl('https://app.cartzy.com.br/', { status: 'success', tenantSlug: 'mania', live: true, orderId: 19272 }),
    'https://app.cartzy.com.br/pagamento/retorno?status=success&tenant=mania&live=1&order=19272');
  assert.equal(paymentReturnUrl('https://app.cartzy.com.br', { status: 'failure', tenantSlug: null }),
    'https://app.cartzy.com.br/pagamento/retorno?status=failure');
  const u = new URL(paymentReturnUrl('https://x.com', { status: 'success', tenantSlug: 'a b&c', extra: { provider: 'infinitepay', order_nsu: 'ozp-1' } }));
  assert.equal(u.searchParams.get('tenant'), 'a b&c');
  assert.equal(u.searchParams.get('provider'), 'infinitepay');
  assert.equal(u.searchParams.get('live'), null);
  assert.equal(new URL(paymentReturnUrl('https://x.com', { status: 'pending', orderId: '12a<3' })).searchParams.get('order'), '123');
});
