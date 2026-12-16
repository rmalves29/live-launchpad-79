import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filtroRecentes, emLotes, buscarTodasPaginas } from '../src/lib/etiquetas-periodo.ts';

test('recentes: pedido criado OU pago no período', () => {
  assert.equal(filtroRecentes('2026-12-06T03:00:00.000Z'), 'created_at.gte.2026-12-06T03:00:00.000Z,paid_at.gte.2026-12-06T03:00:00.000Z');
});

test('lotes sem repetidos e sem vazios', () => {
  const l = emLotes([1, 2, 2, null, 3, 4, 5], 2);
  assert.deepEqual(l, [[1, 2], [3, 4], [5]]);
  assert.deepEqual(emLotes([]), []);
});

test('todo o histórico: junta as páginas e para na última incompleta', async () => {
  const base = Array.from({ length: 2500 }, (_, i) => i);
  const chamadas = [];
  const todos = await buscarTodasPaginas(async (de, ate) => {
    chamadas.push([de, ate]);
    return { data: base.slice(de, ate + 1), error: null };
  }, 1000);
  assert.equal(todos.length, 2500);
  assert.deepEqual(chamadas, [[0, 999], [1000, 1999], [2000, 2999]]);
});

test('todo o histórico: erro da consulta não vira lista vazia', async () => {
  await assert.rejects(buscarTodasPaginas(async () => ({ data: null, error: new Error('falhou') })));
});
