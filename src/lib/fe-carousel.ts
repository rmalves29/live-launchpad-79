// Regras do carrossel de produtos do Fluxo de Envio (só UazAPI).
// Formato salvo em fe_messages.carousel_cards e enviado para fe-send-message.

export const CAROUSEL_MIN_CARDS = 2;
export const CAROUSEL_MAX_CARDS = 10;
export const CAROUSEL_LIMITS = { title: 60, description: 100, button_text: 20 } as const;
export const CAROUSEL_DEFAULT_BUTTON = 'Comprar';

export interface CarouselCard {
  title: string;
  description: string;
  button_text: string;
  image_url: string;
  product_url: string;
  /** Preenchido quando o cartão veio do catálogo; cartão manual fica sem. */
  product_id?: number | null;
}

export interface CarouselProduct {
  id: number;
  name: string;
  price: number | string | null;
  promotional_price?: number | string | null;
  image_url?: string | null;
}

export const emptyCarouselCard = (): CarouselCard => ({
  title: '', description: '', button_text: CAROUSEL_DEFAULT_BUTTON, image_url: '', product_url: '', product_id: null,
});

const brl = (n: number) => `R$ ${n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

/** Preço que vale para a cliente: o promocional quando existe, senão o normal. */
export function carouselProductPrice(p: Pick<CarouselProduct, 'price' | 'promotional_price'>): number {
  const promo = Number(p.promotional_price);
  if (p.promotional_price != null && p.promotional_price !== '' && Number.isFinite(promo) && promo > 0) return promo;
  return Number(p.price) || 0;
}

/** Cartão já preenchido a partir de um produto do catálogo. O link do produto fica para o lojista informar. */
export function cardFromProduct(p: CarouselProduct): CarouselCard {
  return {
    title: (p.name || '').trim().slice(0, CAROUSEL_LIMITS.title),
    description: brl(carouselProductPrice(p)).slice(0, CAROUSEL_LIMITS.description),
    button_text: CAROUSEL_DEFAULT_BUTTON,
    image_url: (p.image_url || '').trim(),
    product_url: '',
    product_id: p.id,
  };
}

export function isHttpsUrl(value: string | null | undefined): boolean {
  const v = (value || '').trim();
  if (!/^https:\/\//i.test(v) || /\s/.test(v)) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname.includes('.');
  } catch {
    return false;
  }
}

/** Remove espaços sobrando; é o que vai para o banco e para o envio. */
export function cleanCarouselCards(cards: CarouselCard[]): CarouselCard[] {
  return cards.map((c) => ({
    title: (c.title || '').trim(),
    description: (c.description || '').trim(),
    button_text: (c.button_text || '').trim(),
    image_url: (c.image_url || '').trim(),
    product_url: (c.product_url || '').trim(),
    product_id: c.product_id ?? null,
  }));
}

/** Lê o que está salvo no banco, tolerando valores antigos ou incompletos. */
export function parseCarouselCards(raw: unknown): CarouselCard[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((c) => c && typeof c === 'object').map((c: any) => ({
    title: String(c.title ?? ''),
    description: String(c.description ?? ''),
    button_text: String(c.button_text ?? ''),
    image_url: String(c.image_url ?? ''),
    product_url: String(c.product_url ?? ''),
    product_id: c.product_id ?? null,
  }));
}

/** Retorna a mensagem de erro (ou null se o carrossel pode ser enviado). */
export function validateCarousel(cards: CarouselCard[]): string | null {
  if (cards.length < CAROUSEL_MIN_CARDS) return `O carrossel precisa de pelo menos ${CAROUSEL_MIN_CARDS} cartões`;
  if (cards.length > CAROUSEL_MAX_CARDS) return `O carrossel aceita no máximo ${CAROUSEL_MAX_CARDS} cartões`;
  const clean = cleanCarouselCards(cards);
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    const label = `Cartão ${i + 1}`;
    if (!c.title) return `${label}: escreva o título`;
    if (c.title.length > CAROUSEL_LIMITS.title) return `${label}: o título passa de ${CAROUSEL_LIMITS.title} caracteres`;
    if (!c.description) return `${label}: escreva a descrição`;
    if (c.description.length > CAROUSEL_LIMITS.description) return `${label}: a descrição passa de ${CAROUSEL_LIMITS.description} caracteres`;
    if (!c.button_text) return `${label}: escreva o texto do botão`;
    if (c.button_text.length > CAROUSEL_LIMITS.button_text) return `${label}: o texto do botão passa de ${CAROUSEL_LIMITS.button_text} caracteres`;
    if (!c.image_url) return `${label}: informe o link da imagem`;
    if (!isHttpsUrl(c.image_url)) return `${label}: o link da imagem precisa começar com https://`;
    if (!c.product_url) return `${label}: informe o link do produto`;
    if (!isHttpsUrl(c.product_url)) return `${label}: o link do produto precisa começar com https://`;
  }
  return null;
}
