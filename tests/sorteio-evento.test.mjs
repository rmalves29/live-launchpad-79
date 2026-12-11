// Sorteio de eventos (Live > Sorteios): regras de tela. Quem sorteia é o servidor (ver sorteio-evento-sql.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  identificacao, telefoneMascarado, telefoneCompleto, montarFita, LINHA_GANHADOR,
  duracaoGiroMs, deslocamentoFita, tipoDoEvento,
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

test('a fita para exatamente no ganhador e só tem participantes reais', () => {
  const fita = montarFita([ana, bia], bia);
  assert.equal(fita[LINHA_GANHADOR], bia);
  assert.ok(fita.every((p) => p === ana || p === bia));
  assert.equal(deslocamentoFita(1, 64), LINHA_GANHADOR * 64);
  assert.equal(deslocamentoFita(0, 64), 0);
  assert.ok(deslocamentoFita(0.5, 64) > LINHA_GANHADOR * 64 * 0.5, 'começa rápido e desacelera');
});

test('o giro dura entre 5 e 8 segundos', () => {
  assert.equal(duracaoGiroMs(0), 5000);
  assert.equal(duracaoGiroMs(1), 8000);
  assert.equal(duracaoGiroMs(5), 8000);
});

test('tipo do evento: só BAZAR é bazar', () => {
  assert.equal(tipoDoEvento('BAZAR'), 'bazar');
  assert.equal(tipoDoEvento('INSTAGRAM_LIVE'), 'live');
  assert.equal(tipoDoEvento('LIVE'), 'live');
});
