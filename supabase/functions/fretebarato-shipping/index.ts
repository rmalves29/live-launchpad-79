/**
 * fretebarato-shipping — cotação de frete pelo Frete Barato para o checkout público da loja.
 * Quem chama: o cálculo de frete do checkout (src/lib/shipping-utils.ts). Toda a lógica fica em
 * _shared/fretebarato-quote-handler.ts (limite de chamadas por loja, credenciais só no servidor; a resposta traz só preços).
 * Este arquivo só liga o handler ao servidor com o cliente do banco (chave de serviço).
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleFreteBaratoQuote } from '../_shared/fretebarato-quote-handler.ts';

Deno.serve((req) => handleFreteBaratoQuote(req, createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)));
