// Run with Node 24+: node --test tests/lookup-limit.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookupAllowed, cleanDeviceId, LOOKUP_MAX_PER_DEVICE, LOOKUP_MAX_PER_IP } from '../supabase/functions/_shared/lookup-limit.ts';

// Simula public.rate_limit_hit + tabela rate_limit_hits (mesma semântica do SQL).
function fakeDb({ failRpc = false, failRead = false } = {}) {
  const rows = new Map();
  let now = Date.now();
  return {
    rows,
    advance(ms) { now += ms; },
    now: () => now,
    async rpc(fn, { p_key, p_max, p_window_seconds }) {
      if (failRpc) return { data: null, error: { message: 'down' } };
      const r = rows.get(p_key);
      if (!r || r.start < now - p_window_seconds * 1000) rows.set(p_key, { start: now, hits: 1 });
      else r.hits += 1;
      return { data: rows.get(p_key).hits <= p_max, error: null };
    },
    from() {
      const q = { key: null };
      const chain = {
        select() { return chain; },
        eq(_c, v) { q.key = v; return chain; },
        async maybeSingle() {
          if (failRead) return { data: null, error: { message: 'down' } };
          const r = rows.get(q.key);
          return { data: r ? { hits: r.hits, window_start: new Date(r.start).toISOString() } : null, error: null };
        },
      };
      return chain;
    },
  };
}
const T = 'tenant-1';
const phone = (i) => `3199999${String(i).padStart(4, '0')}`;

test('mesmo celular repetido (recarga da página) nunca conta', async () => {
  const db = fakeDb();
  for (let i = 0; i < 30; i++) assert.equal(await lookupAllowed(db, T, '1.1.1.1', 'device-aaaa', phone(1), db.now()), true);
});

test('5 celulares diferentes passam, o 6º é barrado', async () => {
  const db = fakeDb();
  for (let i = 1; i <= LOOKUP_MAX_PER_DEVICE; i++) assert.equal(await lookupAllowed(db, T, '1.1.1.1', 'device-aaaa', phone(i), db.now()), true);
  assert.equal(await lookupAllowed(db, T, '1.1.1.1', 'device-aaaa', phone(6), db.now()), false);
  // os já liberados continuam funcionando
  assert.equal(await lookupAllowed(db, T, '1.1.1.1', 'device-aaaa', phone(2), db.now()), true);
});

test('celular barrado não fica liberado ao repetir', async () => {
  const db = fakeDb();
  for (let i = 1; i <= LOOKUP_MAX_PER_DEVICE; i++) await lookupAllowed(db, T, '1.1.1.1', 'device-aaaa', phone(i), db.now());
  assert.equal(await lookupAllowed(db, T, '1.1.1.1', 'device-aaaa', phone(6), db.now()), false);
  assert.equal(await lookupAllowed(db, T, '1.1.1.1', 'device-aaaa', phone(6), db.now()), false);
});

test('depois de 10 minutos libera de novo', async () => {
  const db = fakeDb();
  for (let i = 1; i <= 6; i++) await lookupAllowed(db, T, '1.1.1.1', 'device-aaaa', phone(i), db.now());
  db.advance(601_000);
  assert.equal(await lookupAllowed(db, T, '1.1.1.1', 'device-aaaa', phone(6), db.now()), true);
});

test('outro aparelho no mesmo IP tem o próprio limite', async () => {
  const db = fakeDb();
  for (let i = 1; i <= 6; i++) await lookupAllowed(db, T, '1.1.1.1', 'device-aaaa', phone(i), db.now());
  assert.equal(await lookupAllowed(db, T, '1.1.1.1', 'device-bbbb', phone(50), db.now()), true);
});

test('trocar o id do navegador não passa do limite por IP', async () => {
  const db = fakeDb();
  let allowed = 0;
  for (let i = 0; i < LOOKUP_MAX_PER_IP + 20; i++) {
    if (await lookupAllowed(db, T, '9.9.9.9', `device-${i}xxxx`, phone(i), db.now())) allowed++;
  }
  assert.equal(allowed, LOOKUP_MAX_PER_IP);
});

test('limitador fora do ar: a consulta passa (falha aberta)', async () => {
  const db = fakeDb({ failRpc: true, failRead: true });
  for (let i = 1; i <= 10; i++) assert.equal(await lookupAllowed(db, T, '1.1.1.1', 'device-aaaa', phone(i), db.now()), true);
});

test('lojas diferentes não dividem o limite', async () => {
  const db = fakeDb();
  for (let i = 1; i <= 6; i++) await lookupAllowed(db, 'loja-a', '1.1.1.1', 'device-aaaa', phone(i), db.now());
  assert.equal(await lookupAllowed(db, 'loja-b', '1.1.1.1', 'device-aaaa', phone(6), db.now()), true);
});

test('id do navegador inválido é ignorado', () => {
  assert.equal(cleanDeviceId('abc'), '');
  assert.equal(cleanDeviceId('<script>alert(1)</script>'), '');
  assert.equal(cleanDeviceId('3f1c2a9e-1111-4b2b-9c9c-123456789abc'), '3f1c2a9e-1111-4b2b-9c9c-123456789abc');
});
