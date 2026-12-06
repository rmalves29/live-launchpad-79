// Run with Node 24+: node --test tests/olist-map.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addressDiffers, buildParcelas, cleanPayMap, cleanShipMap, formaRecebimentoFor, freightKey, parseFreightNote, pickTransportador, productBody, serviceName, totalsAdjust,
} from '../supabase/functions/_shared/olist-map.ts';

const formas = [
  { id: 10, nome: 'Correios', formasFrete: [{ id: 101, nome: 'PAC', codigoExterno: '1' }, { id: 102, nome: 'SEDEX', codigoExterno: '2' }] },
  { id: 20, nome: 'Jadlog', formasFrete: [{ id: 201, nome: '.Package', codigoExterno: '3' }] },
];
const order = (note, provider = 'melhor_envio', sid = null) => ({ observation: `Nota\n[FRETE] ${note}`, shipping_provider: provider, shipping_service_id: sid });

test('lê o frete da observação e o nome do serviço', () => {
  assert.deepEqual(parseFreightNote('x\n[FRETE] Correios - PAC | R$ 12,50'), { nome: 'Correios - PAC', valor: 12.5 });
  assert.deepEqual(parseFreightNote('[FRETE] Correios - SEDEX | R$ 1.234,56'), { nome: 'Correios - SEDEX', valor: 1234.56 });
  assert.deepEqual(parseFreightNote('sem frete'), { nome: '', valor: 0 });
  assert.equal(serviceName('Correios - Frete grátis · PAC'), 'PAC');
  assert.equal(serviceName('Frete grátis · SEDEX'), 'SEDEX');
  assert.equal(freightKey('melhor_envio', 'Correios - PAC'), 'melhor_envio|pac');
  assert.equal(freightKey(null, 'Retirada na loja'), 'loja|retirada na loja');
});

test('transportador: ligação do painel vence o nome', () => {
  const map = cleanShipMap([{ key: 'melhor_envio|pac', forma_envio_id: 20, forma_frete_id: 201 }]);
  assert.deepEqual(pickTransportador(order('Correios - PAC | R$ 10,00'), map, formas, null), { formaEnvio: { id: 20 }, formaFrete: { id: 201 }, fretePorConta: 'R', via: 'ligacao' });
});

test('transportador: sem ligação acha pelo nome (com acento/caixa) ou pelo código externo; frete grátis também', () => {
  assert.equal(pickTransportador(order('Correios - sedex | R$ 20,00'), [], formas, null).formaFrete.id, 102);
  assert.equal(pickTransportador(order('Correios - Frete grátis · PAC | R$ 0,00'), [], formas, null).formaFrete.id, 101);
  assert.equal(pickTransportador(order('Transportadora X - Expresso | R$ 9,00', 'melhor_envio', 3), [], formas, null).formaFrete.id, 201);
});

test('transportador: cai na padrão e, sem padrão, não manda nada', () => {
  assert.deepEqual(pickTransportador(order('Loggi - Express | R$ 9,00'), [], formas, { forma_envio_id: 10, forma_frete_id: null }), { formaEnvio: { id: 10 }, fretePorConta: 'R', via: 'padrao' });
  assert.equal(pickTransportador(order('Loggi - Express | R$ 9,00'), [], formas, null), null);
  assert.equal(pickTransportador({ observation: 'sem frete' }, [], formas, { forma_envio_id: 10 }), null);
});

test('mapa de frete inválido é descartado', () => {
  assert.equal(cleanShipMap([{ key: '', forma_envio_id: 1 }, { key: 'a', forma_envio_id: 0 }, { key: 'b', forma_envio_id: 2, forma_frete_id: 'x' }]).length, 0);
});

test('pagamento: forma por meio, account_money = Pix, cai em "outros"', () => {
  const m = cleanPayMap({ pix: '5', credit_card: 7, other: 9, boleto: 'x' });
  assert.deepEqual(m, { pix: 5, credit_card: 7, other: 9 });
  assert.equal(formaRecebimentoFor('pix', m), 5);
  assert.equal(formaRecebimentoFor('account_money', m), 5);
  assert.equal(formaRecebimentoFor('boleto', m), 9);
  assert.equal(formaRecebimentoFor('pay_on_pickup', m), 9);
  assert.equal(formaRecebimentoFor('pix', {}), null);
});

test('parcelas somam o total exato, a cada 30 dias', () => {
  const p = buildParcelas(100, 3, '2026-11-28', 7);
  assert.deepEqual(p.map((x) => x.valor), [33.33, 33.33, 33.34]);
  assert.deepEqual(p.map((x) => x.data), ['2026-11-28', '2026-12-28', '2027-01-27']);
  assert.equal(p[0].formaRecebimento.id, 7);
  assert.equal(buildParcelas(50, null, '2026-11-28', 1).length, 1);
});

test('total no Olist = valor pago (cupom + Pix viram desconto; diferença para cima vira outras despesas)', () => {
  assert.deepEqual(totalsAdjust(200, 15, 190.25), { desconto: 24.75, outras: 0 });
  assert.deepEqual(totalsAdjust(100, 0, 100), { desconto: 0, outras: 0 });
  assert.deepEqual(totalsAdjust(100, 10, 112), { desconto: 0, outras: 2 });
});

test('endereço: só atualiza quando muda', () => {
  const tiny = { endereco: { cep: '30110-000', numero: '10', endereco: 'Rua A', complemento: '' } };
  assert.equal(addressDiffers(tiny, { cep: '30110000', numero: '10', endereco: 'rua a', complemento: '' }), false);
  assert.equal(addressDiffers(tiny, { cep: '30110000', numero: '12', endereco: 'Rua A', complemento: '' }), true);
  assert.equal(addressDiffers(tiny, { cep: '', numero: '1', endereco: 'x' }), false);
});

test('produto para o Olist: código, variação no nome, preço promocional e sem estoque inicial', () => {
  const b = productBody({ code: 'BR01-AZ', name: 'Brinco Gota', color: 'Azul', size: '', price: 59.9, promotional_price: 49.9, image_url: 'https://x/y.jpg' }, 'Brinco Gota');
  assert.equal(b.sku, 'BR01-AZ');
  assert.equal(b.descricao, 'Brinco Gota - Azul');
  assert.deepEqual(b.precos, { preco: 59.9, precoPromocional: 49.9 });
  assert.deepEqual(b.estoque, { controlar: true });
  assert.equal(b.tipo, 'S');
  assert.deepEqual(b.anexos, [{ url: 'https://x/y.jpg', externo: true }]);
  assert.equal(productBody({ code: '', name: 'X' }), null);
  assert.equal(productBody({ sku_erp: 'E1', code: 'C1', name: 'X', price: 10, promotional_price: 12, image_url: 'http://inseguro' }).sku, 'E1');
  assert.equal(productBody({ code: 'C1', name: 'X', price: 10, promotional_price: 12 }).precos.precoPromocional, undefined);
});
