/**
 * Testes (bun test) das regras de venda pelo Instagram (supabase/functions/_shared/instagram-sales.ts):
 * leitura do código no comentário, quem é ignorado, quando post/live aceita o código e a mensagem do link.
 */
import { describe, expect, it } from 'bun:test';
import {
  DEFAULT_SETTINGS,
  firstProductEntry,
  isIgnoredCommenter,
  liveAcceptsProduct,
  postAcceptsCode,
  renderPaymentLinkMessage,
} from '../../supabase/functions/_shared/instagram-sales';

describe('instagram-sales', () => {
  it('lê o código pelo parser compartilhado', () => {
    expect(firstProductEntry('quero C123 x2')).toEqual({ normalized: 'C123', qty: 2 });
    expect(firstProductEntry('2xc370/24')).toEqual({ normalized: 'C370/24', qty: 2 });
    expect(firstProductEntry('linda!')).toBeNull();
  });

  it('ignora dono e lista de @', () => {
    const s = { ...DEFAULT_SETTINGS, ignored_usernames: ['@Loja.Teste'] };
    expect(isIgnoredCommenter('qualquer', true, s)).toBe(true);
    expect(isIgnoredCommenter('loja.teste', false, s)).toBe(true);
    expect(isIgnoredCommenter('cliente', false, s)).toBe(false);
  });

  it('post: ativo, prazo e códigos aceitos', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    expect(postAcceptsCode(null, 'C1', now)).toBe(false);
    expect(postAcceptsCode({ media_id: 'm', accepted_codes: null, ends_at: null, is_active: true }, 'C1', now)).toBe(true);
    expect(postAcceptsCode({ media_id: 'm', accepted_codes: ['c1'], ends_at: null, is_active: true }, 'C1', now)).toBe(true);
    expect(postAcceptsCode({ media_id: 'm', accepted_codes: ['C2'], ends_at: null, is_active: true }, 'C1', now)).toBe(false);
    expect(postAcceptsCode({ media_id: 'm', accepted_codes: null, ends_at: '2026-12-09T00:00:00Z', is_active: true }, 'C1', now)).toBe(false);
    expect(postAcceptsCode({ media_id: 'm', accepted_codes: null, ends_at: null, is_active: false }, 'C1', now)).toBe(false);
  });

  it('live: só produto em tela x todos os códigos', () => {
    const session = { id: 's', live_mode: 'on_screen' as const, showing_product_id: 10, media_id: null };
    expect(liveAcceptsProduct(session, DEFAULT_SETTINGS, 10)).toBe(true);
    expect(liveAcceptsProduct(session, DEFAULT_SETTINGS, 11)).toBe(false);
    expect(liveAcceptsProduct({ ...session, live_mode: 'all_codes' }, DEFAULT_SETTINGS, 11)).toBe(true);
    expect(liveAcceptsProduct(null, DEFAULT_SETTINGS, 11)).toBe(false);
    expect(liveAcceptsProduct(null, { ...DEFAULT_SETTINGS, live_mode: 'all_codes' }, 11)).toBe(true);
  });

  it('monta a mensagem do link', () => {
    const msg = renderPaymentLinkMessage({ name: 'Ana Souza', items: [{ qty: 2, product_name: 'Brinco', unit_price: 50 }], total: 100, checkoutUrl: 'https://x/checkout', reservationMinutes: 15 });
    expect(msg).toContain('Oi, Ana!');
    expect(msg).toContain('2x Brinco — R$ 100,00');
    expect(msg).toContain('15 minutos');
  });
});
