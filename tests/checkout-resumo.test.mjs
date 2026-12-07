// Fase 2 (06/12/2026): a tela do checkout pergunta o total ao servidor (checkout-resumo).
// Garantia principal: o total do resumo é SEMPRE igual ao que a create-payment grava e manda ao gateway.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadEdgeFunction, silenceLogs } from './support/edge.mjs';
import { computeOrderTotals } from '../supabase/functions/_shared/order-totals.ts';

const LOJA = '11111111-1111-4111-8111-111111111111';
const OUTRA = '22222222-2222-4222-8222-222222222222';
const FONE = '5531999990000';
let restore;
before(() => { restore = silenceLogs(); });
after(() => restore());

const gateways = async (call) => {
  if (call.url.includes('mercadopago.com/checkout/preferences')) return { status: 201, body: { id: 'pref-1', init_point: 'https://mp.test/p' } };
  if (call.url.includes('mercadopago.com/v1/payment_methods')) return { status: 200, body: [{ id: 'pix', payment_type_id: 'bank_transfer', status: 'active' }] };
  return { status: 200, body: {} };
};

// pedidos: [{ id, itens: [[preço, qtd, categoria]], criado }]
function banco({ pedidos, cupons = [], promocoes = [], pixPercent = 0 }) {
  const orders = [], cart_items = [], products = [];
  let item = 1;
  for (const p of pedidos) {
    orders.push({
      id: p.id, tenant_id: p.loja ?? LOJA, cart_id: p.id * 10, total_amount: 0, observation: '', customer_phone: p.fone ?? FONE,
      created_at: p.criado ?? '2026-12-01T12:00:00Z', source: 'whatsapp', coupon_code: null, coupon_discount: null,
      is_paid: p.pago ?? false, is_cancelled: false,
    });
    for (const [preco, qtd, cat] of p.itens) {
      const pid = 1000 + item;
      products.push({ id: pid, category_id: cat ?? 'cat-a' });
      cart_items.push({ id: item, cart_id: p.id * 10, product_id: pid, qty: qtd, unit_price: preco, product_name: `Peça ${item}`, product_code: `C${item}` });
      item++;
    }
  }
  return {
    orders, cart_items, products,
    coupons: cupons.map((c) => ({ tenant_id: LOJA, is_active: true, channel: 'bazar', used_count: 0, usage_limit: null, starts_at: null, expires_at: null, min_purchase_amount: null, min_items_quantity: null, progressive_tiers: null, ...c })),
    product_promotions: promocoes.map((p, i) => ({ id: i + 1, tenant_id: LOJA, is_active: true, starts_at: null, ends_at: null, ...p })),
    customers: [], tenants: [{ id: LOJA }],
    integration_mp: [{ tenant_id: LOJA, is_active: true, access_token: 'TOKEN', environment: 'production', enable_pix: true, enable_credit_card: true, pix_discount_percent: pixPercent }],
    integration_pagarme: [], integration_infinitepay: [],
  };
}

async function resumo(tabelas, { ids, cupom = null, metodo = 'pix', frete = 0, fone = FONE, loja = LOJA }) {
  const fn = await loadEdgeFunction('checkout-resumo', { tables: tabelas });
  return fn.call({ tenant_id: loja, order_ids: ids, phone: fone, coupon_code: cupom, payment_method: metodo, shipping_cost: frete });
}

async function cobranca(tabelas, { ids, cupom = null, metodo = 'pix', frete = 0 }) {
  const fn = await loadEdgeFunction('create-payment', { tables: tabelas, fetchHandler: gateways });
  const itens = tabelas.cart_items.filter((c) => ids.map((i) => i * 10).includes(c.cart_id));
  await fn.call({
    tenant_id: LOJA, order_id: ids[0], order_ids: ids,
    cartItems: itens.map((c) => ({ product_name: c.product_name, product_code: c.product_code, qty: c.qty, unit_price: c.unit_price })),
    customerData: { name: 'Maria Teste', phone: FONE, cpf: '52998224725', email: 'maria@teste.com' },
    addressData: { cep: '30110000', street: 'Rua A', number: '10', neighborhood: 'Centro', city: 'BH', state: 'MG' },
    shippingCost: frete, total: '0', payment_method: metodo, coupon_code: cupom, coupon_discount: 0,
  });
  const gravados = new Map();
  for (const w of fn.sb.log.writes) if (w.table === 'orders' && w.action === 'update' && w.values.total_amount != null) gravados.set(w.filters?.id ?? gravados.size, w.values.total_amount);
  const total = Math.round([...gravados.values()].reduce((s, v) => s + v, 0) * 100) / 100;
  const pref = fn.calls.find((c) => c.url.includes('/checkout/preferences'));
  const gateway = Math.round(pref.body.items.reduce((s, i) => s + i.unit_price * i.quantity, 0) * 100) / 100;
  return { total, gateway };
}

