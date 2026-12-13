import test from 'node:test';
import assert from 'node:assert/strict';
import { filterComments } from '../src/components/instagram-vendas/filterComments.ts';

const rows = [
  { id: '1', username: 'rosi.b.moser', comment_text: 'Quero 46902', product_code: 'C46902', comment_status: 'added', matched_qty: 1, created_at: '', is_live: true, media_id: 'm', order_id: 20690 },
  { id: '2', username: 'draregianegomes', comment_text: 'C46901', product_code: 'C46901', comment_status: 'repeat_added', matched_qty: 1, created_at: '', is_live: true, media_id: 'm', order_id: 20700 },
  { id: '3', username: 'iedacolo', comment_text: 'Qto é', product_code: null, comment_status: 'no_code', matched_qty: null, created_at: '', is_live: true, media_id: 'm', order_id: null },
];
const ids = (q) => filterComments(rows, q).map((r) => r.id);

test('busca pelo @ (com ou sem @, maiúscula)', () => {
  assert.deepEqual(ids('@Rosi'), ['1']);
  assert.deepEqual(ids('iedacolo'), ['3']);
});
test('busca pelo código com ou sem C', () => {
  assert.deepEqual(ids('C46901'), ['2']);
  assert.deepEqual(ids('46901'), ['2']);
  assert.deepEqual(ids('4690'), ['1', '2']);
});
test('busca pelo nº do pedido e pelo texto', () => {
  assert.deepEqual(ids('#20700'), ['2']);
  assert.deepEqual(ids('qto'), ['3']);
});
test('busca vazia devolve tudo', () => {
  assert.equal(filterComments(rows, '  ').length, 3);
});
