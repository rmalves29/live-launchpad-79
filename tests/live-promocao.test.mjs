// Fase 3 (06/12/2026): promoção "leve X pague Y" também na Loja da Live.
// Roda a live-shop de verdade com banco falso e confere o pedido gravado e o que a cobrança vai usar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadEdgeFunction, silenceLogs } from './support/edge.mjs';
import { descontoPromocao } from '../supabase/functions/_shared/regras-pedido.ts';

const LOJA = '11111111-1111-4111-8111-111111111111';
const FONE = '31999990000';
let restore;
before(() => { restore = silenceLogs(); });
after(() => restore());

function banco({ promocoes = [], cupons = [], features = {} } = {}) {
  return {
    tenants: [{ id: LOJA, name: 'Loja', slug: 'loja', is_active: true, live_shop_enabled: true, enable_loja_live: true, live_open_order: false, live_reserve_mode: 'checkout', enable_afiliados: false }],
    customers: [{ id: 1, tenant_id: LOJA, phone: FONE, name: 'Maria', cep: '30110000', street: 'Rua A', number: '1', neighborhood: 'Centro', city: 'BH', state: 'MG', is_blocked: false }],
    products: [
      // categoria "brincos" (cat-b): avulso + produto pai com variação sem categoria (herda do pai)
      { id: 10, tenant_id: LOJA, code: 'C10', name: 'Brinco A', price: 30, promotional_price: null, stock: 50, is_active: true, sale_type: 'LIVE', category_id: 'cat-b', parent_product_id: null },
      { id: 20, tenant_id: LOJA, code: 'C20', name: 'Brinco B (pai)', price: 40, promotional_price: null, stock: 0, is_active: true, sale_type: 'LIVE', category_id: 'cat-b', parent_product_id: null },
      { id: 21, tenant_id: LOJA, code: 'C21', name: 'Brinco B azul', price: 40, promotional_price: null, stock: 50, is_active: true, sale_type: 'LIVE', category_id: null, parent_product_id: 20 },
      // outra categoria
      { id: 30, tenant_id: LOJA, code: 'C30', name: 'Colar', price: 100, promotional_price: null, stock: 50, is_active: true, sale_type: 'LIVE', category_id: 'cat-c', parent_product_id: null },
    ],
    product_promotions: promocoes.map((p, i) => ({ id: `p${i}`, tenant_id: LOJA, is_active: true, apply_live: true, starts_at: null, ends_at: null, tiers: null, ...p })),
    coupons: cupons.map((c) => ({ tenant_id: LOJA, is_active: true, channel: 'live', used_count: 0, usage_limit: null, starts_at: null, expires_at: null, min_purchase_amount: null, min_items_quantity: null, auto_apply: false, apply_to_promotional: true, affiliate_id: null, ...c })),
    live_shop_settings: [{ tenant_id: LOJA, features }],
    gifts: [], orders: [], carts: [], cart_items: [], live_flash_offers: [], live_visitors: [], live_cart_reservations: [],
  };
}

const rpc = {
  reserve_product_stock: () => ({ data: 10, error: null }),
  release_product_stock: () => ({ data: null, error: null }),
  purchase_limit_check: () => ({ data: { allowed: true }, error: null }),
  rate_limit_hit: () => ({ data: true, error: null }),
};

async function pedido(tabelas, itens, extra = {}) {
  const fn = await loadEdgeFunction('live-shop', { tables: tabelas, rpc });
  const r = await fn.call({ action: 'create_order', tenant_slug: 'loja', phone: FONE, items: itens, ...extra });
  const gravado = fn.sb.log.writes.filter((w) => w.table === 'orders' && w.action === 'insert').at(-1)?.values;
  return { r: r.body, gravado: Array.isArray(gravado) ? gravado[0] : gravado };
}

const leve3pague2 = { name: 'Leve 3 pague 2 brincos', category_id: 'cat-b', promotion_type: 'buy_x_get_y', buy_qty: 2, get_qty: 1, discount_percent: 100 };

test('leve 3 pague 2 na live: a peça mais barata sai de graça e o pedido grava o desconto', async () => {
  const { r, gravado } = await pedido(banco({ promocoes: [leve3pague2] }), [{ product_id: 10, qty: 2 }, { product_id: 21, qty: 1 }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.subtotal, 100);
  assert.equal(r.promo_discount, 30, 'a variação sem categoria herdou a do pai e entrou na conta');
  assert.equal(r.total, 70);
  assert.equal(Number(gravado.total_amount), 70);
  assert.equal(Number(gravado.coupon_discount), 30, 'a cobrança lê este valor');
  assert.equal(gravado.coupon_code, 'BOGO');
});

test('promoção que a loja NÃO ligou para a live não muda nada', async () => {
  const t = banco({ promocoes: [leve3pague2] });
  t.product_promotions[0].apply_live = false;
  const { r, gravado } = await pedido(t, [{ product_id: 10, qty: 3 }]);
  assert.equal(r.promo_discount, 0);
  assert.equal(r.total, 90);
  assert.equal(gravado.coupon_discount, null);
});

test('promoção fora do período ou de outra categoria não dá desconto', async () => {
  const futura = banco({ promocoes: [{ ...leve3pague2, starts_at: '2099-01-01T00:00:00Z' }] });
  assert.equal((await pedido(futura, [{ product_id: 10, qty: 3 }])).r.promo_discount, 0);
  const outra = banco({ promocoes: [leve3pague2] });
  assert.equal((await pedido(outra, [{ product_id: 30, qty: 3 }])).r.promo_discount, 0);
});

test('cupom + promoção: soma os dois e grava "CUPOM+BOGO"', async () => {
  const { r, gravado } = await pedido(banco({ promocoes: [leve3pague2], cupons: [{ code: 'LIVE10', discount_type: 'fixed', discount_value: 10 }] }),
    [{ product_id: 10, qty: 3 }], { coupon_code: 'LIVE10' });
  assert.equal(r.coupon_discount, 10);
  assert.equal(r.promo_discount, 30);
  assert.equal(r.total, 50);
  assert.equal(Number(gravado.coupon_discount), 40);
  assert.equal(gravado.coupon_code, 'LIVE10+BOGO');
});

test('não soma com o preço por quantidade: peças da faixa ficam fora da promoção', async () => {
  const features = { qtd: { enabled: true, scope: 'all', unit: 'total', tiers: [{ qty: 3, price: 75 }] } };
  const { r } = await pedido(banco({ promocoes: [leve3pague2], features }), [{ product_id: 10, qty: 3 }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.subtotal, 75, 'faixa aplicada');
  assert.equal(r.promo_discount, 0, 'sem desconto em dobro');
});

test('a vitrine faz a mesma conta (mesma função compartilhada)', () => {
  const itens = [{ preco: 30, qtd: 2, categoria: 'cat-b' }, { preco: 40, qtd: 1, categoria: 'cat-b' }];
  assert.equal(descontoPromocao(itens, [leve3pague2]).total, 30);
});
