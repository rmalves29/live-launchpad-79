// Run with Node 24+: node --test tests/live-lead.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateLead, liveFeatures, normLeadPhone } from '../supabase/functions/_shared/live-lead.ts';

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
  assert.deepEqual(liveFeatures(null), { precadastro: false });
  assert.deepEqual(liveFeatures([]), { precadastro: false });
  assert.deepEqual(liveFeatures({ precadastro: 'sim' }), { precadastro: false });
  assert.deepEqual(liveFeatures({ precadastro: true }), { precadastro: true });
});
