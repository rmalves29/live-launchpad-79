// Estoque Olist: conferência rápida a cada minuto (olist-stock-fast)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { olistSweepStep } from '../supabase/functions/_shared/olist-stock.ts';

test('avança o que foi lido enquanto a página vem cheia', () => {
  assert.deepEqual(olistSweepStep(0, 100), { next: 100, wrapped: false });
  assert.deepEqual(olistSweepStep(5900, 100), { next: 6000, wrapped: false });
});

test('página incompleta é o fim da lista: volta ao início', () => {
  assert.deepEqual(olistSweepStep(6000, 37), { next: 0, wrapped: true });
  assert.deepEqual(olistSweepStep(6100, 0), { next: 0, wrapped: true });
});

test('ponto inválido começa do zero', () => {
  assert.deepEqual(olistSweepStep(undefined, 100), { next: 100, wrapped: false });
  assert.deepEqual(olistSweepStep(-5, 100), { next: 100, wrapped: false });
});

test('função: só agendador, só Olist ativa, trava por loja e limite de páginas', () => {
  const src = fs.readFileSync(new URL('../supabase/functions/olist-stock-fast/index.ts', import.meta.url), 'utf8');
  assert.match(src, /if \(!system\) return json\(\{ error: "Nao autorizado" \}, 403\);/);
  assert.match(src, /\.eq\("is_active", true\)\.eq\("status", "ativa"\)/);
  assert.match(src, /fast_lock_at\.is\.null,fast_lock_at\.lt\./);
  assert.match(src, /const PAGES = 30;/);
  assert.match(src, /last_full_cycle_at && !st\.safety_ack/);
  assert.doesNotMatch(src, /from "\.\.\/(?!_shared\/)/, 'só importa de _shared');
});

test('agendador a cada minuto chamando a função', () => {
  const mig = fs.readFileSync(new URL('../supabase/migrations/20261230190000_olist_stock_fast.sql', import.meta.url), 'utf8');
  assert.match(mig, /cron\.schedule\('olist-stock-fast', '\* \* \* \* \*'/);
  assert.match(mig, /functions\/v1\/olist-stock-fast/);
  assert.match(mig, /add column if not exists fast_cursor/);
});
