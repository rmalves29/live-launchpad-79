/**
 * Testes (bun test) da mensagem com botão do Fluxo de Envio (fe-carousel.ts):
 * validação do texto/botão/link e montagem do cartão.
 */
import { describe, it, expect } from 'bun:test';

import { buildButtonCard, validateButtonMessage } from './fe-carousel';
describe('mensagem com botão', () => {
  it('aceita CTA escrito na hora', () => {
    expect(validateButtonMessage('Chegou novidade', 'Quero o meu', 'https://loja.com/p/1')).toBeNull();
  });
  it('recusa botão vazio, longo, com | ou link sem https', () => {
    expect(validateButtonMessage('Oi', '', 'https://loja.com')).toMatch(/texto do botão/);
    expect(validateButtonMessage('Oi', 'x'.repeat(21), 'https://loja.com')).toMatch(/passa de 20/);
    expect(validateButtonMessage('Oi', 'A|B', 'https://loja.com')).toMatch(/\|/);
    expect(validateButtonMessage('Oi', 'Comprar', 'http://loja.com')).toMatch(/https/);
    expect(validateButtonMessage('', 'Comprar', 'https://loja.com')).toMatch(/mensagem/);
  });
  it('monta o cartão com texto e link limpos', () => {
    expect(buildButtonCard(' Garantir ', ' https://a.com/x ', '')).toMatchObject({ button_text: 'Garantir', product_url: 'https://a.com/x', image_url: '' });
  });
});
