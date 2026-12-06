// Run with Node 24+: node --test tests/live-upsell.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyUpsell, upsellConfig } from '../supabase/functions/_shared/live-upsell.ts';
import * as client from '../src/lib/live-upsell.ts';
import { applyQtyTiers } from '../supabase/functions/_shared/live-qty-tiers.ts';

const cfg = upsellConfig({ enabled: true, product_id: 10, discount_pct: 20 });

test('servidor e vitrine usam o mesmo arquivo', () => {
  assert.equal(
    readFileSync(new URL('../supabase/functions/_shared/live-upsell.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/lib/live-upsell.ts', import.meta.url), 'utf8'),
  );
  assert.deepEqual(client.upsellConfig({ enabled: true, product_id: 10, discount_pct: 20 }), cfg);
});

test('desconto em 1 unidade, com outro produto no pedido', () => {
  const r = applyUpsell([{ product_id: 1, price: 50, qty: 1 }, { product_id: 10, price: 40, qty: 1 }], cfg);
  assert.deepEqual(r, { index: 1, unit: 32, saving: 8 });
});

test('sozinho no carrinho não tem desconto (nem com variação dele junto)', () => {
  assert.equal(applyUpsell([{ product_id: 10, price: 40, qty: 3 }], cfg), null);
  assert.equal(applyUpsell([{ product_id: 11, parent_id: 10, price: 40, qty: 1 }, { product_id: 12, parent_id: 10, price: 40, qty: 1 }], cfg), null);
});

test('variação conta como o produto; com qty 2 só 1 unidade tem desconto', () => {
  const r = applyUpsell([{ product_id: 1, price: 50, qty: 1 }, { product_id: 11, parent_id: 10, price: 40, qty: 2 }], cfg);
  assert.equal(r.index, 1);
  assert.equal(r.unit, 36); // (80 - 8) / 2
  assert.equal(r.saving, 8);
});

test('centavos: unitário arredondado para baixo, economia nunca menor que o desconto', () => {
  const r = applyUpsell([{ product_id: 1, price: 10, qty: 1 }, { product_id: 10, price: 33.33, qty: 3 }], cfg);
  assert.ok(r.saving >= 6.67 && r.saving < 6.7, String(r.saving));
});

test('config: desconto entre 1% e 90%, produto obrigatório', () => {
  assert.equal(upsellConfig({ enabled: true, product_id: 10, discount_pct: 0.5 }).enabled, false);
  assert.equal(upsellConfig({ enabled: true, product_id: 10, discount_pct: 95 }).enabled, false);
  assert.equal(upsellConfig({ enabled: true, discount_pct: 10 }).enabled, false);
  assert.equal(upsellConfig(null).enabled, false);
  assert.equal(applyUpsell([{ product_id: 1, price: 10, qty: 1 }, { product_id: 10, price: 10, qty: 1 }], { ...cfg, enabled: false }), null);
});

test('linha do upsell fica fora da faixa de quantidade', () => {
  const lines = [{ product_id: 1, price: 40, qty: 2 }, { product_id: 10, price: 40, qty: 1 }];
  const up = applyUpsell(lines, cfg);
  const tiers = applyQtyTiers(lines.map((l, i) => ({ price: i === up.index ? up.unit : l.price, qty: l.qty, eligible: i !== up.index })), [{ qty: 3, price: 90 }]);
  assert.equal(tiers.tier, null); // só 2 peças elegíveis
});
