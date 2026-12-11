// Sorteio de eventos no servidor: elegibilidade (pagos/todos), uma chance por cliente, isolamento entre lojas,
// idempotência e histórico. Roda a migração de verdade num Postgres em memória: nenhum sorteio real é feito.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { novoBanco, aplicarMigracao, linhas, valor } from './support/pg.mjs';

const LOJA_A = '11111111-1111-4111-8111-111111111111';
const LOJA_B = '22222222-2222-4222-8222-222222222222';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SUPER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const DIA = '2026-12-10';
let db;

const entrar = (uid) => db.exec(`select set_config('test.uid', '${uid ?? ''}', false)`);
const participantes = (loja, pagos, excluir = false, tipo = 'LIVE') =>
  linhas(db, `select * from public.sorteio_evento_participantes('${loja}', '${tipo}', '${DIA}', ${pagos}, ${excluir}) order by chave`);
const sortear = (loja, pagos, excluir, req, tipo = 'LIVE') =>
  linhas(db, `select * from public.sorteio_evento_sortear('${loja}', '${tipo}', '${DIA}', ${pagos}, ${excluir}, '${req}')`).then((r) => r[0]);
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

beforeEach(async () => {
  db = await novoBanco(`
    insert into public.tenants (id, name) values ('${LOJA_A}', 'Loja A'), ('${LOJA_B}', 'Loja B');
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table public.profiles (id uuid primary key, role text, tenant_id uuid);
    create table public.tenant_users (tenant_id uuid, user_id uuid);
    create or replace function public.get_current_tenant_id() returns uuid language sql stable as $$ select tenant_id from public.profiles where id = auth.uid() $$;
    create or replace function public.is_super_admin() returns boolean language sql stable as $$ select coalesce((select role = 'super_admin' from public.profiles where id = auth.uid()), false) $$;
    create table public.customers (id serial primary key, tenant_id uuid, phone text, name text, instagram text, tiktok text);
    create table public.carts (id bigint primary key, tenant_id uuid, customer_instagram text, customer_tiktok text);
    create table public.orders (id bigint primary key, tenant_id uuid, cart_id bigint, customer_phone text, customer_name text,
      event_type text, event_date date, is_paid boolean default false, is_cancelled boolean default false);
    insert into public.profiles values ('${USER_A}', 'tenant_admin', '${LOJA_A}'), ('${USER_B}', 'tenant_admin', '${LOJA_B}'), ('${SUPER}', 'super_admin', null);
    insert into public.customers (tenant_id, phone, name, instagram) values ('${LOJA_A}', '31999887766', 'Ana', 'ana.loja');
    insert into public.orders (id, tenant_id, customer_phone, customer_name, event_type, event_date, is_paid, is_cancelled) values
      (1, '${LOJA_A}', '31999887766',   'Ana',   'LIVE',  '${DIA}', true,  false),
      (2, '${LOJA_A}', '5531999887766', 'Ana',   'LIVE',  '${DIA}', false, false), -- mesma cliente, outro formato
      (3, '${LOJA_A}', '11988776655',   'Bia',   'LIVE',  '${DIA}', false, false), -- não pagou
      (4, '${LOJA_A}', '21977665544',   'Carla', 'LIVE',  '${DIA}', true,  true),  -- cancelado
      (5, '${LOJA_A}', '41966554433',   'Duda',  'BAZAR', '${DIA}', true,  false), -- outro evento
      (6, '${LOJA_A}', '51955443322',   'Eva',   'LIVE',  '2026-12-09', true, false), -- outra data
      (7, '${LOJA_A}', '@fulana',       null,    'LIVE',  '${DIA}', true,  false), -- sem cadastro, só @
      (8, '${LOJA_B}', '61944332211',   'Gabi',  'LIVE',  '${DIA}', true,  false); -- outra loja
  `);
  await aplicarMigracao(db, '20261211182950_753224b7-8a11-4520-b7d3-a0a55ef97d9b.sql');
  await aplicarMigracao(db, '20261211185627_7e3b3a3b-8e12-4e17-9430-3403017cfc6a.sql');
  await entrar(USER_A);
});

