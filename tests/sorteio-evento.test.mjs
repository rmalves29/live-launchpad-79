// Sorteio de eventos (Live > Sorteios): regras de tela. Quem sorteia é o servidor (ver sorteio-evento-sql.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  identificacao, telefoneMascarado, telefoneCompleto, tipoDoEvento,
  participanteDaLinha, linhaDeParada, progressoGiro, DURACAO_GIRO_MS, LINHAS_POR_SEGUNDO_ESPERA,
} from '../src/lib/sorteio-evento.ts';

const ana = { chave: '3199887766', phone: '5531999887766', instagram: 'ana.loja', tiktok: null };
const bia = { chave: '1188776655', phone: '11988776655', instagram: null, tiktok: null };

test('Live mostra o @ do Instagram; sem @, o telefone', () => {
  assert.equal(identificacao(ana, 'live', false), '@ana.loja');
  assert.equal(identificacao(bia, 'live', false), '(11) 98877-6655');
});

test('Bazar mostra o telefone, mesmo quando a cliente tem @', () => {
  assert.equal(identificacao(ana, 'bazar', false), '(31) 99988-7766');
});

test('telefone mascarado para transmissão esconde o meio; no administrativo fica completo', () => {
  assert.equal(telefoneMascarado('5531999887766'), '(31) *****-7766');
  assert.equal(identificacao(bia, 'live', true), '(11) *****-6655');
  assert.equal(identificacao(ana, 'bazar', true), '(31) *****-7766');
  assert.equal(telefoneCompleto('5531999887766'), '(31) 99988-7766');
  assert.ok(!telefoneMascarado('5531999887766').includes('9998'));
});

test('a roleta para exatamente no ganhador do servidor e só mostra participantes reais', () => {
  const parada = linhaDeParada(7.3);
  assert.ok(Number.isInteger(parada) && parada > 7.3);
  assert.equal(participanteDaLinha([ana, bia], parada, parada, bia), bia);
  assert.equal(participanteDaLinha([ana], parada, parada, bia), bia, 'mesmo que o ganhador não esteja na lista da tela');
  for (let k = -5; k < parada + 5; k++) {
    const p = participanteDaLinha([ana, bia], k, parada, bia);
    assert.ok(p === ana || p === bia);
  }
  assert.equal(progressoGiro(1), 1);
  assert.equal(progressoGiro(0), 0);
});

test('antes de iniciar passa 1 nome por segundo; o giro dura 12 segundos', () => {
  assert.equal(LINHAS_POR_SEGUNDO_ESPERA, 1);
  assert.equal(DURACAO_GIRO_MS, 12000);
});

test('o giro acelera no começo e desacelera aos poucos até parar', () => {
  const passo = (t) => progressoGiro(t + 0.02) - progressoGiro(t);
  assert.ok(passo(0.04) > passo(0), 'acelera no início');
  let anterior = passo(0.14);
  for (let t = 0.2; t < 0.98; t += 0.06) {
    const agora = passo(t);
    assert.ok(agora > 0, 'nunca volta');
    assert.ok(agora < anterior, 'vai desacelerando');
    anterior = agora;
  }
  assert.ok(passo(0.97) < passo(0.14) / 20, 'chega quase parando');
});

test('tipo do evento: só BAZAR é bazar', () => {
  assert.equal(tipoDoEvento('BAZAR'), 'bazar');
  assert.equal(tipoDoEvento('INSTAGRAM_LIVE'), 'live');
  assert.equal(tipoDoEvento('LIVE'), 'live');
});
