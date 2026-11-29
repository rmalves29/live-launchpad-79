// Run with Node 24+: node --test tests/live-kits.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyKits, cleanKits, kitProgress } from '../supabase/functions/_shared/live-kits.ts';
import * as client from '../src/lib/live-kits.ts';
import { applyUpsell } from '../supabase/functions/_shared/live-upsell.ts';
import { applyQtyTiers } from '../supabase/functions/_shared/live-qty-tiers.ts';

const K3 = cleanKits([{ id: 'k3', name: 'Kit 3', pieces: 3, price: 49.9, product_ids: [10, 11, 12, 20] }])[0];
const total = (lines, r) => Math.round(lines.reduce((s, l, i) => s + r.units[i] * l.qty, 0) * 100) / 100;

test('servidor e vitrine usam o mesmo arquivo', () => {
  assert.equal(
    readFileSync(new URL('../supabase/functions/_shared/live-kits.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/lib/live-kits.ts', import.meta.url), 'utf8'),
  );
  assert.deepEqual(client.cleanKits([{ id: 'k3', name: 'Kit 3', pieces: 3, price: 49.9, product_ids: [10, 11, 12, 20] }])[0], K3);
});

test('1 kit com modelos diferentes', () => {
  const lines = [{ product_id: 10, price: 25, qty: 1 }, { product_id: 20, price: 25, qty: 2 }];
  const r = applyKits(lines, [K3]);
  assert.deepEqual(r.applied, [{ kit_id: 'k3', name: 'Kit 3', count: 1 }]);
  assert.ok(Math.abs(total(lines, r) - 49.9) <= 0.02, String(total(lines, r)));
  assert.ok(r.saving >= 25.1 - 0.0001);
});

test('modelo repetido: 7 peças = 2 kits + 1 avulsa', () => {
  const lines = [{ product_id: 10, price: 25, qty: 7 }];
  const r = applyKits(lines, [K3]);
  assert.equal(r.applied[0].count, 2);
  const t = total(lines, r);
  assert.ok(t <= 49.9 * 2 + 25 && t >= 49.9 * 2 + 25 - 0.07, String(t));
});

test('variação entra pelo produto pai; fora do kit não entra', () => {
  const lines = [{ product_id: 99, parent_id: 10, price: 25, qty: 3 }, { product_id: 50, price: 25, qty: 3 }];
  const r = applyKits(lines, [K3]);
  assert.deepEqual(r.kitted, [true, false]);
  assert.equal(r.units[1], 25);
});

test('kit que não compensa não entra; menos peças que o kit não entra', () => {
  assert.equal(applyKits([{ product_id: 10, price: 10, qty: 3 }], [K3]).applied.length, 0);
  assert.equal(applyKits([{ product_id: 10, price: 25, qty: 2 }], [K3]).applied.length, 0);
});

test('dois kits com o mesmo modelo: cada peça conta uma vez, na ordem da lista', () => {
  const K2 = cleanKits([{ id: 'k2', name: 'Kit 2', pieces: 2, price: 35, product_ids: [10] }])[0];
  const lines = [{ product_id: 10, price: 25, qty: 5 }];
  const r = applyKits(lines, [K3, K2]);
  assert.deepEqual(r.applied.map((a) => [a.kit_id, a.count]), [['k3', 1], ['k2', 1]]);
  const t = total(lines, r);
  assert.ok(t <= 84.9 && t >= 84.85, String(t));
});

test('peça bloqueada (upsell) fica de fora; faixa não pega peça do kit', () => {
  const up = applyUpsell([{ product_id: 10, price: 25, qty: 1 }, { product_id: 20, price: 25, qty: 3 }], { enabled: true, product_id: 10, discount_pct: 10 });
  assert.equal(up.index, 0);
  const lines = [{ product_id: 10, price: up.unit, qty: 1, blocked: true }, { product_id: 20, price: 25, qty: 3 }];
  const r = applyKits(lines, [K3]);
  assert.deepEqual(r.kitted, [false, true]);
  const tiers = applyQtyTiers(lines.map((l, i) => ({ price: r.units[i], qty: l.qty, eligible: !l.blocked && !r.kitted[i] })), [{ qty: 2, price: 10 }]);
  assert.equal(tiers.tier, null);
});

test('progresso e limpeza dos kits', () => {
  assert.deepEqual(kitProgress([{ product_id: 10, price: 25, qty: 4 }], K3), { have: 4, missing: 2 });
  assert.deepEqual(kitProgress([{ product_id: 10, price: 25, qty: 3 }], K3), { have: 3, missing: 0 });
  assert.deepEqual(kitProgress([], K3), { have: 0, missing: 3 });
  assert.equal(cleanKits([{ id: 'a', pieces: 1, price: 10, product_ids: [1] }, { id: 'b', pieces: 3, price: 0, product_ids: [1] }, { id: 'c', pieces: 3, price: 9, product_ids: [] }]).length, 0);
  assert.equal(cleanKits([{ id: 'd', pieces: 3, price: 9, product_ids: [1, 1, 'x'] }])[0].product_ids.length, 1);
});

test('kit "todos os produtos": qualquer peça da live entra, peça bloqueada não; convive com kit de modelos', () => {
  const ALL = cleanKits([{ id: 'all', name: 'Kit livre', pieces: 2, price: 30, all_products: true }])[0];
  assert.equal(ALL.all, true);
  assert.deepEqual(ALL.product_ids, []);
  const lines = [{ product_id: 1, price: 20, qty: 1 }, { product_id: 2, price: 20, qty: 1 }, { product_id: 3, price: 20, qty: 1, blocked: true }];
  const r = applyKits(lines, [ALL]);
  assert.deepEqual(r.kitted, [true, true, false]);
  assert.equal(r.applied[0].count, 1);
  assert.deepEqual(kitProgress(lines, ALL), { have: 2, missing: 0 });
  // kit de modelos primeiro na lista: pega as peças dele; o "todos" fecha com o que sobra
  const k3 = applyKits([{ product_id: 10, price: 25, qty: 3 }, { product_id: 5, price: 20, qty: 2 }], [K3, ALL]);
  assert.deepEqual(k3.applied.map((a) => [a.kit_id, a.count]), [['k3', 1], ['all', 1]]);
  assert.equal(cleanKits([{ id: 'x', pieces: 2, price: 10, product_ids: [] }]).length, 0);
});
