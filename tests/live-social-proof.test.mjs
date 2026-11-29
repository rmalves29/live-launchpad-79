// Run with Node 24+: node --test tests/live-social-proof.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProofs, firstName, socialProofConfig } from '../supabase/functions/_shared/live-social-proof.ts';

test('só o primeiro nome, com maiúscula', () => {
  assert.equal(firstName('  MARIA da silva '), 'Maria');
  assert.equal(firstName('joão pedro'), 'João');
  assert.equal(firstName('Ana-Clara Souza'), 'Ana-Clara');
});

test('nome vazio, telefone ou @ não aparece', () => {
  for (const v of [null, '', '   ', '31999990000', '@maria', 'X', 'cliente123']) assert.equal(firstName(v), null, String(v));
});

test('monta os avisos: pula inválidos, corta item longo, conta minutos', () => {
  const now = Date.parse('2026-11-28T12:00:00Z');
  const r = buildProofs([
    { customer_name: 'Ana Lima', item: 'Brinco Gota', paid_at: '2026-11-28T11:50:00Z' },
    { customer_name: '31999990000', item: 'Colar', paid_at: '2026-11-28T11:00:00Z' },
    { customer_name: 'Bia', item: '', paid_at: '2026-11-28T11:00:00Z' },
    { customer_name: 'carla', item: 'x'.repeat(80), paid_at: 'invalida' },
  ], now);
  assert.equal(r.length, 2);
  assert.deepEqual(r[0], { name: 'Ana', item: 'Brinco Gota', ago_min: 10 });
  assert.equal(r[1].name, 'Carla');
  assert.ok(r[1].item.length <= 58 && r[1].item.endsWith('…'));
  assert.equal(r[1].ago_min, 0);
});

test('no máximo 20 avisos', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ customer_name: 'Ana', item: `Item ${i}`, paid_at: '2026-11-28T11:00:00Z' }));
  assert.equal(buildProofs(many).length, 20);
});

test('config: desligada por padrão, intervalo entre 8 s e 10 min', () => {
  assert.deepEqual(socialProofConfig(null), { enabled: false, interval_sec: 20 });
  assert.equal(socialProofConfig({ enabled: true, interval_sec: 2 }).interval_sec, 8);
  assert.equal(socialProofConfig({ enabled: true, interval_sec: 99999 }).interval_sec, 600);
  assert.equal(socialProofConfig({ enabled: 'sim' }).enabled, false);
});