test('somente pagos: uma chance por cliente, sem cancelados, sem outro evento, data ou loja', async () => {
  const p = await participantes(LOJA_A, true);
  assert.deepEqual(p.map((x) => x.name ?? x.instagram).sort(), ['Ana', 'fulana']);
  const ana = p.find((x) => x.name === 'Ana');
  assert.deepEqual(ana.order_ids.map(Number), [1]);
  assert.equal(ana.instagram, 'ana.loja');
  assert.equal(ana.payment_status, 'pago');
  assert.equal(p.find((x) => x.instagram === 'fulana').phone, null);
});

test('todos os clientes do evento: entra quem não pagou e os pedidos da mesma cliente se juntam', async () => {
  const p = await participantes(LOJA_A, false);
  assert.equal(p.length, 3);
  const ana = p.find((x) => x.name === 'Ana');
  assert.deepEqual(ana.order_ids.map(Number), [1, 2]);
  assert.equal(ana.payment_status, 'parcial');
  assert.equal(p.find((x) => x.name === 'Bia').payment_status, 'pendente');
});

test('lista de eventos da data conta clientes por evento', async () => {
  const l = await linhas(db, `select * from public.sorteio_evento_lista('${LOJA_A}', '${DIA}')`);
  assert.deepEqual(l, [
    { event_type: 'BAZAR', clientes: 1, clientes_pagos: 1 },
    { event_type: 'LIVE', clientes: 3, clientes_pagos: 2 },
  ]);
});

test('isolamento: usuário de uma loja não lista nem sorteia na outra; sem login também não', async () => {
  await assert.rejects(participantes(LOJA_B, true), /SEM_ACESSO/);
  await assert.rejects(sortear(LOJA_B, true, false, uuid(1)), /SEM_ACESSO/);
  await entrar(null);
  await assert.rejects(sortear(LOJA_A, true, false, uuid(2)), /SEM_ACESSO/);
  assert.equal(Number(await valor(db, `select count(*) from public.event_raffle_draws`)), 0);
  await entrar(USER_B);
  assert.deepEqual((await participantes(LOJA_B, true)).map((x) => x.name), ['Gabi']);
  await entrar(SUPER);
  assert.equal((await participantes(LOJA_A, true)).length, 2);
});

test('sorteio grava o histórico com o ganhador elegível, os pedidos e o pagamento do momento', async () => {
  const r = await sortear(LOJA_A, true, false, uuid(10));
  assert.equal(r.tenant_id, LOJA_A);
  assert.equal(r.created_by, USER_A);
  assert.equal(r.participants_count, 2);
  assert.equal(r.payment_status, 'pago');
  const elegiveis = (await participantes(LOJA_A, true)).map((x) => x.chave);
  assert.ok(elegiveis.includes(r.winner_key));
  assert.ok(r.order_ids.length >= 1);
  // pagamento muda depois: o histórico guarda o que valia na hora
  await db.exec(`update public.orders set is_paid = false where tenant_id = '${LOJA_A}'`);
  assert.equal(await valor(db, `select payment_status from public.event_raffle_draws where id = '${r.id}'`), 'pago');
});

test('mesmo pedido de sorteio repetido não sorteia de novo (idempotência)', async () => {
  const a = await sortear(LOJA_A, false, false, uuid(20));
  const b = await sortear(LOJA_A, false, false, uuid(20));
  assert.equal(a.id, b.id);
  assert.equal(Number(await valor(db, `select count(*) from public.event_raffle_draws`)), 1);
});

