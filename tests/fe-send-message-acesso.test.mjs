// Fluxo de Envio (fe-send-message): só manda mensagem nos grupos quem tem direito sobre a loja.
// Antes qualquer pessoa com o endereço da função conseguia disparar mensagem nos grupos de qualquer loja.
// Pode: a própria tela (usuário logado da loja ou super admin) e o agendador (fe-process-scheduled, com a chave de serviço).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadEdgeFunction, silenceLogs } from './support/edge.mjs';

const LOJA = '66666666-6666-4666-8666-666666666666';
const OUTRA = '77777777-7777-4777-8777-777777777777';
let restore;
before(() => { restore = silenceLogs(); });
after(() => restore());

const tabelas = () => ({
  tenants: [{ id: LOJA, slug: 'loja', name: 'Loja', is_active: true }],
  integration_whatsapp: [{ tenant_id: LOJA, is_active: true, provider: 'uazapi', uazapi_url: 'https://uaz.test', uazapi_token: 'tok-loja' }],
  fe_groups: [{ id: 'g1', tenant_id: LOJA, group_jid: '120363000000000001-group', group_name: 'VIP 1', is_active: true }],
  profiles: [
    { id: 'u-loja', tenant_id: LOJA, role: 'tenant_admin' },
    { id: 'u-outra', tenant_id: OUTRA, role: 'tenant_admin' },
    { id: 'u-super', tenant_id: null, role: 'super_admin' },
    { id: 'u-equipe', tenant_id: null, role: 'staff' },
  ],
  tenant_users: [{ user_id: 'u-equipe', tenant_id: LOJA }],
  fe_messages: [], fe_view_once: [], whatsapp_messages: [], app_settings: [],
});
const usuarios = { 'sessao-loja': { id: 'u-loja' }, 'sessao-outra': { id: 'u-outra' }, 'sessao-super': { id: 'u-super' }, 'sessao-equipe': { id: 'u-equipe' } };
const corpo = { tenant_id: LOJA, group_ids: ['g1'], content_type: 'text', content_text: 'Live hoje às 20h!' };

async function enviar(headers) {
  const fn = await loadEdgeFunction('fe-send-message', {
    tables: tabelas(), users: usuarios,
    fetchHandler: async () => ({ status: 200, body: { id: 'msg-1', messageid: 'msg-1' } }),
  });
  const r = await fn.call(corpo, { headers });
  return { status: r.status, body: r.body, enviadas: fn.calls.filter((c) => c.url.startsWith('https://uaz.test/send/')).length };
}

test('sem login: recusa (401) e NÃO manda nada no grupo', async () => {
  const r = await enviar({});
  assert.equal(r.status, 401);
  assert.equal(r.enviadas, 0);
});

test('chave pública (anon) ou token inventado: recusa e não manda', async () => {
  for (const token of ['chave-anon-publica', 'qualquer.coisa.aqui']) {
    const r = await enviar({ authorization: `Bearer ${token}` });
    assert.equal(r.status, 401, token);
    assert.equal(r.enviadas, 0, token);
  }
});

test('usuário logado de OUTRA loja: recusa (403) e não manda', async () => {
  const r = await enviar({ authorization: 'Bearer sessao-outra' });
  assert.equal(r.status, 403);
  assert.equal(r.enviadas, 0);
});

test('usuário logado da própria loja (a tela do Fluxo de Envio): manda', async () => {
  const r = await enviar({ authorization: 'Bearer sessao-loja' });
  assert.equal(r.status, 200);
  assert.equal(r.enviadas, 1);
});

test('membro da equipe da loja (tenant_users) e super admin: mandam', async () => {
  for (const token of ['sessao-equipe', 'sessao-super']) {
    const r = await enviar({ authorization: `Bearer ${token}` });
    assert.equal(r.status, 200, token);
    assert.equal(r.enviadas, 1, token);
  }
});

test('agendador (fe-process-scheduled, chave de serviço): manda', async () => {
  const r = await enviar({ authorization: 'Bearer service-role-teste' });
  assert.equal(r.status, 200);
  assert.equal(r.enviadas, 1);
});