test('o caso F: vários pedidos + cupom que cobre um pedido inteiro + Pix — a tela agora mostra o que é cobrado', async () => {
  // pedido 501 é anterior ao cupom (não entra); o cupom de R$ 20 cobre o pedido 502 inteiro e o Pix também incide nele
  const cenario = {
    pedidos: [{ id: 501, itens: [[50, 2], [30, 1]], criado: '2026-11-20T12:00:00Z' }, { id: 502, itens: [[20, 1]], criado: '2026-12-02T12:00:00Z' }],
    cupons: [{ code: 'VIP20', discount_type: 'fixed', discount_value: 20, starts_at: '2026-12-01T00:00:00Z' }],
    pixPercent: 10,
  };
  const r = await resumo(banco(cenario), { ids: [501, 502], cupom: 'VIP20', frete: 15 });
  const c = await cobranca(banco(cenario), { ids: [501, 502], cupom: 'VIP20', frete: 15 });
  assert.equal(r.status, 200);
  assert.equal(r.body.total, c.total, 'resumo = total gravado');
  assert.equal(r.body.total, c.gateway, 'resumo = valor enviado ao Mercado Pago');
  assert.equal(r.body.total, 132, '130 - 13 de Pix + 0 (502 zerado) + 15 de frete');
  // a conta antiga da tela (tudo num bloco só) mostrava R$ 2 a menos do que era cobrado
  const telaAntiga = computeOrderTotals({ orderSubtotals: [130, 20], method: 'pix', pixPercent: 10, couponDiscount: 20, shipping: 15 }).total;
  assert.equal(telaAntiga, 130);
});

test('em 300 cenários sorteados, o resumo é igual ao que a cobrança grava e manda ao gateway', async () => {
  let semente = 7;
  const rnd = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
  const precos = [9.9, 19.9, 29.9, 35, 49.9, 59.9, 79.9, 99.9, 129.9];
  for (let n = 0; n < 300; n++) {
    const qtdPedidos = 1 + Math.floor(rnd() * 3);
    const pedidos = [];
    for (let i = 0; i < qtdPedidos; i++) {
      const itens = [];
      for (let k = 0, m = 1 + Math.floor(rnd() * 3); k < m; k++) itens.push([precos[Math.floor(rnd() * precos.length)], 1 + Math.floor(rnd() * 3), rnd() < 0.5 ? 'cat-a' : 'cat-b']);
      pedidos.push({ id: 600 + i, itens, criado: `2026-12-0${1 + i}T12:00:00Z` });
    }
    const tipo = ['', 'percentage', 'fixed'][Math.floor(rnd() * 3)];
    const cupons = tipo ? [{ code: 'TESTE', discount_type: tipo, discount_value: tipo === 'percentage' ? [5, 10, 50, 100][Math.floor(rnd() * 4)] : [10, 50, 200][Math.floor(rnd() * 3)] }] : [];
    const promocoes = rnd() < 0.3 ? [{ name: 'Leve 3 pague 2', category_id: 'cat-a', promotion_type: 'bogo', buy_qty: 2, get_qty: 1 }] : [];
    const cenario = { pedidos, cupons, promocoes, pixPercent: [0, 5, 10][Math.floor(rnd() * 3)] };
    const opcoes = { ids: pedidos.map((p) => p.id), cupom: tipo ? 'TESTE' : null, metodo: rnd() < 0.6 ? 'pix' : 'card', frete: [0, 12.5, 25][Math.floor(rnd() * 3)] };
    const r = await resumo(banco(cenario), opcoes);
    const c = await cobranca(banco(cenario), opcoes);
    assert.equal(r.body.total, c.total, `cenário ${n}: total gravado`);
    assert.equal(r.body.total, c.gateway, `cenário ${n}: gateway`);
  }
});

test('ninguém lê o valor de pedido de outra pessoa ou de outra loja', async () => {
  const cenario = { pedidos: [{ id: 701, itens: [[50, 1]] }, { id: 702, itens: [[50, 1]], loja: OUTRA }, { id: 703, itens: [[50, 1]], pago: true }] };
  assert.equal((await resumo(banco(cenario), { ids: [701], fone: '5531988887777' })).status, 404, 'telefone diferente');
  assert.equal((await resumo(banco(cenario), { ids: [702] })).status, 404, 'pedido de outra loja');
  assert.equal((await resumo(banco(cenario), { ids: [703] })).status, 404, 'pedido já pago');
  assert.equal((await resumo(banco(cenario), { ids: [701, 999] })).status, 404, 'pedido que não existe junto');
  assert.equal((await resumo(banco(cenario), { ids: [], })).status, 400, 'sem pedido');
  const ok = await resumo(banco(cenario), { ids: [701], fone: '(31) 99999-0000' });
  assert.equal(ok.status, 200, 'mesmo telefone em outro formato');
  assert.equal(ok.body.total, 50);
});

test('o resumo não grava nada no banco', async () => {
  const fn = await loadEdgeFunction('checkout-resumo', { tables: banco({ pedidos: [{ id: 801, itens: [[50, 2]] }], pixPercent: 10 }) });
  const r = await fn.call({ tenant_id: LOJA, order_ids: [801], phone: FONE, payment_method: 'pix', shipping_cost: 10 });
  assert.equal(r.body.total, 100);
  assert.equal(fn.sb.log.writes.filter((w) => w.table !== 'rate_limit').length, 0);
});
