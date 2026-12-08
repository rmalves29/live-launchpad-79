import { describe, expect, test } from 'bun:test';
import { cardFromProduct, cleanCarouselCards, isHttpsUrl, validateCarousel, type CarouselCard } from './fe-carousel';

const card = (over: Partial<CarouselCard> = {}): CarouselCard => ({
  title: 'Brinco Surpresa',
  description: 'R$ 49,90',
  button_text: 'Comprar',
  image_url: 'https://loja.exemplo.com/brinco.jpg',
  product_url: 'https://loja.exemplo.com/brinco',
  ...over,
});
const many = (n: number) => Array.from({ length: n }, () => card());

describe('carrossel: cartão a partir do produto', () => {
  test('usa o preço promocional quando existe', () => {
    const c = cardFromProduct({ id: 7, name: 'Brinco Surpresa', price: 69.9, promotional_price: 49.9, image_url: 'https://x.com/a.jpg' });
    expect(c.description).toBe('R$ 49,90');
    expect(c.title).toBe('Brinco Surpresa');
    expect(c.image_url).toBe('https://x.com/a.jpg');
    expect(c.product_id).toBe(7);
  });

  test('sem promocional usa o preço normal', () => {
    expect(cardFromProduct({ id: 1, name: 'Anel', price: 1234.5, promotional_price: null }).description).toBe('R$ 1.234,50');
    expect(cardFromProduct({ id: 1, name: 'Anel', price: 30, promotional_price: 0 }).description).toBe('R$ 30,00');
  });

  test('o link do produto fica vazio para o lojista informar e o título cabe em 60', () => {
    const c = cardFromProduct({ id: 1, name: 'x'.repeat(90), price: 10 });
    expect(c.product_url).toBe('');
    expect(c.title.length).toBe(60);
  });
});

describe('carrossel: validação antes de enviar', () => {
  test('aceita de 2 a 10 cartões', () => {
    expect(validateCarousel(many(2))).toBeNull();
    expect(validateCarousel(many(10))).toBeNull();
  });

  test('recusa 1 cartão e 11 cartões', () => {
    expect(validateCarousel(many(1))).toContain('pelo menos 2');
    expect(validateCarousel(many(11))).toContain('no máximo 10');
  });

  test('recusa textos acima do limite: título 60, descrição 100, botão 20', () => {
    expect(validateCarousel([card(), card({ title: 'a'.repeat(61) })])).toContain('Cartão 2: o título');
    expect(validateCarousel([card(), card({ description: 'a'.repeat(101) })])).toContain('a descrição');
    expect(validateCarousel([card(), card({ button_text: 'a'.repeat(21) })])).toContain('o texto do botão');
    expect(validateCarousel([card({ title: 'a'.repeat(60), description: 'a'.repeat(100), button_text: 'a'.repeat(20) }), card()])).toBeNull();
  });

  test('exige todos os campos preenchidos', () => {
    expect(validateCarousel([card({ title: '  ' }), card()])).toContain('Cartão 1: escreva o título');
    expect(validateCarousel([card({ product_url: '' }), card()])).toContain('informe o link do produto');
    expect(validateCarousel([card({ image_url: '' }), card()])).toContain('informe o link da imagem');
  });

  test('links só em https', () => {
    expect(validateCarousel([card({ product_url: 'http://loja.exemplo.com/p' }), card()])).toContain('link do produto precisa começar com https://');
    expect(validateCarousel([card({ image_url: 'loja.exemplo.com/a.jpg' }), card()])).toContain('link da imagem precisa começar com https://');
    expect(isHttpsUrl('https://loja.exemplo.com/p?x=1')).toBe(true);
    expect(isHttpsUrl('https://sem espaco.com')).toBe(false);
    expect(isHttpsUrl('https://')).toBe(false);
  });

  test('o que é salvo vai sem espaços sobrando', () => {
    expect(cleanCarouselCards([card({ title: ' Anel ', product_url: ' https://a.com/p ' })])[0]).toMatchObject({ title: 'Anel', product_url: 'https://a.com/p' });
  });
});
