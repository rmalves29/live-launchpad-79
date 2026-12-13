/**
 * instagram-oauth-url — monta o link de autorização do Instagram para a loja conectar a sua conta.
 *
 * Quem chama: a tela de integrações (botão de conectar Instagram), enviando o código da loja.
 * Devolve o link do Instagram com as permissões básicas, de mensagens e de comentários; o código da loja vai
 * no parâmetro "state" e volta para a função instagram-auth-callback depois da autorização.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

// Cabeçalhos CORS (permite chamada a partir do navegador).
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// ===== Seção: Entrada da função =====
serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { tenantId } = await req.json();
    if (!tenantId) {
      return new Response(
        JSON.stringify({ error: 'tenant_id é obrigatório' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Id do app do Instagram e endereço de volta (fixo, do projeto Supabase de produção)
    const IG_APP_ID = Deno.env.get('INSTAGRAM_APP_ID');
    const REDIRECT_URI = 'https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/instagram-auth-callback';

    if (!IG_APP_ID) {
      return new Response(
        JSON.stringify({ error: 'INSTAGRAM_APP_ID não configurado' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Permissões pedidas à conta da loja
    const scopes = [
      'instagram_business_basic',
      'instagram_business_manage_messages',
      'instagram_business_manage_comments'
    ].join(',');

    const oauthUrl = `https://www.instagram.com/oauth/authorize?client_id=${IG_APP_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&scope=${scopes}&state=${tenantId}&response_type=code`;

    return new Response(
      JSON.stringify({ url: oauthUrl }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('[Instagram OAuth URL] Erro:', error);
    return new Response(
      JSON.stringify({ error: 'Erro interno' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
