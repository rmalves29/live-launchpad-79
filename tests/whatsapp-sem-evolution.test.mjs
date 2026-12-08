// Limpeza da Evolution (08/12/2026): o arquivo _shared/evolution-api.ts era só um "adaptador" com nome antigo que
// mandava tudo pela UazAPI. As 6 funções de WhatsApp passaram a chamar a UazAPI direto e o adaptador foi apagado.
// Este teste roda a versão ANTIGA (cópias em tests/fixtures/whatsapp-antes/, com o adaptador) e a NOVA com os mesmos
// pedidos e o mesmo sorteio, e compara TUDO: cada chamada à UazAPI (endereço, token, número, texto), o que é gravado
// no banco, as funções chamadas e a resposta. Tem que sair idêntico.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, copyFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEdgeFunction, silenceLogs } from './support/edge.mjs';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const FN = path.join(ROOT, 'supabase/functions');
const FIX = path.join(ROOT, 'tests/fixtures/whatsapp-antes');
const FUNCOES = ['fe-send-message', 'sendflow-process', 'zapi-send-item-added', 'zapi-send-paid-order', 'zapi-send-product-canceled', 'zapi-webhook'];
const antiga = (f) => `__antes_${f.replace(/-/g, '_')}`;

let restore;
before(() => {
  restore = silenceLogs();
  mkdirSync(path.join(FN, '__evolution_antes'), { recursive: true });
  copyFileSync(path.join(FIX, 'evolution-api.ts.txt'), path.join(FN, '__evolution_antes/evolution-api.ts'));
  for (const f of FUNCOES) {
    mkdirSync(path.join(FN, antiga(f)), { recursive: true });
    copyFileSync(path.join(FIX, `${f}.ts.txt`), path.join(FN, antiga(f), 'index.ts'));
  }
});
after(() => {
  restore();
  rmSync(path.join(FN, '__evolution_antes'), { recursive: true, force: true });
  for (const f of FUNCOES) rmSync(path.join(FN, antiga(f)), { recursive: true, force: true });
});

const LOJA = '55555555-5555-4555-8555-555555555555';
const UAZ = 'https://uaz.test';
const whatsapp = (extra = {}) => ({
  tenant_id: LOJA, is_active: true, provider: 'uazapi', uazapi_url: UAZ, uazapi_token: 'tok-loja', connected_phone: '5531900000000',
  send_item_added_msg: true, send_paid_order_msg: true, send_product_canceled_msg: true, item_added_button_enabled: false, ...extra,
});
const base = (extra = {}) => ({
  tenants: [{ id: LOJA, slug: 'loja', name: 'Loja Teste', is_active: true }],
  integration_whatsapp: [whatsapp(extra.whatsapp)],
  whatsapp_templates: [], whatsapp_messages: [], app_settings: [], customers: [{ id: 1, tenant_id: LOJA, phone: '31999887766', name: 'Ana' }],
  orders: [{ id: 77, tenant_id: LOJA, cart_id: 5, customer_phone: '31999887766', customer_name: 'Ana', total_amount: 129.8, is_paid: true, event_type: 'LIVE', event_date: '2026-12-01' }],
  carts: [{ id: 5, tenant_id: LOJA, customer_phone: '31999887766' }],
  cart_items: [{ id: 1, cart_id: 5, tenant_id: LOJA, product_id: 1, qty: 1, unit_price: 89.9, product_name: 'Colar Aurora', product_code: 'C210' }],
  products: [{ id: 1, tenant_id: LOJA, code: 'C210', name: 'Colar Aurora', price: 89.9, stock: 5, is_active: true, image_url: 'https://img.test/colar.jpg' }],
  fe_groups: [{ id: 'g1', tenant_id: LOJA, group_jid: '120363000000000001-group', group_name: 'VIP 1', is_active: true }],
  fe_messages: [], fe_message_sends: [], fe_group_events: [], fe_view_once: [],
  sending_jobs: [{ id: 'job1', tenant_id: LOJA, status: 'running', job_type: 'sendflow', job_data: { messageTemplate: '🔥 {{nome}} ({{codigo}}) por {{valor}}' } }],
  sendflow_tasks: [{ id: 't1', job_id: 'job1', tenant_id: LOJA, status: 'pending', group_id: '120363000000000001-group', group_name: 'VIP 1', product_id: 1, sequence: 1 }],
  sendflow_history: [], whatsapp_group_ownership: [], allowed_groups: [], webhook_logs: [], customer_whatsapp_groups: [], product_waitlist: [],
  ...extra.tables,
});

