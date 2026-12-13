/**
 * instagram-auth-callback — volta do login do Instagram (OAuth) ao conectar a conta da loja.
 *
 * Quem chama: o Instagram, depois que a loja autoriza o app (o link de autorização é montado por instagram-oauth-url).
 * O código da loja (tenant_id) vem no parâmetro "state".
 * O que faz: troca o código por um token, tenta trocar pelo token longo (~60 dias), lê id, usuário e foto da conta,
 * grava tudo em integration_instagram (uma linha por loja) e assina os webhooks de comentários de live, comentários
 * e mensagens diretas. No fim, sempre redireciona para a tela /integracoes com sucesso ou erro na URL.
 * ATENÇÃO: o "state" é o tenant_id puro, sem assinatura ou conferência; quem montar o link com o código de outra loja liga a sua conta do Instagram a ela.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Cabeçalhos CORS (permite chamada a partir do navegador).
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// ===== Seção: Entrada da função (volta do OAuth) =====
serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');
  const errorReason = url.searchParams.get('error_reason');

  // Endereço do app (para redirecionar de volta) e credenciais do app do Instagram
  const APP_URL = (Deno.env.get('PUBLIC_APP_URL') || 'https://live-launchpad-79.lovable.app').replace(/\/+$/, '');
  const FB_APP_ID = Deno.env.get('INSTAGRAM_APP_ID');
  const FB_APP_SECRET = Deno.env.get('INSTAGRAM_APP_SECRET');
  const REDIRECT_URI = 'https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/instagram-auth-callback';

  console.log('[Instagram Callback] Received request:', { code: code ? 'present' : 'missing', state, error, errorReason });

  // Usuário negou a autorização ou o Instagram devolveu erro
  if (error) {
    console.log('[Instagram Callback] OAuth error:', error, errorReason);
    return Response.redirect(`${APP_URL}/integracoes?instagram_error=${encodeURIComponent(errorReason || error)}`);
  }

  if (!code || !state) {
    console.log('[Instagram Callback] Missing code or state');
    return Response.redirect(`${APP_URL}/integracoes?instagram_error=parametros_ausentes`);
  }

  if (!FB_APP_ID || !FB_APP_SECRET) {
    console.error('[Instagram Callback] Missing INSTAGRAM_APP_ID or INSTAGRAM_APP_SECRET');
    return Response.redirect(`${APP_URL}/integracoes?instagram_error=credenciais_nao_configuradas`);
  }

  try {
    // Troca o código recebido por um token de acesso curto
    console.log('[Instagram Callback] Exchanging code for token...');
    const tokenBody = new URLSearchParams();
    tokenBody.append('client_id', FB_APP_ID);
    tokenBody.append('client_secret', FB_APP_SECRET);
    tokenBody.append('grant_type', 'authorization_code');
    tokenBody.append('redirect_uri', REDIRECT_URI);
    tokenBody.append('code', code);

    const tokenResponse = await fetch('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenBody.toString(),
    });

    const tokenData = await tokenResponse.json();
    console.log('[Instagram Callback] Token response status:', tokenResponse.status, 'hasError:', !!tokenData.error_message);

    if (tokenData.error_message) {
      console.error('[Instagram Callback] Token error:', tokenData.error_message, tokenData.error_type);
      return Response.redirect(`${APP_URL}/integracoes?instagram_error=${encodeURIComponent(tokenData.error_message)}`);
    }

    const shortLivedToken = tokenData.access_token;
    const oauthUserId = tokenData.user_id;
    console.log('[Instagram Callback] Got short-lived token for user:', oauthUserId);

    // Tentar obter long-lived token, mas usar short-lived se falhar
    let finalToken = shortLivedToken;
    // Validade: token curto vale ~1h; o longo vale ~60 dias (expires_in em segundos).
    let tokenExpiresInSeconds = Number(tokenData.expires_in) || 3600;
    try {
      const longLivedUrl = `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${FB_APP_SECRET}&access_token=${shortLivedToken}`;
      const longLivedResponse = await fetch(longLivedUrl);
      const longLivedData = await longLivedResponse.json();

      if (longLivedData.access_token) {
        finalToken = longLivedData.access_token;
        tokenExpiresInSeconds = Number(longLivedData.expires_in) || 60 * 24 * 3600;
        console.log('[Instagram Callback] Got long-lived token successfully');
      } else {
        console.warn('[Instagram Callback] Long-lived token failed, using short-lived token:', longLivedData.error || longLivedData);
      }
    } catch (llErr) {
      console.warn('[Instagram Callback] Long-lived token request failed, using short-lived token:', llErr);
    }

    // Dados da conta (id, usuário e foto)
    let instagramUsername = '';
    let instagramAccountId = oauthUserId?.toString() || '';
    let instagramProfilePictureUrl = '';

    try {
      const meRes = await fetch(`https://graph.instagram.com/me?fields=id,username,profile_picture_url&access_token=${finalToken}`);
      const meData = await meRes.json();
      console.log('[Instagram Callback] /me response:', JSON.stringify(meData));

      if (meData?.id) {
        instagramAccountId = String(meData.id);
      }

      if (meData?.username) {
        instagramUsername = String(meData.username);
      }

      if (meData?.profile_picture_url) {
        instagramProfilePictureUrl = String(meData.profile_picture_url);
      }
    } catch (meErr) {
      console.error('[Instagram Callback] Erro ao buscar dados via /me:', meErr);
    }

    console.log('[Instagram Callback] Final account/user:', instagramAccountId || '(não obtido)');
    console.log('[Instagram Callback] Final username:', instagramUsername || '(não obtido)');
    console.log('[Instagram Callback] Profile picture:', instagramProfilePictureUrl ? 'present' : 'missing');

    // Grava (ou atualiza) a integração da loja
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    const { error: upsertError } = await supabase
      .from('integration_instagram')
      .upsert({
        tenant_id: state,
        instagram_account_id: instagramAccountId || (oauthUserId ? String(oauthUserId) : null),
        access_token: finalToken,
        token_expires_at: new Date(Date.now() + tokenExpiresInSeconds * 1000).toISOString(),
        token_refreshed_at: new Date().toISOString(),
        token_last_error: null,
        instagram_username: instagramUsername || null,
        profile_picture_url: instagramProfilePictureUrl || null,
        is_active: true,
        environment: 'production',
        updated_at: new Date().toISOString(),
      }, {
        onConflict: 'tenant_id'
      });

    if (upsertError) {
      console.error('[Instagram Callback] Upsert error:', upsertError);
      return Response.redirect(`${APP_URL}/integracoes?instagram_error=${encodeURIComponent(upsertError.message)}`);
    }

    // Assina os webhooks (comentários de live, comentários e DMs) para esta conta.
    // Sem isso a Meta não entrega eventos e os pedidos não são criados.
    try {
      const subFields = 'comments,live_comments,messages,message_reactions';
      const subRes = await fetch(
        `https://graph.instagram.com/v21.0/me/subscribed_apps?subscribed_fields=${subFields}&access_token=${finalToken}`,
        { method: 'POST' }
      );
      const subData = await subRes.json();
      console.log('[Instagram Callback] subscribed_apps:', subRes.status, JSON.stringify(subData));
    } catch (subErr) {
      console.error('[Instagram Callback] Erro ao assinar webhooks:', subErr);
    }

    // Tudo certo: volta para a tela de integrações com sucesso
    console.log('[Instagram Callback] Success! Redirecting...');
    return Response.redirect(`${APP_URL}/integracoes?instagram_success=true`);


  } catch (err) {
    console.error('[Instagram Callback] Unexpected error:', err);
    return Response.redirect(`${APP_URL}/integracoes?instagram_error=erro_inesperado`);
  }
});
