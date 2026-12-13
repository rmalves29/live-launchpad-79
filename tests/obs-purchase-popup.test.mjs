import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buyerName, buyerPlace, purchasePopup, readPurchasePopup, overlayUrl, readOverlayHash, clampSeconds } from '../src/lib/obs-purchase-popup.ts';
import { ObsClient, OBS_EVENTS_GENERAL } from '../src/lib/obs-websocket.ts';

test('nome: primeiro nome + inicial do último sobrenome, sem partículas', () => {
  assert.equal(buyerName('maria das dores silva'), 'Maria S.');
  assert.equal(buyerName('MARIA DIAS'), 'Maria D.');
  assert.equal(buyerName('Ana'), 'Ana');
  assert.equal(buyerName('Joana de'), 'Joana');
  assert.equal(buyerName('', '@@cliente.top'), '@cliente.top');
  assert.equal(buyerName(null, ''), 'Cliente');
});

test('cidade/UF', () => {
  assert.equal(buyerPlace('cascavel', 'pr'), 'Cascavel/PR');
  assert.equal(buyerPlace('SÃO JOSÉ DOS CAMPOS', 'SP'), 'São José dos Campos/SP');
  assert.equal(buyerPlace('', 'MG'), 'MG');
  assert.equal(buyerPlace(null, null), '');
});

test('aviso montado e lido de volta; outros eventos ignorados', () => {
  const p = purchasePopup({ name: 'Maria Dias', city: 'Cascavel', state: 'PR', product: 'Kit Anel', image: 'https://x/y.jpg', seconds: 99 });
  assert.deepEqual(p, { kind: 'cartzy_compra', nome: 'Maria D.', local: 'Cascavel/PR', produto: 'Kit Anel', imagem: 'https://x/y.jpg', segundos: 30 });
  assert.deepEqual(readPurchasePopup(p), p);
  assert.equal(readPurchasePopup({ kind: 'outra_coisa', produto: 'x' }), null);
  assert.equal(readPurchasePopup(null), null);
  assert.equal(readPurchasePopup({ ...p, imagem: 'javascript:alert(1)' }).imagem, '');
  assert.equal(clampSeconds('abc'), 6);
  assert.equal(clampSeconds(1), 3);
});

test('endereço do OBS: senha só depois do #', () => {
  const url = overlayUrl('https://app.cartzy.com.br/', { host: 'localhost', port: 4455, password: 'a b&c' });
  assert.equal(url, 'https://app.cartzy.com.br/obs/popup-compra#senha=a+b%26c');
  assert.deepEqual(readOverlayHash(new URL(url).hash), { host: 'localhost', port: 4455, password: 'a b&c', demo: false });
  assert.equal(overlayUrl('https://a.com', { host: 'localhost', port: 4455, password: '' }), 'https://a.com/obs/popup-compra');
  assert.deepEqual(readOverlayHash('#host=192.168.0.2&port=4460&demo=1'), { host: '192.168.0.2', port: 4460, password: '', demo: true });
});

// WebSocket falso que faz o papel do OBS
function fakeObs(log) {
  return class {
    constructor() { this.readyState = 1; setTimeout(() => this.onmessage?.({ data: JSON.stringify({ op: 0, d: {} }) }), 0); }
    send(raw) {
      const m = JSON.parse(raw); log.push(m);
      if (m.op === 1) setTimeout(() => this.onmessage?.({ data: JSON.stringify({ op: 2, d: {} }) }), 0);
      if (m.op === 6) {
        const reply = (data) => setTimeout(() => this.onmessage?.({ data: JSON.stringify({ op: 7, d: { requestId: m.d.requestId, requestStatus: { result: true, code: 100 }, responseData: data } }) }), 0);
        if (m.d.requestType === 'GetVersion') reply({ obsVersion: '30.1.2' });
        else if (m.d.requestType === 'BroadcastCustomEvent') {
          reply({});
          setTimeout(() => this.onmessage?.({ data: JSON.stringify({ op: 5, d: { eventType: 'CustomEvent', eventIntent: 1, eventData: m.d.requestData.eventData } }) }), 0);
        }
      }
    }
    close() {}
  };
}

test('painel envia BroadcastCustomEvent e a página (assinando General) recebe o card', async () => {
  const log = [];
  const c = new ObsClient(fakeObs(log));
  const got = [];
  c.onEvent = (t, d) => got.push([t, readPurchasePopup(d)]);
  await c.connect('ws://localhost:4455', '', 2000, OBS_EVENTS_GENERAL);
  assert.equal(log[0].d.eventSubscriptions, 1);
  const p = purchasePopup({ name: 'Maria Dias', product: 'Kit' });
  await c.broadcast({ ...p });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(log.find((m) => m.op === 6 && m.d.requestType === 'BroadcastCustomEvent').d.requestData.eventData.nome, 'Maria D.');
  assert.deepEqual(got, [['CustomEvent', p]]);
  c.close();
});

test('sem assinatura de eventos continua pedindo 0 (painel não recebe eventos à toa)', async () => {
  const log = [];
  const c = new ObsClient(fakeObs(log));
  await c.connect('ws://localhost:4455', '', 2000);
  assert.equal(log[0].d.eventSubscriptions, 0);
  c.close();
});
