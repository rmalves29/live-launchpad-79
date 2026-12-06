// Run with Node 24+: node --test tests/live-lead.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateLead, liveFeatures, normLeadPhone } from '../supabase/functions/_shared/live-lead.ts';

const OFF = { enabled: false, mode: 'per_order', step: 0, max: 0 };
const ok = { name: 'Maria Souza', phone: '(31) 99999-0000', email: 'Maria@Email.com', consent: true };

test('cadastro válido normaliza celular e e-mail', () => {
  const r = validateLead(ok);
  assert.equal(r.ok, true);
  assert.deepEqual(r.lead, { name: 'Maria Souza', phone: '31999990000', email: 'maria@email.com' });
});

test('aceite LGPD é obrigatório (true de verdade, não "true")', () => {
  assert.equal(validateLead({ ...ok, consent: false }).code, 'CONSENT_REQUIRED');
  assert.equal(validateLead({ ...ok, consent: 'true' }).code, 'CONSENT_REQUIRED');
  assert.equal(validateLead({ ...ok, consent: undefined }).code, 'CONSENT_REQUIRED');
});

test('nome, celular e e-mail inválidos são recusados', () => {
  assert.equal(validateLead({ ...ok, name: 'A' }).code, 'INVALID_NAME');
  assert.equal(validateLead({ ...ok, name: '12345' }).code, 'INVALID_NAME');
  assert.equal(validateLead({ ...ok, phone: '9999-0000' }).code, 'INVALID_PHONE');
  assert.equal(validateLead({ ...ok, email: 'maria@' }).code, 'INVALID_EMAIL');
  assert.equal(validateLead({ ...ok, email: 'maria@email.c' }).code, 'INVALID_EMAIL');
});

test('celular com +55 vira o formato local', () => {
  assert.equal(normLeadPhone('+55 (31) 99999-0000'), '31999990000');
  assert.equal(normLeadPhone('031999990000'), '31999990000');
});

test('nome comprido é cortado e espaços extras somem', () => {
  const r = validateLead({ ...ok, name: '  Ana    ' + 'x'.repeat(200) });
  assert.equal(r.ok, true);
  assert.equal(r.lead.name.length, 120);
  assert.ok(r.lead.name.startsWith('Ana x'));
});

test('interruptores: ausente ou inválido = desligado', () => {
  assert.deepEqual(liveFeatures(null), { precadastro: false, numero_sorte: false, roleta: OFF });
  assert.deepEqual(liveFeatures([]), { precadastro: false, numero_sorte: false, roleta: OFF });
  assert.deepEqual(liveFeatures({ precadastro: 'sim' }), { precadastro: false, numero_sorte: false, roleta: OFF });
  assert.deepEqual(liveFeatures({ precadastro: true }), { precadastro: true, numero_sorte: false, roleta: OFF });
});

// ---- número da sorte ------------------------------------------------------------------
import { assignLuckyNumber, LUCKY_MIN, LUCKY_MAX } from '../supabase/functions/_shared/live-lead.ts';

// Tabela live_leads em memória com o índice único (tenant_id, lucky_number).
function leadsDb(rows) {
  return {
    rows,
    from() {
      const f = {}; let patch = null;
      const chain = {
        select() { return chain; },
        update(p) { patch = p; return chain; },
        eq(k, v) { f[k] = v; return chain; },
        is(k, v) { f[`is:${k}`] = v; return chain; },
        async maybeSingle() {
          const r = rows.find((x) => x.tenant_id === f.tenant_id && x.phone === f.phone);
          return { data: r ? { lucky_number: r.lucky_number ?? null } : null, error: null };
        },
        then(resolve) {
          const r = rows.find((x) => x.tenant_id === f.tenant_id && x.phone === f.phone && (f['is:lucky_number'] !== null || x.lucky_number == null));
          if (patch && r) {
            if (rows.some((x) => x !== r && x.tenant_id === r.tenant_id && x.lucky_number === patch.lucky_number)) {
              return resolve({ error: { code: '23505' } });
            }
            Object.assign(r, patch);
          }
          resolve({ error: null });
        },
      };
      return chain;
    },
  };
}

test('número da sorte tem 6 dígitos e fica gravado no lead', async () => {
  const db = leadsDb([{ tenant_id: 't', phone: '31999990000' }]);
  const n = await assignLuckyNumber(db, 't', '31999990000', () => 0.5);
  assert.ok(n >= LUCKY_MIN && n <= LUCKY_MAX);
  assert.equal(db.rows[0].lucky_number, n);
});

test('mesmo celular mantém o mesmo número', async () => {
  const db = leadsDb([{ tenant_id: 't', phone: '31999990000', lucky_number: 123456 }]);
  assert.equal(await assignLuckyNumber(db, 't', '31999990000', () => 0.9), 123456);
});

test('número repetido na loja é sorteado de novo', async () => {
  const db = leadsDb([{ tenant_id: 't', phone: 'a', lucky_number: LUCKY_MIN }, { tenant_id: 't', phone: 'b' }]);
  const seq = [0, 0, 0.5]; let i = 0;
  const n = await assignLuckyNumber(db, 't', 'b', () => seq[i++]);
  assert.notEqual(n, LUCKY_MIN);
  assert.equal(new Set(db.rows.map((r) => r.lucky_number)).size, 2);
});

test('o mesmo número pode existir em lojas diferentes', async () => {
  const db = leadsDb([{ tenant_id: 'loja-a', phone: 'a', lucky_number: LUCKY_MIN }, { tenant_id: 'loja-b', phone: 'a' }]);
  assert.equal(await assignLuckyNumber(db, 'loja-b', 'a', () => 0), LUCKY_MIN);
});

test('número da sorte só liga junto com o pré-cadastro', () => {
  assert.deepEqual(liveFeatures({ numero_sorte: true }), { precadastro: false, numero_sorte: false, roleta: OFF });
  assert.deepEqual(liveFeatures({ precadastro: true, numero_sorte: true, roleta: OFF }), { precadastro: true, numero_sorte: true, roleta: OFF });
});
