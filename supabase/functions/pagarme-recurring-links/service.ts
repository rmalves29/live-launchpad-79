/**
 * Regras e chamadas da Pagar.me usadas por pagarme-recurring-links (separadas para poderem ser testadas em service_test.ts).
 * Contém: validação do corpo da requisição, regra de permissão, montagem do plano e do link, e a chamada à API.
 */
import { z } from 'npm:zod@3.23.8';

/** Formato aceito do corpo, por ação: list, create (nome, preço com até 2 casas, ciclos padrão 12), inspect e deactivate. */
export const RequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({
    action: z.literal('create'),
    name: z.string().trim().min(1).max(255),
    price: z.number().finite().positive().max(9999999999.99)
      .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.0001, 'Use no máximo duas casas decimais'),
    cycles: z.number().int().positive().max(2147483647).default(12),
  }),
  z.object({
    action: z.literal('inspect'),
    plan_id: z.string().trim().min(1).max(255),
    link_id: z.string().trim().min(1).max(255).optional(),
  }),
  z.object({
    action: z.literal('deactivate'),
    link_id: z.string().trim().min(1).max(255),
  }),
]);

/** Devolve 200 se o papel for super_admin, senão 403. */
export function roleStatus(role: unknown) {
  return role === 'super_admin' ? 200 : 403;
}

/** Monta o plano mensal pré-pago no cartão (1 parcela), com o preço convertido para centavos e o número de ciclos. */
export function planPayload(name: string, price: number, cycles: number) {
  return {
    name, currency: 'BRL', interval: 'month', interval_count: 1,
    billing_type: 'prepaid', payment_methods: ['credit_card'], installments: [1], cycles,
    items: [{ name, quantity: 1, cycles, pricing_scheme: { scheme_type: 'unit', price: Math.round(price * 100) } }],
  };
}

/** Monta o link de pagamento do tipo assinatura, ligado ao plano informado, só cartão e com captura imediata. */
export function linkPayload(name: string, price: number, planId: string) {
  return {
    type: 'subscription', name, is_building: false,
    payment_settings: {
      accepted_payment_methods: ['credit_card'],
      credit_card_settings: { operation_type: 'auth_and_capture' },
    },
    cart_settings: { recurrences: [{ plan_id: planId, start_in: 1 }] },
  };
}

/** Tipo da função que faz a requisição (permite trocar o fetch nos testes). */
export type PagarmeFetcher = (url: string, options: RequestInit) => Promise<Response>;

/**
 * Chama a API v5 da Pagar.me (GET sem corpo; POST/PATCH com JSON) com autenticação Basic e User-Agent do Cartzy.
 * Devolve { ok, status, body }, com body em JSON quando possível (ou o texto cru).
 */
export async function requestPagarme(path: string, payload: unknown, apiKey: string, fetcher: PagarmeFetcher = fetch, method: 'GET' | 'POST' | 'PATCH' = 'POST') {
  const response = await fetcher(`https://api.pagar.me/core/v5${path}`, {
    method,
    headers: { Authorization: `Basic ${btoa(`${apiKey}:`)}`, 'Content-Type': 'application/json', 'User-Agent': 'cartzy/1.0' },
    body: method === 'GET' ? undefined : JSON.stringify(payload ?? {}),
  });
  const raw = await response.text();
  let body;
  try { body = JSON.parse(raw); } catch { body = raw; }
  return { ok: response.ok, status: response.status, body };
}