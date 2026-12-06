// Run with Node 24+: node --test tests/live-roulette.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spinsFor, spinBase, trailMilestones } from '../src/lib/live-roulette.ts';
import { rouletteConfig } from '../supabase/functions/_shared/live-lead.ts';

const perValue = { enabled: true, mode: 'per_value', step: 100, max: 5 };
const perOrder = { enabled: true, mode: 'per_order', step: 0, max: 0 };

test('por valor: a cada R$ 100 um giro, cupom descontado (mesmo caso do teste SQL)', () => {
  assert.equal(spinBase([{ price: 125, qty: 2 }], 20), 230);
  assert.equal(spinsFor(perValue, [{ price: 125, qty: 2 }], 20), 2);
});

test('giros extras do produto contam por unidade e respeitam o teto', () => {
  assert.equal(spinsFor(perValue, [{ price: 200, qty: 2, extraSpins: 2 }]), 5); // 4 + 4 => teto 5
  assert.equal(spinsFor({ ...perValue, max: 0 }, [{ price: 200, qty: 2, extraSpins: 2 }]), 8);
});

test('por compra: 1 giro (+ extras); carrinho vazio não gira', () => {
  assert.equal(spinsFor(perOrder, [{ price: 10, qty: 1 }]), 1);
  assert.equal(spinsFor(perOrder, [{ price: 10, qty: 1, extraSpins: 3 }]), 4);
  assert.equal(spinsFor(perOrder, []), 0);
});

test('desligada ou valor inválido: zero', () => {
  assert.equal(spinsFor({ ...perValue, enabled: false }, [{ price: 999, qty: 1 }]), 0);
  assert.equal(spinsFor(null, [{ price: 999, qty: 1 }]), 0);
  assert.equal(spinsFor({ ...perValue, step: 0 }, [{ price: 999, qty: 1 }]), 0);
});

test('valor exato do marco já garante o giro', () => {
  assert.equal(spinsFor(perValue, [{ price: 33.33, qty: 3 }], 0), 0); // 99,99
  assert.equal(spinsFor(perValue, [{ price: 50, qty: 2 }], 0), 1);    // 100,00
});

test('trilha: marcos até o teto, marcando os atingidos', () => {
  const t = trailMilestones(perValue, 230);
  assert.equal(t.length, 5);
  assert.deepEqual(t.map((m) => m.reached), [true, true, false, false, false]);
  assert.deepEqual(t.map((m) => m.value), [100, 200, 300, 400, 500]);
  assert.equal(trailMilestones(perOrder, 100).length, 0);
  assert.equal(trailMilestones({ ...perValue, max: 0 }, 0).length, 5);
});

test('config do servidor: "por valor" sem valor válido fica desligada', () => {
  assert.equal(rouletteConfig({ enabled: true, mode: 'per_value', step: 'abc' }).enabled, false);
  assert.equal(rouletteConfig({ enabled: true, mode: 'per_value', step: 100, max: 3 }).enabled, true);
  assert.equal(rouletteConfig({ enabled: true }).mode, 'per_order');
  assert.equal(rouletteConfig(null).enabled, false);
});
