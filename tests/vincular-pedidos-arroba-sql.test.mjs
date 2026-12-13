// Prioridade é o telefone: pedido que entrou só com o @ passa para o telefone assim que a
// cliente ganha cadastro com esse @ — por qualquer caminho (Live, Clientes, link público).
// Caso real: FL Semi Joias, @edineia.silva.7121 (cadastrada pela loja depois do pedido).
// Roda as migrações de verdade num Postgres em memória.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { novoBanco, aplicarMigracao, linhas } from './support/pg.mjs';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const LOJA = '11111111-1111-4111-8111-111111111111';
const OUTRA = '22222222-2222-4222-8222-222222222222';
let db;

// link_tiktok_orders vem da migração do TikTok (só a função; o resto da migração não é preciso aqui).
function funcaoTikTok() {
  const sql = readFileSync(path.join(ROOT, 'supabase/migrations/20261112020000_tiktok_live_automation.sql'), 'utf8');
  const m = sql.match(/create or replace function public\.link_tiktok_orders[\s\S]*?\n\$\$;/);
  assert.ok(m, 'link_tiktok_orders não encontrada na migração');
  return m[0];
}

const pedidos = () => linhas(db, `select id, customer_phone from public.orders order by id`);
const carrinhos = () => linhas(db, `select id, customer_phone from public.carts order by id`);

beforeEach(async () => {
  db = await novoBanco(`
    create table public.integration_instagram (tenant_id uuid);
    create table public.customers (id serial primary key, tenant_id uuid, phone text, name text,
      instagram text, tiktok text, updated_at timestamptz);
    create table public.carts (id bigint primary key, tenant_id uuid, customer_phone text, status text default 'OPEN');
    create table public.orders (id bigint primary key, tenant_id uuid, cart_id bigint, customer_phone text,
      customer_name text, is_paid boolean default false, is_cancelled boolean default false);
    create table public.tiktok_live_comments (tenant_id uuid, tiktok_username text, status text);
    insert into public.carts values
      (10, '${LOJA}', '@edineia.silva.7121', 'OPEN'),
      (11, '${LOJA}', '@tiktok:cliente.tt', 'OPEN'),
      (12, '${OUTRA}', '@edineia.silva.7121', 'OPEN');
    insert into public.orders (id, tenant_id, cart_id, customer_phone, customer_name, is_paid, is_cancelled) values
      (1, '${LOJA}', 10, '@edineia.silva.7121', '@edineia.silva.7121', false, false),
      (2, '${LOJA}', null, '@Edineia.Silva.7121', 'x', true, false),   -- pago: não mexe
      (3, '${LOJA}', null, '@edineia.silva.7121', 'x', false, true),   -- cancelado: não mexe
      (4, '${LOJA}', 11, '@tiktok:cliente.tt', 'x', false, false),
      (5, '${OUTRA}', 12, '@edineia.silva.7121', 'x', false, false);   -- outra loja: não mexe
  `);
  await aplicarMigracao(db, '20261003150000_instagram_token_refresh_and_cadastro_link.sql');
  await db.exec(funcaoTikTok());
  await aplicarMigracao(db, '20261213190000_vincular_pedidos_arroba_no_cadastro.sql');
});

test('cadastro feito pela loja (insert direto) passa o pedido do @ do Instagram para o telefone', async () => {
  await db.exec(`insert into public.customers (tenant_id, phone, name, instagram) values ('${LOJA}', '42999879555', 'Edineia', 'edineia.silva.7121')`);
  const p = await pedidos();
  assert.equal(p.find((o) => o.id === 1).customer_phone, '42999879555');
  assert.equal(p.find((o) => o.id === 2).customer_phone, '@Edineia.Silva.7121', 'pedido pago fica como está');
  assert.equal(p.find((o) => o.id === 3).customer_phone, '@edineia.silva.7121', 'pedido cancelado fica como está');
  assert.equal(p.find((o) => o.id === 5).customer_phone, '@edineia.silva.7121', 'outra loja não é tocada');
  const c = await carrinhos();
  assert.equal(c.find((x) => x.id === 10).customer_phone, '42999879555');
  assert.equal(c.find((x) => x.id === 12).customer_phone, '@edineia.silva.7121');
});

test('cliente que já existia só com telefone e ganha o @ depois também é ligada', async () => {
  await db.exec(`insert into public.customers (tenant_id, phone, name) values ('${LOJA}', '42999879555', 'Edineia')`);
  assert.equal((await pedidos()).find((o) => o.id === 1).customer_phone, '@edineia.silva.7121');
  await db.exec(`update public.customers set instagram = 'edineia.silva.7121' where tenant_id = '${LOJA}'`);
  assert.equal((await pedidos()).find((o) => o.id === 1).customer_phone, '42999879555');
});

test('TikTok: o cadastro liga os pedidos "@tiktok:usuario"', async () => {
  await db.exec(`insert into public.customers (tenant_id, phone, name, tiktok) values ('${LOJA}', '31988887777', 'TT', 'cliente.tt')`);
  assert.equal((await pedidos()).find((o) => o.id === 4).customer_phone, '31988887777');
  assert.equal((await carrinhos()).find((x) => x.id === 11).customer_phone, '31988887777');
});

test('cadastro sem telefone válido não mexe em nada', async () => {
  await db.exec(`insert into public.customers (tenant_id, phone, name, instagram) values ('${LOJA}', '@edineia.silva.7121', 'x', 'edineia.silva.7121')`);
  await db.exec(`insert into public.customers (tenant_id, phone, name, instagram) values ('${LOJA}', '123', 'y', 'edineia.silva.7121')`);
  assert.equal((await pedidos()).find((o) => o.id === 1).customer_phone, '@edineia.silva.7121');
});

test('migração roda de novo sem erro e o acerto inicial liga pedidos de quem já tinha cadastro', async () => {
  await db.exec(`alter table public.customers disable trigger trg_customers_link_handle_orders`);
  await db.exec(`insert into public.customers (tenant_id, phone, name, instagram) values ('${LOJA}', '42999879555', 'Edineia', 'edineia.silva.7121')`);
  assert.equal((await pedidos()).find((o) => o.id === 1).customer_phone, '@edineia.silva.7121');
  await aplicarMigracao(db, '20261213190000_vincular_pedidos_arroba_no_cadastro.sql');
  assert.equal((await pedidos()).find((o) => o.id === 1).customer_phone, '42999879555');
});