test('vários sorteios no mesmo evento; excluir já sorteados tira quem ganhou até acabar', async () => {
  const g1 = await sortear(LOJA_A, true, true, uuid(30));
  const g2 = await sortear(LOJA_A, true, true, uuid(31));
  assert.notEqual(g1.winner_key, g2.winner_key);
  assert.equal(g2.participants_count, 1);
  await assert.rejects(sortear(LOJA_A, true, true, uuid(32)), /SEM_PARTICIPANTES/);
  // sem excluir, continua podendo sortear e o histórico só cresce
  await sortear(LOJA_A, true, false, uuid(33));
  assert.equal(Number(await valor(db, `select count(*) from public.event_raffle_draws`)), 3);
});

const excluir = (id) => linhas(db, `select * from public.sorteio_evento_excluir('${id}')`).then((r) => r[0]);

test('excluir sorteio: só marca data e operador, não apaga registro, cliente, pedido nem pagamento', async () => {
  const r = await sortear(LOJA_A, true, false, uuid(50));
  const antes = await linhas(db, `select id, is_paid, is_cancelled, customer_phone from public.orders order by id`);
  const clientesAntes = await linhas(db, `select * from public.customers order by id`);
  const x = await excluir(r.id);
  assert.equal(x.id, r.id);
  assert.ok(x.deleted_at);
  assert.equal(x.deleted_by, USER_A);
  assert.equal(x.winner_key, r.winner_key);
  assert.equal(Number(await valor(db, `select count(*) from public.event_raffle_draws`)), 1);
  assert.deepEqual(await linhas(db, `select id, is_paid, is_cancelled, customer_phone from public.orders order by id`), antes);
  assert.deepEqual(await linhas(db, `select * from public.customers order by id`), clientesAntes);
  // repetir a exclusão (até por outro operador) não muda quem excluiu nem quando
  await entrar(SUPER);
  const y = await excluir(r.id);
  assert.equal(y.deleted_by, USER_A);
  assert.equal(String(y.deleted_at), String(x.deleted_at));
});

test('excluir sorteio: outra loja e sem login são recusados e nada muda', async () => {
  const r = await sortear(LOJA_A, true, false, uuid(51));
  await entrar(USER_B);
  await assert.rejects(excluir(r.id), /SEM_ACESSO/);
  await entrar(null);
  await assert.rejects(excluir(r.id), /SEM_ACESSO/);
  await entrar(USER_A);
  await assert.rejects(excluir(uuid(999)), /SEM_ACESSO/);
  assert.equal(await valor(db, `select deleted_at from public.event_raffle_draws where id = '${r.id}'`), null);
});

test('sorteio excluído deixa de contar em "excluir já sorteados"', async () => {
  const g1 = await sortear(LOJA_A, true, true, uuid(52));
  const g2 = await sortear(LOJA_A, true, true, uuid(53));
  assert.equal((await participantes(LOJA_A, true, true)).length, 0);
  await excluir(g1.id);
  assert.deepEqual((await participantes(LOJA_A, true, true)).map((x) => x.chave), [g1.winner_key]);
  const g3 = await sortear(LOJA_A, true, true, uuid(54));
  assert.equal(g3.winner_key, g1.winner_key);
  assert.notEqual(g3.id, g1.id);
  assert.ok(g2.id);
});

test('evento sem participantes não sorteia nem grava', async () => {
  await assert.rejects(sortear(LOJA_A, true, false, uuid(40), 'TIKTOK_LIVE'), /SEM_PARTICIPANTES/);
  assert.equal(Number(await valor(db, `select count(*) from public.event_raffle_draws`)), 0);
});

test('a escolha é uniforme: em 600 sorteios entre 3 clientes, ninguém foge muito de 1/3', async () => {
  const cont = {};
  for (let i = 0; i < 600; i++) {
    const r = await sortear(LOJA_A, false, false, uuid(1000 + i));
    cont[r.winner_key] = (cont[r.winner_key] || 0) + 1;
  }
  assert.equal(Object.keys(cont).length, 3);
  for (const n of Object.values(cont)) assert.ok(n > 140 && n < 260, `contagem fora do esperado: ${JSON.stringify(cont)}`);
});
