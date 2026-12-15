// Cobrança em massa: quem entra na lista ao filtrar Live + data (fluxo antigo e live comentada do Instagram).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tiposDoEvento, temTelefone, montarDestinatarios, revalidarDestinatarios } from '../src/lib/cobranca-destinatarios.ts';

const norm = (p) => { let d = String(p).replace(/\D/g, ''); if (d.startsWith('55') && d.length > 11) d = d.slice(2); return d; };
const LIVE_DIA = '2026-12-14';
const pedidos = [
  { id: 1, customer_phone: '31999990001', event_type: 'LIVE', event_date: LIVE_DIA, is_paid: false, created_at: '2026-12-14T23:10:00Z' },            // fluxo antigo, pendente
  { id: 2, customer_phone: '31999990002', event_type: 'INSTAGRAM_LIVE', event_date: LIVE_DIA, is_paid: false, created_at: '2026-12-14T23:20:00Z' },  // live comentada, pendente
  { id: 3, customer_phone: '31999990003', event_type: 'INSTAGRAM_LIVE', event_date: LIVE_DIA, is_paid: true, created_at: '2026-12-14T23:30:00Z' },   // live comentada, paga
  { id: 4, customer_phone: '5531999990002', event_type: 'LIVE', event_date: LIVE_DIA, is_paid: false, created_at: '2026-12-14T23:40:00Z' },          // mesma cliente do 2, pelo painel
  { id: 5, customer_phone: '31999990005', event_type: 'INSTAGRAM_LIVE', event_date: LIVE_DIA, is_paid: false, is_cancelled: true, created_at: '2026-12-14T23:50:00Z' },
  { id: 6, customer_phone: '@maria.loja', event_type: 'INSTAGRAM_LIVE', event_date: LIVE_DIA, is_paid: false, created_at: '2026-12-14T23:55:00Z' },   // sem cadastro
  { id: 7, customer_phone: '31999990007', event_type: 'INSTAGRAM_LIVE', event_date: '2026-12-13', is_paid: false, created_at: '2026-12-13T23:00:00Z' }, // outra live
  { id: 8, customer_phone: '31999990008', event_type: 'BAZAR', event_date: LIVE_DIA, is_paid: false, created_at: '2026-12-14T15:00:00Z' },
];
// O que a consulta da tela devolve: Live + data + pendentes
const consulta = (tipos, data, pago) => pedidos.filter((p) => tipos.includes(p.event_type) && p.event_date === data && (pago === 'all' || p.is_paid === (pago === 'paid')));

test('filtro Live cobre o lançamento pelo painel e a live comentada do Instagram; Bazar e Todos seguem como eram', () => {
  assert.deepEqual(tiposDoEvento('live'), ['LIVE', 'INSTAGRAM_LIVE']);
  assert.deepEqual(tiposDoEvento('bazar'), ['BAZAR', 'MANUAL']);
  assert.equal(tiposDoEvento('all'), null);
});

test('Live + data + pendentes: entram os pendentes dos dois fluxos; pago, cancelado, outra data e bazar ficam fora', () => {
  const r = montarDestinatarios(consulta(tiposDoEvento('live'), LIVE_DIA, 'unpaid'), norm);
  assert.deepEqual(r.pedidos.map((p) => p.id), [4, 1]);
});

test('mesma cliente nos dois fluxos (telefone com e sem 55) recebe uma cobrança só, do pedido mais recente', () => {
  const r = montarDestinatarios([pedidos[1], pedidos[3]], norm);
  assert.deepEqual(r.pedidos.map((p) => p.id), [4]);
});

test('pedido da live comentada só com @ (sem telefone) não entra e é contado', () => {
  const r = montarDestinatarios(consulta(tiposDoEvento('live'), LIVE_DIA, 'unpaid'), norm);
  assert.equal(r.semTelefone, 1);
  assert.equal(temTelefone('@maria.loja'), false);
  assert.equal(temTelefone('@tiktok:maria'), false);
  assert.equal(temTelefone('31999990001'), true);
});

test('live de outra data só entra quando a data dela é escolhida', () => {
  const r = montarDestinatarios(consulta(tiposDoEvento('live'), '2026-12-13', 'unpaid'), norm);
  assert.deepEqual(r.pedidos.map((p) => p.id), [7]);
});

test('revalidação antes de disparar: quem pagou depois da live ou teve o pedido cancelado sai da lista', () => {
  const lista = [{ order_id: 4 }, { order_id: 1 }, { order_id: 9 }, { order_id: null }];
  const agora = [{ id: 4, is_paid: true, is_cancelled: false }, { id: 1, is_paid: false, is_cancelled: true }];
  const r = revalidarDestinatarios(lista, agora, 'unpaid');
  assert.deepEqual(r.manter, [{ order_id: null }]);
  assert.equal(r.pagos, 1);
  assert.equal(r.cancelados, 2); // cancelado + pedido que não existe mais
});

test('revalidação com filtro Pago ou Todos não tira quem pagou, só cancelados', () => {
  const agora = [{ id: 3, is_paid: true, is_cancelled: false }, { id: 5, is_paid: true, is_cancelled: true }];
  for (const f of ['paid', 'all']) {
    const r = revalidarDestinatarios([{ order_id: 3 }, { order_id: 5 }], agora, f);
    assert.deepEqual(r.manter, [{ order_id: 3 }]);
  }
});
