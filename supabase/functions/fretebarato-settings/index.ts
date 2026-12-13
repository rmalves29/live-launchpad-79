/**
 * fretebarato-settings — configurações da integração Frete Barato da loja (ler, salvar, ligar/desligar).
 * Quem chama: tela de integração Frete Barato (FreteBaratoIntegration). Toda a lógica fica em
 * _shared/fretebarato-settings-handler.ts (confere se quem chama é da loja; tabela shipping_integrations).
 * Este arquivo só liga o handler ao servidor com o cliente do banco (chave de serviço).
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleFreteBaratoSettings } from '../_shared/fretebarato-settings-handler.ts';

Deno.serve((req) => handleFreteBaratoSettings(req, createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)));
