/**
 * Edge Function: bling-oauth
 * Cuida da conexão (OAuth2) entre a loja e o Bling. A ação vem no endereço (parâmetro "action") e o tenant_id no corpo.
 * Ações: app_info (o app único do Cartzy está liberado?), authorize_cartzy (link de conexão pelo app do Cartzy),
 *        authorize (link de conexão pelo app próprio da loja), status (situação do token) e refresh (renovar o token).
 * Quem chama: a tela de integração Bling no painel da loja. O retorno do Bling cai na função bling-oauth-callback.
 * Banco: integration_bling (credenciais e tokens) e provider_oauth_states (código "state" temporário do app do Cartzy).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { authorizeTenantCaller, guardResponse } from "../_shared/auth-guard.ts";
import { blingAppCreds, cartzyAppAllowedFor, cartzyBlingApp } from "../_shared/bling-app.ts";
import { randomCode } from "../_shared/provider-oauth.ts";

/** Cabeçalhos CORS para a função poder ser chamada pelo navegador. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Bling OAuth2 URLs
const BLING_AUTH_URL = "https://www.bling.com.br/Api/v3/oauth/authorize";
const BLING_TOKEN_URL = "https://api.bling.com.br/Api/v3/oauth/token";

// ===== Seção: Ponto de entrada HTTP =====
serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Cliente do banco com a chave de serviço
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Lê a ação do endereço e o corpo da requisição
    const url = new URL(req.url);
    const action = url.searchParams.get("action");
    const reqBody = await req.json().catch(() => ({}));
    // Toda ação age sobre um tenant: só a própria loja (ou super admin / chamada interna) pode.
    if (!reqBody?.tenant_id) {
      return new Response(JSON.stringify({ error: "tenant_id é obrigatório" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const guard = await authorizeTenantCaller(req, supabase, String(reqBody.tenant_id));
    if (!guard.ok) return guardResponse(guard, corsHeaders);
    // Atalho para responder em JSON com os cabeçalhos CORS
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    // Ação: o aplicativo único do Cartzy está configurado? (mostra o botão "Conectar com Bling")
    if (action === "app_info") {
      return json({ cartzy_app_available: cartzyAppAllowedFor(reqBody.tenant_id) });
    }

    // ===== Seção: Ação authorize_cartzy (app único do Cartzy) =====
    // Ação: conexão com um clique pelo aplicativo do Cartzy (a loja só entra com o login dela e aprova)
    if (action === "authorize_cartzy") {
      const app = cartzyBlingApp();
      if (!app || !cartzyAppAllowedFor(reqBody.tenant_id)) return json({ error: "Conexão com um clique ainda não liberada. Use a opção com aplicativo próprio." }, 400);
      // Gera um código "state" aleatório, apaga os vencidos há mais de 1 dia e grava o novo com validade de 10 minutos
      const state = randomCode();
      await supabase.from("provider_oauth_states").delete().lt("expires_at", new Date(Date.now() - 86_400_000).toISOString());
      const { error: stErr } = await supabase.from("provider_oauth_states").insert({
        state, tenant_id: reqBody.tenant_id, provider: "bling", user_id: (guard as any).userId || null,
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      });
      if (stErr) {
        console.error("[bling-oauth] state:", stErr.message);
        return json({ error: "Não foi possível iniciar a conexão" }, 500);
      }
      // Monta o link de autorização do Bling apontando o retorno para bling-oauth-callback
      const params = new URLSearchParams({
        response_type: "code", client_id: app.client_id,
        redirect_uri: `${supabaseUrl}/functions/v1/bling-oauth-callback`, state,
      });
      return json({ authorization_url: `${BLING_AUTH_URL}?${params.toString()}` });
    }

    // ===== Seção: Ação authorize (app próprio da loja) =====
    // Ação: Iniciar OAuth - gera a URL de autorização (aplicativo próprio da loja)
    if (action === "authorize") {
      const { tenant_id } = reqBody;

      if (!tenant_id) {
        return new Response(
          JSON.stringify({ error: "tenant_id é obrigatório" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Buscar credenciais do tenant
      const { data: integration, error: integrationError } = await supabase
        .from("integration_bling")
        .select("client_id, client_secret")
        .eq("tenant_id", tenant_id)
        .single();

      if (integrationError || !integration) {
        return new Response(
          JSON.stringify({ error: "Integração Bling não encontrada. Salve as credenciais primeiro." }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (!integration.client_id || !integration.client_secret) {
        return new Response(
          JSON.stringify({ error: "Client ID e Client Secret são obrigatórios" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Gerar state para segurança (inclui tenant_id codificado)
      // NÃO usar encodeURIComponent aqui pois URLSearchParams já faz o encoding
      const statePayload = JSON.stringify({ tenant_id, timestamp: Date.now() });

      // Callback URL - aponta para a edge function de callback
      const callbackUrl = `${supabaseUrl}/functions/v1/bling-oauth-callback`;

      // Construir URL de autorização do Bling
      const authParams = new URLSearchParams({
        response_type: "code",
        client_id: integration.client_id,
        redirect_uri: callbackUrl,
        state: statePayload, // State SEM encode extra - URLSearchParams já encoda
      });

      const authorizationUrl = `${BLING_AUTH_URL}?${authParams.toString()}`;

      console.log(`[bling-oauth] Gerando URL de autorização para tenant: ${tenant_id}`);
      console.log(`[bling-oauth] Callback URL: ${callbackUrl}`);

      return new Response(
        JSON.stringify({ 
          authorization_url: authorizationUrl,
          state: statePayload 
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ===== Seção: Ação status (situação do token) =====
    // Ação: Verificar status do token
    if (action === "status") {
      const { tenant_id } = reqBody;

      if (!tenant_id) {
        return new Response(
          JSON.stringify({ error: "tenant_id é obrigatório" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: integration, error } = await supabase
        .from("integration_bling")
        .select("access_token, refresh_token, token_expires_at, is_active, app_mode, bling_company_id")
        .eq("tenant_id", tenant_id)
        .single();

      if (error || !integration) {
        return new Response(
          JSON.stringify({ 
            authorized: false, 
            reason: "Integração não encontrada" 
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Considera autorizado quando há os dois tokens; vencido quando a data de expiração já passou (ou não existe)
      const hasValidToken = !!(integration.access_token && integration.refresh_token);
      const isExpired = integration.token_expires_at 
        ? new Date(integration.token_expires_at) < new Date() 
        : true;

      return new Response(
        JSON.stringify({ 
          authorized: hasValidToken,
          is_active: integration.is_active,
          is_expired: isExpired,
          expires_at: integration.token_expires_at,
          app_mode: integration.app_mode || "proprio",
          company_identified: !!integration.bling_company_id
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ===== Seção: Ação refresh (renovar o token manualmente) =====
    // Ação: Refresh token
    if (action === "refresh") {
      const { tenant_id } = reqBody;

      if (!tenant_id) {
        return new Response(
          JSON.stringify({ error: "tenant_id é obrigatório" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: integration, error: integrationError } = await supabase
        .from("integration_bling")
        .select("*")
        .eq("tenant_id", tenant_id)
        .single();

      if (integrationError || !integration || !integration.refresh_token) {
        return new Response(
          JSON.stringify({ error: "Refresh token não encontrado" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Fazer requisição para renovar o token (aplicativo próprio ou o do Cartzy)
      const creds = blingAppCreds(integration);
      if (!creds) return json({ error: "Credenciais do aplicativo não encontradas" }, 400);
      const credentials = btoa(`${creds.client_id}:${creds.client_secret}`);
      
      const tokenResponse = await fetch(BLING_TOKEN_URL, {
        method: "POST",
        headers: {
          'enable-jwt': '1', "Authorization": `Basic ${credentials}`,
          "Content-Type": "application/x-www-form-urlencoded",
          "Accept": "application/json",
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: integration.refresh_token,
        }),
      });

      if (!tokenResponse.ok) {
        const errorText = await tokenResponse.text();
        console.error("[bling-oauth] Erro ao renovar token:", errorText);
        return new Response(
          JSON.stringify({ error: "Falha ao renovar token", details: errorText }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const tokenData = await tokenResponse.json();
      console.log("[bling-oauth] Token renovado com sucesso");

      // Calcular data de expiração
      const expiresAt = new Date();
      expiresAt.setSeconds(expiresAt.getSeconds() + (tokenData.expires_in || 21600)); // 6 horas default

      // Atualizar tokens no banco
      const { error: updateError } = await supabase
        .from("integration_bling")
        .update({
          access_token: tokenData.access_token,
          refresh_token: tokenData.refresh_token,
          token_expires_at: expiresAt.toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("tenant_id", tenant_id);

      if (updateError) {
        console.error("[bling-oauth] Erro ao salvar novos tokens:", updateError);
        return new Response(
          JSON.stringify({ error: "Erro ao salvar novos tokens" }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({ 
          success: true,
          expires_at: expiresAt.toISOString()
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Nenhuma ação conhecida foi pedida
    return new Response(
      JSON.stringify({ error: "Ação não reconhecida. Use: authorize, status, refresh" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  } catch (error) {
    console.error("[bling-oauth] Erro:", error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
