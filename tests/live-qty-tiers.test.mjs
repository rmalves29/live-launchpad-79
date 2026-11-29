// Run with Node 24+: node --test tests/live-qty-tiers.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as server from '../supabase/functions/_shared/live-qty-tiers.ts';
import * as client from '../src/lib/live-qty-tiers.ts';

const T = [{ qty: 3, price: 99.9 }, { qty: 5, price: 149.9 }];
const L = (price, qty, eligible = true) => ({ price, qty, eligible });
const total = (lines, r) => Math.round(lines.reduce((s, l, i) => s + r.units[i] * l.qty, 0) * 100) / 100;

test('servidor e vitrine usam o mesmo arquivo', () => {
  assert.equal(
    readFileSync(new URL('../supabase/functions/_shared/live-qty-tiers.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/lib/live-qty-tiers.ts', import.meta.url), 'utf8'),
  );
});

for (const [name, m] of [['servidor', server], ['vitrine', client]]) {
  test(`${name}: quantidade exata da faixa`, () => {
    const lines = [L(39.9, 3)];
    const r = m.applyQtyTiers(lines, T);
    assert.deepEqual(r.tier, { qty: 3, price: 99.9 });
    assert.equal(r.units[0], 33.3);
    assert.equal(total(lines, r), 99.9);
    assert.equal(r.saving, 19.8);
  });

  test(`${name}: maior faixa que cabe + resto a preço normal (7 peças = 5 + 2)`, () => {
    const lines = [L(39.9, 7)];
    const r = m.applyQtyTiers(lines, T);
    assert.equal(r.tier.qty, 5);
    // 149,90 + 2 x 39,90 = 229,70 (centavos arredondados para baixo na linha única)
    assert.ok(total(lines, r) <= 229.7 && total(lines, r) >= 229.64, String(total(lines, r)));
  });

  test(`${name}: abaixo da menor faixa não muda nada`, () => {
    const r = m.applyQtyTiers([L(39.9, 2)], T);
    assert.equal(r.tier, null);
    assert.equal(r.units[0], 39.9);
    assert.equal(r.saving, 0);
  });

  test(`${name}: faixa mais cara que o preço normal não entra (cai para a menor que compensa)`, () => {
    const r1 = m.applyQtyTiers([L(10, 3)], T);
    assert.equal(r1.tier, null);
    const r2 = m.applyQtyTiers([L(25, 5)], [{ qty: 3, price: 60 }, { qty: 5, price: 130 }]);
    assert.deepEqual(r2.tier, { qty: 3, price: 60 });
  });

  test(`${name}: faixa cobre as peças mais caras; produto fora da seleção fica de fora`, () => {
    const lines = [L(20, 1), L(50, 2), L(45, 1), L(80, 4, false)];
    const r = m.applyQtyTiers(lines, T);
    assert.equal(r.eligibleQty, 4);
    assert.equal(r.tier.qty, 3);
    assert.deepEqual(r.tiered, [false, true, true, false]);
    assert.equal(r.units[0], 20);
    assert.equal(r.units[3], 80);
    // 50+50+45 = 145 vira 99,90; total com a peça de 20 e as 4 fora da faixa
    assert.ok(Math.abs(total(lines, r) - (99.9 + 20 + 320)) <= 0.02, String(total(lines, r)));
  });

  test(`${name}: centavos nunca passam do valor da faixa`, () => {
    for (const price of [33.33, 19.99, 41.17, 12.5]) {
      const lines = [L(price, 2), L(price + 7.01, 1)];
      const r = m.applyQtyTiers(lines, [{ qty: 3, price: 50 }]);
      if (!r.tier) continue;
      const t = total(lines, r);
      assert.ok(t <= 50 && t >= 49.97, `${price}: ${t}`);
    }
  });

  test(`${name}: próxima faixa e elegibilidade de variação`, () => {
    assert.deepEqual(m.nextQtyTier(T, 2), { tier: T[0], missing: 1 });
    assert.deepEqual(m.nextQtyTier(T, 4), { tier: T[1], missing: 1 });
    assert.equal(m.nextQtyTier(T, 5), null);
    const cfg = m.qtyPricingConfig({ enabled: true, scope: 'selected', tiers: T });
    assert.equal(m.qtyEligible(cfg, new Set([10]), 11, 10), true);
    assert.equal(m.qtyEligible(cfg, new Set([10]), 12, 99), false);
    assert.equal(m.qtyEligible({ ...cfg, scope: 'all' }, null, 12, null), true);
    assert.equal(m.qtyEligible({ ...cfg, enabled: false }, null, 12, null), false);
  });

  test(`${name}: config inválida fica desligada`, () => {
    assert.equal(m.qtyPricingConfig(null).enabled, false);
    assert.equal(m.qtyPricingConfig({ enabled: true, tiers: [] }).enabled, false);
    assert.equal(m.qtyPricingConfig({ enabled: true, tiers: [{ qty: 1, price: 10 }, { qty: 'x', price: 5 }] }).enabled, false);
    const c = m.qtyPricingConfig({ enabled: true, tiers: [{ qty: 5, price: 150 }, { qty: 3, price: 100 }, { qty: 3, price: 90 }] });
    assert.deepEqual(c.tiers, [{ qty: 3, price: 90 }, { qty: 5, price: 150 }]);
    assert.equal(m.qtyPricingConfig({ free_ship: { enabled: true, min_items: 3 } }).free_ship.enabled, false);
    assert.equal(m.qtyPricingConfig({ free_ship: { enabled: true, min_items: 3, provider: 'melhor_envio', service_id: '1', service_name: 'PAC' } }).free_ship.enabled, true);
  });
}
