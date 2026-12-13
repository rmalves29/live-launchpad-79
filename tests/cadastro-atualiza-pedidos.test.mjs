// A regra roda no banco (trigger em customers). Aqui garantimos que a migration mantém as travas de segurança:
// só pedido em aberto, nunca pago/cancelado, só quando o telefone é de verdade, e nunca derruba o cadastro.
// Teste de comportamento rodado no banco em transação desfeita em 13/12/2026:
//   aberto=31999990000/Maria Teste/Cascavel/PR | pago=@teste.claude_x9 | outra=@outra.pessoa | carrinho=31999990000
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/20261213193000_cadastro_atualiza_pedidos_do_arroba.sql', import.meta.url), 'utf8');
const fn = sql.slice(sql.indexOf('create or replace function'), sql.indexOf('drop trigger'));

test('trigger em customers, depois de inserir ou atualizar', () => {
  assert.match(sql, /after insert or update on public\.customers/);
});

test('telefone que é @ ou curto não vincula nada', () => {
  assert.match(fn, /left\(v_phone, 1\) = '@'/);
  assert.match(fn, /< 10 then\s+return new;/);
});

test('pedido pago ou cancelado nunca é alterado', () => {
  assert.match(fn, /coalesce\(o\.is_paid, false\) = false/);
  assert.match(fn, /coalesce\(o\.is_cancelled, false\) = false/);
});

test('só pedidos cujo telefone é o @ da própria cliente', () => {
  assert.match(fn, /left\(o\.customer_phone, 1\) = '@'/);
  assert.match(fn, /lower\(substr\(o\.customer_phone, 2\)\) = any\(v_handles\)/);
});

test('erro na regra nunca impede o cadastro', () => {
  assert.match(fn, /exception when others then[\s\S]*return new;/);
});

test('nome real só substitui nome que era o @', () => {
  assert.match(fn, /o\.customer_name is null or left\(o\.customer_name, 1\) = '@'/);
});
