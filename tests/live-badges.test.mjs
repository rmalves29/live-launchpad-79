// Run with Node 24+: node --test tests/live-badges.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { badgesConfig, bestSellers, cardBadges, cleanColor, makeBadge, textColorFor } from '../supabase/functions/_shared/live-badges.ts';

test('servidor e painel usam o mesmo arquivo', () => {
  assert.equal(
    readFileSync(new URL('../supabase/functions/_shared/live-badges.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/lib/live-badges.ts', import.meta.url), 'utf8'),
  );
});

test('mais vendido: soma por produto pai, mínimo de 2 peças, top 3, empate pelo menor id', () => {
  const items = [
    { product_id: 11, parent_id: 10, qty: 1 }, { product_id: 12, parent_id: 10, qty: 2 }, // pai 10 = 3
    { product_id: 20, parent_id: null, qty: 5 },
    { product_id: 30, parent_id: null, qty: 3 },
    { product_id: 40, parent_id: null, qty: 3 },
    { product_id: 50, parent_id: null, qty: 1 },
  ];
  assert.deepEqual(bestSellers(items), [20, 10, 30]);
  assert.deepEqual(bestSellers([{ product_id: 1, parent_id: null, qty: 1 }]), []);
});

test('cor: só #RRGGBB; texto com contraste', () => {
  assert.equal(cleanColor('#ABCDEF'), '#abcdef');
  for (const v of ['red', '#abc', 'javascript:x', '#12345g', null]) assert.equal(cleanColor(v), null);
  assert.equal(textColorFor('#ffffff'), '#000000');
  assert.equal(textColorFor('#000000'), '#ffffff');
  assert.equal(textColorFor('#f59e0b'), '#000000');
  assert.equal(textColorFor('#7c3aed'), '#ffffff');
  assert.equal(makeBadge('  ', '#000000'), null);
  assert.equal(makeBadge('x'.repeat(40), '#000000').name.length, 24);
});

test('selos do card: "Mais vendido" na frente, sem repetir nome, no máximo 3', () => {
  const b = (n) => makeBadge(n, '#111111');
  const manual = new Map([[10, [b('Lançamento'), b('mais vendido'), b('Novo'), b('Top')]], [20, [b('Promo')]]]);
  const out = cardBadges(manual, [10, 30], badgesConfig({ enabled: true, mais_vendido: true }));
  assert.deepEqual(out['10'].map((x) => x.name), ['Mais vendido', 'Lançamento', 'Novo']);
  assert.deepEqual(out['20'].map((x) => x.name), ['Promo']);
  assert.deepEqual(out['30'].map((x) => x.name), ['Mais vendido']);
  assert.equal(cardBadges(manual, [10], badgesConfig({ enabled: true }))['30'], undefined);
  assert.deepEqual(cardBadges(manual, [10], badgesConfig({ mais_vendido: true })), {});
});