const limpar = (v) => JSON.parse(JSON.stringify(v, (k, x) => {
  if (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(x)) return '<data>';
  if (['created_at', 'updated_at', 'sent_at', 'started_at', 'completed_at', 'processed_at', 'timestamp'].includes(k)) return '<data>';
  return x;
}));

const randomReal = Math.random;
async function rodar(nome, corpo, opcoes = {}) {
  let semente = 4242;
  Math.random = () => ((semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648);
  try {
    const fn = await loadEdgeFunction(nome, {
      tables: base(opcoes),
      rpc: { item_added_claim: () => 'send', reserve_send_slot: () => new Date().toISOString(), fe_auto_message_inc: () => 1, ...(opcoes.rpc || {}) },
      env: { INTERNAL_FUNCTION_KEY: 'chave-interna' },
      fetchHandler: async (call) => {
        if (opcoes.falhaBotao && call.url.includes('/send/menu')) return { status: 500, body: { error: 'botão recusado' } };
        if (call.url.startsWith(UAZ) && call.url.includes('/group/info')) return { status: 200, body: { Participants: [{ JID: '5531900000000@s.whatsapp.net', IsAdmin: true }, { JID: '5531988887777@s.whatsapp.net', IsAdmin: false }] } };
        return { status: 200, body: { id: 'msg-1', messageid: 'msg-1', messageId: 'msg-1', sent: false } };
      },
    });
    const r = await fn.call(corpo, { headers: { 'x-cartzy-internal-key': 'chave-interna', authorization: 'Bearer service-role-teste' } });
    return limpar({
      resposta: r,
      uazapi: fn.calls.filter((c) => c.url.startsWith(UAZ)).map((c) => ({ url: c.url, metodo: c.method, token: c.headers.token, corpo: c.body })),
      outras: fn.calls.filter((c) => !c.url.startsWith(UAZ)).map((c) => c.url),
      // auditoria de chamada interna sai só na 1ª carga do módulo compartilhado (memória do processo): fica fora da comparação
      gravacoes: fn.sb.log.writes.filter((w) => w.table !== 'internal_call_audit').map((w) => ({ ...w, values: Array.isArray(w.values) ? w.values.map(({ id, ...resto }) => resto) : w.values })), rpc: fn.sb.log.rpc, invocacoes: fn.sb.log.invokes,
    });
  } finally {
    Math.random = randomReal;
  }
}

const CENARIOS = [
  ['zapi-send-item-added', 'item adicionado (texto)', { tenant_id: LOJA, customer_phone: '31999887766', product_name: 'Colar Aurora', product_code: 'C210', quantity: 1, unit_price: 89.9, order_id: 77 }],
  ['zapi-send-item-added', 'item adicionado (botão Pagar Agora)', { tenant_id: LOJA, customer_phone: '31999887766', product_name: 'Colar Aurora', product_code: 'C210', quantity: 1, unit_price: 89.9, order_id: 77 }, { whatsapp: { item_added_button_enabled: true, item_added_button_url: 'https://app.cartzy.com.br/t/loja/checkout' } }],
  ['zapi-send-item-added', 'item adicionado (botão recusado → texto com link)', { tenant_id: LOJA, customer_phone: '31999887766', product_name: 'Colar Aurora', product_code: 'C210', quantity: 1, unit_price: 89.9, order_id: 77 }, { whatsapp: { item_added_button_enabled: true, item_added_button_url: 'https://app.cartzy.com.br/t/loja/checkout' }, falhaBotao: true }],
  ['zapi-send-item-added', 'loja sem token da UazAPI (não envia)', { tenant_id: LOJA, customer_phone: '31999887766', product_name: 'Colar Aurora', product_code: 'C210', quantity: 1, unit_price: 89.9, order_id: 77 }, { whatsapp: { uazapi_token: null } }],
  ['zapi-send-paid-order', 'pedido pago', { tenant_id: LOJA, order_id: 77 }],
  ['zapi-send-paid-order', 'pedido pago, loja sem URL da UazAPI', { tenant_id: LOJA, order_id: 77 }, { whatsapp: { uazapi_url: null } }],
  ['zapi-send-product-canceled', 'produto cancelado', { tenant_id: LOJA, customer_phone: '31999887766', product_name: 'Colar Aurora', product_code: 'C210' }],
  ['fe-send-message', 'Fluxo de Envio: texto', { tenant_id: LOJA, group_ids: ['g1'], content_type: 'text', content_text: 'Live hoje às 20h!' }],
  ['fe-send-message', 'Fluxo de Envio: imagem', { tenant_id: LOJA, group_ids: ['g1'], content_type: 'image', content_text: 'Novidade', media_url: 'https://img.test/a.jpg' }],
  ['fe-send-message', 'Fluxo de Envio: enquete', { tenant_id: LOJA, group_ids: ['g1'], content_type: 'poll', content_text: 'Qual cor?', poll_options: ['Dourado', 'Prata'], poll_selectable_count: 1 }],
  ['fe-send-message', 'Fluxo de Envio: áudio', { tenant_id: LOJA, group_ids: ['g1'], content_type: 'audio', media_url: 'https://img.test/a.mp3' }],
  ['fe-send-message', 'Fluxo de Envio: vídeo', { tenant_id: LOJA, group_ids: ['g1'], content_type: 'video', content_text: 'Olha', media_url: 'https://img.test/a.mp4' }],
  ['fe-send-message', 'Fluxo de Envio: vídeo redondo', { tenant_id: LOJA, group_ids: ['g1'], content_type: 'video_note', content_text: 'Oi', media_url: 'https://img.test/a.mp4' }],
  ['sendflow-process', 'Envio de produtos nos grupos', { job_id: 'job1', tenant_id: LOJA }],
  ['zapi-webhook', 'webhook: mensagem com código no grupo (busca administradores do grupo)', { type: 'ReceivedCallback', uazapi_tenant_id: LOJA, connectedPhone: '5531900000000', isGroup: true, phone: '120363000000000001-group', chatName: 'VIP 1', participantPhone: '5531988887777', senderName: 'Ana', text: { message: 'quero C210' }, messageId: 'M-1' }],
];

for (const [nome, titulo, corpo, opcoes] of CENARIOS) {
  test(`${nome} — ${titulo}: igual antes e depois`, async () => {
    const antes = await rodar(antiga(nome), corpo, opcoes);
    const depois = await rodar(nome, corpo, opcoes);
    assert.deepEqual(depois, antes);
  });
}

// O teste só vale se os cenários de envio chegam mesmo na UazAPI.
test('os cenários de envio chegam de fato à UazAPI (o teste não está comparando "nada" com "nada")', async () => {
  const semEnvio = [];
  for (const [nome, titulo, corpo, opcoes] of CENARIOS) {
    if (/sem (token|URL)/.test(titulo)) continue;
    const r = await rodar(antiga(nome), corpo, opcoes);
    if (r.uazapi.length === 0) semEnvio.push(`${nome} — ${titulo}`);
  }
  assert.deepEqual(semEnvio, []);
});
