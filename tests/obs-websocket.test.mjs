// Run with Node 24+: node --test tests/obs-websocket.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ObsClient, OBS_UNREACHABLE, obsHostProblem, obsUrl } from '../src/lib/obs-websocket.ts';

// WebSocket falso: cada teste diz como o "OBS" reage
function fakeWS(script) {
  return class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; FakeWS.last = this; queueMicrotask(() => script(this)); }
    send(m) { this.sent.push(JSON.parse(m)); if (this.onSend) this.onSend(JSON.parse(m)); }
    close() { if (this.readyState === 3) return; this.readyState = 3; setTimeout(() => this.onclose?.({ code: 1006 }), 0); }
  };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

test('OBS fora do ar: mostra o motivo real e ele não é trocado por "conexão encerrada"', async () => {
  const c = new ObsClient(fakeWS((ws) => { ws.onerror?.(); ws.readyState = 3; setTimeout(() => ws.onclose?.({ code: 1006 }), 0); }));
  let closedReason = null;
  c.onClose = (r) => { closedReason = r; };
  await assert.rejects(c.connect('ws://localhost:4455', 'x', 500), (e) => e.message === OBS_UNREACHABLE);
  await tick();
  assert.equal(closedReason, null, 'onClose não pode disparar numa conexão que nunca abriu');
});

test('senha errada: OBS fecha com 4009 e a tela diz senha incorreta', async () => {
  const c = new ObsClient(fakeWS((ws) => {
    ws.readyState = 1;
    ws.onSend = () => { ws.readyState = 3; ws.onclose?.({ code: 4009 }); };
    ws.onmessage?.({ data: JSON.stringify({ op: 0, d: { authentication: { salt: 's', challenge: 'c' } } }) });
  }));
  let closedReason = null;
  c.onClose = (r) => { closedReason = r; };
  await assert.rejects(c.connect('ws://localhost:4455', 'errada', 500), /Senha do OBS incorreta/);
  await tick();
  assert.equal(closedReason, null);
});

test('tempo esgotado: mensagem de OBS sem resposta, sem ser trocada depois', async () => {
  const c = new ObsClient(fakeWS(() => {}));
  let closedReason = null;
  c.onClose = (r) => { closedReason = r; };
  await assert.rejects(c.connect('ws://localhost:4455', '', 30), /não respondeu/);
  await tick();
  assert.equal(closedReason, null);
});

test('conexão aceita: identifica, pega a versão e só avisa queda depois de conectado', async () => {
  const c = new ObsClient(fakeWS((ws) => {
    ws.readyState = 1;
    ws.onSend = (m) => {
      if (m.op === 1) ws.onmessage?.({ data: JSON.stringify({ op: 2, d: {} }) });
      if (m.op === 6) ws.onmessage?.({ data: JSON.stringify({ op: 7, d: { requestId: m.d.requestId, requestStatus: { result: true, code: 100 }, responseData: { obsVersion: '30.1.2', obsWebSocketVersion: '5.4.2' } } }) });
    };
    ws.onmessage?.({ data: JSON.stringify({ op: 0, d: {} }) });
  }));
  let closedReason = null;
  c.onClose = (r) => { closedReason = r; };
  const info = await c.connect('ws://localhost:4455', '', 500);
  assert.equal(info.obsVersion, '30.1.2');
  assert.equal(c.connected, true);
  const ws = (c).ws;
  ws.readyState = 3; ws.onclose({ code: 1001 });
  assert.equal(closedReason, 'A conexão com o OBS foi encerrada.');
});

test('endereço: link de transmissão rtmp/rtmps e http são recusados; localhost passa', () => {
  assert.match(obsHostProblem('rtmps://edgetee-upload-gig4-1.xx.fbcdn.net:443/rtmp/'), /link de transmissão/);
  assert.match(obsHostProblem('rtmp://live.instagram.com/rtmp'), /link de transmissão/);
  assert.match(obsHostProblem('https://app.cartzy.com.br'), /localhost/);
  assert.equal(obsHostProblem('localhost'), '');
  assert.equal(obsHostProblem('127.0.0.1'), '');
  assert.equal(obsUrl('localhost', 4455), 'ws://localhost:4455');
});
