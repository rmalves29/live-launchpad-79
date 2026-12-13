// Run with Node 24+: node --test tests/checkout-busca-arroba.test.mjs
// Caso real (FL Semi Joias, 13/12/2026): pedido da live gravado com "@usuario" em
// customer_phone e cadastro feito depois com telefone — a busca por @ não achava o pedido.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHandle, handleOrderKey, mergeOrdersById } from '../supabase/functions/_shared/checkout-handle.ts';

test('Instagram: chave igual à que o instagram-webhook grava ("@usuario")', () => {
  assert.equal(handleOrderKey('instagram', 'edineia.silva.7121'), '@edineia.silva.7121');
  assert.equal(handleOrderKey('instagram', '@edineia.silva.7121'), '@edineia.silva.7121');
  assert.equal(handleOrderKey('instagram', '  @@edineia.silva.7121 '), '@edineia.silva.7121');
});

test('TikTok: chave igual à que o tiktok-live-comment grava ("@tiktok:usuario")', () => {
  assert.equal(handleOrderKey('tiktok', 'cliente.tt'), '@tiktok:cliente.tt');
  assert.equal(handleOrderKey('tiktok', '@cliente.tt'), '@tiktok:cliente.tt');
});

test('@ vazio não gera chave (não pode casar com todos os pedidos)', () => {
  assert.equal(handleOrderKey('instagram', ''), '');
  assert.equal(handleOrderKey('tiktok', '@'), '');
  assert.equal(cleanHandle(null), '');
});

test('pedido achado pelo telefone e pelo @ aparece uma vez só', () => {
  const porTelefone = [{ id: 1 }, { id: 2 }];
  const porArroba = [{ id: 2 }, { id: 20633 }];
  assert.deepEqual(mergeOrdersById(porTelefone, porArroba).map((o) => o.id), [1, 2, 20633]);
});

test('cliente cadastrada depois do pedido: só o pedido do @ existe e ele volta', () => {
  assert.deepEqual(mergeOrdersById([], [{ id: 20633 }]).map((o) => o.id), [20633]);
});
