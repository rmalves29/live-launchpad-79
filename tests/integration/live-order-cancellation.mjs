// Run with Node 24 and @electric-sql/pglite installed in a separate test-tool directory.
// CARTZY_PGLITE_MODULE may be a file: URL to that package's dist/index.js.
// In-memory PostgreSQL only: no URLs, credentials, or hosted database connections.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { PGlite } = await import(process.env.CARTZY_PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
before(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
    CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql AS 'SELECT false';
    CREATE FUNCTION public.get_current_tenant_id() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
    CREATE TABLE public.products(id bigint PRIMARY KEY, tenant_id uuid, stock integer);
    CREATE TABLE public.carts(id integer PRIMARY KEY, tenant_id uuid);
    CREATE TABLE public.orders(id bigint PRIMARY KEY, tenant_id uuid, cart_id integer REFERENCES carts(id),
      customer_phone text, source text, is_paid boolean DEFAULT false, is_cancelled boolean DEFAULT false,
      payment_method text, payment_link text, stock_restored boolean DEFAULT false);
    CREATE TABLE public.cart_items(id bigint PRIMARY KEY, tenant_id uuid, cart_id integer REFERENCES carts(id),
      product_id bigint REFERENCES products(id), qty integer);
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
  `);
  await db.exec(readFileSync(new URL('../fixtures/restore-order-stock.sql', import.meta.url), 'utf8'));
  await db.exec(readFileSync(new URL('../../supabase/migrations/20261206174513_live_shop_atomic_cancel.sql', import.meta.url), 'utf8'));
});
after(async () => db.close());
async function fixture(extra = '') {
  await db.exec(`TRUNCATE public.cart_items, public.orders, public.carts, public.products;
    INSERT INTO public.products VALUES(1,'${a}',18);
    INSERT INTO public.carts VALUES(1,'${a}');
    INSERT INTO public.cart_items VALUES(1,'${a}',1,1,2);
    INSERT INTO public.orders(id,tenant_id,cart_id,customer_phone,source)
    VALUES(1,'${a}',1,'5511999990001','live_shop'); ${extra}`);
}
async function cancel({ tenant=a, phone='11999990001', discard=false } = {}) {
  return (await db.query('SELECT public.live_shop_cancel_order($1,$2,$3,$4) AS result', [tenant,1,phone,discard])).rows[0].result;
}
async function state() {
  return (await db.query('SELECT p.stock, o.is_cancelled, o.stock_restored FROM public.products p LEFT JOIN public.orders o ON o.id=1 WHERE p.id=1')).rows[0];
}
test('database: cancellation and stock restoration commit together, without cancellation_reason', async () => {
  await fixture(); assert.equal((await cancel()).cancelled,true);
  assert.deepEqual(await state(), { stock:20,is_cancelled:true,stock_restored:true });
});
test('database: repeated cancellation never returns stock twice', async () => {
  await fixture(); await cancel(); assert.equal((await cancel()).cancelled,true);
  assert.equal((await state()).stock,20);
});
test('database: a previously partial cancellation can finish without restoring twice', async () => {
  await fixture('UPDATE public.products SET stock=20; UPDATE public.orders SET stock_restored=true');
  assert.equal((await cancel()).cancelled,true);
  assert.deepEqual(await state(),{stock:20,is_cancelled:true,stock_restored:true});
});
test('database: failed cancellation update rolls stock and restoration flag back', async () => {
  await fixture(); await db.exec('ALTER TABLE public.orders ADD CONSTRAINT test_reject_cancel CHECK (NOT is_cancelled)');
  try { await assert.rejects(cancel(),/test_reject_cancel/);
    assert.deepEqual(await state(),{stock:18,is_cancelled:false,stock_restored:false});
  } finally { await db.exec('ALTER TABLE public.orders DROP CONSTRAINT test_reject_cancel'); }
});
test('database: paid orders keep their stock and state', async () => {
  await fixture('UPDATE public.orders SET is_paid=true'); assert.equal((await cancel()).cancelled,false);
  assert.deepEqual(await state(),{stock:18,is_cancelled:false,stock_restored:false});
});
test('database: pickup-confirmed orders cannot be cancelled by the public shop', async () => {
  await fixture("UPDATE public.orders SET payment_method='pay_on_pickup'"); assert.equal((await cancel()).cancelled,false);
  assert.equal((await state()).stock,18);
});
test('database: wrong store, wrong phone, missing order and invalid phone are rejected', async () => {
  await fixture();
  for (const input of [{tenant:b},{phone:'11999990002'},{phone:'1'}]) assert.equal((await cancel(input)).cancelled,false);
  const missing=await db.query('SELECT public.live_shop_cancel_order($1,999,$2,false) AS result',[a,'11999990001']);
  assert.equal(missing.rows[0].result.cancelled,false); assert.equal((await state()).stock,18);
});
test('database: non-live order is rejected', async () => {
  await fixture("UPDATE public.orders SET source='manual'"); assert.equal((await cancel()).cancelled,false); assert.equal((await state()).stock,18);
});
test('database: empty cart without payment link is discarded with stock restored', async () => {
  await fixture(); assert.deepEqual(await cancel({discard:true}),{cancelled:true,deleted:true});
  assert.equal((await state()).stock,20);
  assert.equal((await db.query('SELECT count(*)::integer AS n FROM public.carts')).rows[0].n,0);
  assert.equal((await db.query('SELECT count(*)::integer AS n FROM public.cart_items')).rows[0].n,0);
});
test('database: payment-linked empty cart keeps cancelled order history', async () => {
  await fixture("UPDATE public.orders SET payment_link='https://payment.invalid/test'");
  assert.deepEqual(await cancel({discard:true}),{cancelled:true,deleted:false}); assert.equal((await state()).is_cancelled,true);
});
test('database: referenced order falls back to cancellation without partial deletes', async () => {
  await fixture(); await db.exec('CREATE TABLE public.test_order_reference(order_id bigint REFERENCES public.orders(id)); INSERT INTO public.test_order_reference VALUES(1)');
  try { assert.deepEqual(await cancel({discard:true}),{cancelled:true,deleted:false}); assert.equal((await state()).stock,20);
    assert.equal((await db.query('SELECT count(*)::integer AS n FROM public.cart_items')).rows[0].n,1);
  } finally { await db.exec('DROP TABLE public.test_order_reference'); }
});
test('database: error removing cart items rolls deletion and stock back', async () => {
  await fixture(); await db.exec(`CREATE FUNCTION public.test_block_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test_delete_failed'; END $$;
    CREATE TRIGGER test_block_delete BEFORE DELETE ON public.cart_items FOR EACH ROW EXECUTE FUNCTION public.test_block_delete();`);
  try { await assert.rejects(cancel({discard:true}),/test_delete_failed/); assert.deepEqual(await state(),{stock:18,is_cancelled:false,stock_restored:false});
  } finally { await db.exec('DROP TRIGGER test_block_delete ON public.cart_items; DROP FUNCTION public.test_block_delete()'); }
});
test('database: callers cannot invoke the server-only cancellation directly', async () => {
  for (const role of ['anon','authenticated']) {
    await db.exec('SET ROLE '+role);
    try { await assert.rejects(cancel(),/permission denied for function live_shop_cancel_order/); }
    finally { await db.exec('RESET ROLE'); }
  }
});
test('database: server role can use the cancellation transaction', async () => {
  await fixture(); await db.exec('GRANT USAGE ON SCHEMA auth TO service_role; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO service_role; SET ROLE service_role');
  try { assert.equal((await cancel()).cancelled,true); }
  finally { await db.exec('RESET ROLE'); }
});
