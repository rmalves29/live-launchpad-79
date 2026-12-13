/**
 * Edge Function: bling-oauth-callback
 * Endereço para onde o Bling devolve a loja depois que ela aprova a conexão (OAuth2).
 * Troca o "code" recebido por access_token/refresh_token, grava na integration_bling e redireciona
 * o navegador de volta para a página /integracoes do sistema (com bling=success ou bling=error).
 * Dois caminhos: app único do Cartzy (state é um código gravado em provider_oauth_states)
 * e app próprio da loja (state é um JSON com o tenant_id, gerado pela função bling-oauth).
 * Quem chama: o próprio Bling (redirecionamento do navegador). API externa: Bling v3 (token e dados da empresa).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { cartzyBlingApp } from "../_shared/bling-app.ts";

/** Endereço do Bling para trocar o código de autorização por tokens. */
// Bling OAuth2 Token URL
const BLING_TOKEN_URL = "https://api.bling.com.br/Api/v3/oauth/token";

/** Devolve o endereço público do sistema (para onde o navegador volta), garantindo o https no começo. */
// URL base para redirecionamentos
const getPublicBaseUrl = () => {
  let baseUrl = Deno.env.get("PUBLIC_BASE_URL") || "https://hxtbsieodbtzgcvvkeqx.lovableproject.com";
  
  // Garantir que a URL tenha o protocolo https://
  if (baseUrl && !baseUrl.startsWith("http://") && !baseUrl.startsWith("https://")) {
    baseUrl = `https://${baseUrl}`;
  }
  
  return baseUrl;
};

// ===== Seção: Ponto de entrada HTTP (retorno do Bling) =====
serve(async (req) => {
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const publicBaseUrl = getPublicBaseUrl();
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Lê os parâmetros que o Bling mandou no endereço
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const error = url.searchParams.get("error");
    const errorDescription = url.searchParams.get("error_description");

    console.log("[bling-oauth-callback] Recebido callback OAuth");
    console.log("[bling-oauth-callback] State recebido:", state);
    console.log("[bling-oauth-callback] Code recebido:", code ? "sim" : "não");

    // Verificar se houve erro na autorização
    if (error) {
      console.error("[bling-oauth-callback] Erro na autorização:", error, errorDescription);
      const redirectUrl = new URL("/integracoes", publicBaseUrl);
      redirectUrl.searchParams.set("bling", "error");
      redirectUrl.searchParams.set("reason", errorDescription || error);
      return Response.redirect(redirectUrl.toString(), 302);
    }

    // Verificar se temos code e state
    if (!code || !state) {
      console.error("[bling-oauth-callback] Code ou state faltando");
      const redirectUrl = new URL("/integracoes", publicBaseUrl);
      redirectUrl.searchParams.set("bling", "error");
      redirectUrl.searchParams.set("reason", "Parâmetros inválidos - code ou state faltando");
      return Response.redirect(redirectUrl.toString(), 302);
    }

    // ===== Seção: Caminho do app próprio da loja =====
    // Conexão com um clique (aplicativo do Cartzy): o state é um código de uso único gravado em provider_oauth_states.
    if (!state.startsWith('{') && !state.startsWith('%7B')) {
      const { data: st } = await supabase.from("provider_oauth_states").select("*")
        .eq("state", state).eq("provider", "bling").maybeSingle();
      if (st) return await finishCartzyApp(supabase, supabaseUrl, publicBaseUrl, st, code);
    }

    // Decodificar state para obter tenant_id
    let stateData;
    try {
      // Tentar decodificar o state - primeiro tenta decodeURIComponent, depois atob como fallback
      let decodedState: string;
      
      // Verificar se parece ser um JSON válido diretamente
      if (state.startsWith('{') || state.startsWith('%7B')) {
        // É um JSON encoded com URI
        decodedState = decodeURIComponent(state);
      } else {
        // Tentar base64 como fallback
        try {
          decodedState = atob(state);
        } catch {
          // Último recurso: tentar decodificar URI mesmo sem prefixo
          decodedState = decodeURIComponent(state);
        }
      }
      
      stateData = JSON.parse(decodedState);
      console.log("[bling-oauth-callback] State decodificado:", stateData);
    } catch (e) {
      console.error("[bling-oauth-callback] Erro ao decodificar state:", e);
      console.error("[bling-oauth-callback] State bruto:", state);
      
      const redirectUrl = new URL("/integracoes", publicBaseUrl);
      redirectUrl.searchParams.set("bling", "error");
      redirectUrl.searchParams.set("reason", "State inválido. Use o botão 'Autorizar Bling ERP' no sistema para gerar o link correto.");
      return Response.redirect(redirectUrl.toString(), 302);
    }

    const { tenant_id } = stateData;

    if (!tenant_id) {
      console.error("[bling-oauth-callback] tenant_id não encontrado no state");
      const redirectUrl = new URL("/integracoes", publicBaseUrl);
      redirectUrl.searchParams.set("bling", "error");
      redirectUrl.searchParams.set("reason", "Tenant não identificado no state");
      return Response.redirect(redirectUrl.toString(), 302);
    }

    console.log(`[bling-oauth-callback] Processando callback para tenant: ${tenant_id}`);

    // Buscar credenciais do tenant
    const { data: integration, error: integrationError } = await supabase
      .from("integration_bling")
      .select("client_id, client_secret")
      .eq("tenant_id", tenant_id)
      .single();

    if (integrationError || !integration) {
      console.error("[bling-oauth-callback] Integração não encontrada:", integrationError);
      const redirectUrl = new URL("/integracoes", publicBaseUrl);
      redirectUrl.searchParams.set("bling", "error");
      redirectUrl.searchParams.set("reason", "Integração não encontrada para este tenant");
      return Response.redirect(redirectUrl.toString(), 302);
    }

    if (!integration.client_id || !integration.client_secret) {
      console.error("[bling-oauth-callback] Credenciais incompletas");
      const redirectUrl = new URL("/integracoes", publicBaseUrl);
      redirectUrl.searchParams.set("bling", "error");
      redirectUrl.searchParams.set("reason", "Client ID ou Client Secret não configurados");
      return Response.redirect(redirectUrl.toString(), 302);
    }

    // Trocar authorization code por tokens
    const callbackUrl = `${supabaseUrl}/functions/v1/bling-oauth-callback`;
    const credentials = btoa(`${integration.client_id}:${integration.client_secret}`);

    console.log("[bling-oauth-callback] Trocando code por tokens...");
    console.log("[bling-oauth-callback] Callback URL usado:", callbackUrl);

    const tokenResponse = await fetch(BLING_TOKEN_URL, {
      method: "POST",
      headers: {
        'enable-jwt': '1', "Authorization": `Basic ${credentials}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept": "application/json",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code,
        redirect_uri: callbackUrl,
      }),
    });

    const tokenText = await tokenResponse.text();
    console.log(`[bling-oauth-callback] Token response status: ${tokenResponse.status}`);
    console.log(`[bling-oauth-callback] Token response: ${tokenText.substring(0, 200)}`);

    if (!tokenResponse.ok) {
      console.error("[bling-oauth-callback] Erro ao obter tokens:", tokenText);
      const redirectUrl = new URL("/integracoes", publicBaseUrl);
      redirectUrl.searchParams.set("bling", "error");
      redirectUrl.searchParams.set("reason", `Falha ao obter tokens: ${tokenText.substring(0, 100)}`);
      return Response.redirect(redirectUrl.toString(), 302);
    }

    let tokenData;
    try {
      tokenData = JSON.parse(tokenText);
    } catch (e) {
      console.error("[bling-oauth-callback] Erro ao parsear resposta:", tokenText);
      const redirectUrl = new URL("/integracoes", publicBaseUrl);
      redirectUrl.searchParams.set("bling", "error");
      redirectUrl.searchParams.set("reason", "Resposta inválida do Bling ao obter tokens");
      return Response.redirect(redirectUrl.toString(), 302);
    }

    console.log("[bling-oauth-callback] Tokens obtidos com sucesso");

    // Validade do token: usa o expires_in do Bling ou 6 horas
    // Calcular data de expiração
    const expiresAt = new Date();
    expiresAt.setSeconds(expiresAt.getSeconds() + (tokenData.expires_in || 21600)); // 6 horas default

    // Grava os tokens e já liga os módulos padrão (o controle de estoque fica desligado)
    // Salvar tokens no banco
    const { error: updateError } = await supabase
      .from("integration_bling")
      .update({
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token,
        token_expires_at: expiresAt.toISOString(),
        is_active: true,
        // Ativar módulos padrão automaticamente (exceto controle de estoque)
        sync_orders: true,
        sync_products: true,
        sync_stock: false,
        sync_invoices: true,
        sync_marketplaces: true,
        sync_ecommerce: true,
        sync_logistics: true,
        updated_at: new Date().toISOString(),
      })
      .eq("tenant_id", tenant_id);

    if (updateError) {
      console.error("[bling-oauth-callback] Erro ao salvar tokens:", updateError);
      const redirectUrl = new URL("/integracoes", publicBaseUrl);
      redirectUrl.searchParams.set("bling", "error");
      redirectUrl.searchParams.set("reason", "Erro ao salvar tokens no banco de dados");
      return Response.redirect(redirectUrl.toString(), 302);
    }

    console.log(`[bling-oauth-callback] Autorização completa para tenant: ${tenant_id}`);

    // Redirecionar para a página de integrações com sucesso
    const redirectUrl = new URL("/integracoes", publicBaseUrl);
    redirectUrl.searchParams.set("bling", "success");
    return Response.redirect(redirectUrl.toString(), 302);

  // Qualquer erro inesperado: volta para /integracoes com o motivo
  } catch (error) {
    console.error("[bling-oauth-callback] Erro geral:", error);
    
    const publicBaseUrl = getPublicBaseUrl();
    const redirectUrl = new URL("/integracoes", publicBaseUrl);
    redirectUrl.searchParams.set("bling", "error");
    redirectUrl.searchParams.set("reason", `Erro interno: ${error.message}`);
    return Response.redirect(redirectUrl.toString(), 302);
  }
});

// ===== Seção: Funções auxiliares =====
/** Redireciona o navegador para /integracoes com sucesso ou erro (e o motivo, se houver). */
const back = (publicBaseUrl: string, ok: boolean, reason?: string) => {
  const u = new URL("/integracoes", publicBaseUrl);
  u.searchParams.set("bling", ok ? "success" : "error");
  if (reason) u.searchParams.set("reason", reason);
  return Response.redirect(u.toString(), 302);
};

// Lê o identificador da empresa no Bling (é o companyId que vem nos avisos). Sem ele, o primeiro aviso ensina.
async function readCompanyId(accessToken: string): Promise<string | null> {
  try {
    const r = await fetch("https://api.bling.com.br/Api/v3/empresas/me/dados-basicos", {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "enable-jwt": "1" },
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    const id = j?.data?.id;
    return typeof id === "string" && /^[a-f0-9]{16,64}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}

// ===== Seção: Conclusão da conexão pelo app único do Cartzy =====
/** Valida o state (não usado e não vencido), troca o code por tokens com as credenciais do Cartzy e grava a integração. */
// deno-lint-ignore no-explicit-any
async function finishCartzyApp(supabase: any, supabaseUrl: string, publicBaseUrl: string, st: any, code: string): Promise<Response> {
  // Recusa link já usado ou vencido; senão marca o state como usado (uso único)
  if (st.used_at || new Date(st.expires_at).getTime() < Date.now()) {
    return back(publicBaseUrl, false, "Link de conexão vencido. Clique em Conectar com Bling de novo.");
  }
  await supabase.from("provider_oauth_states").update({ used_at: new Date().toISOString() }).eq("state", st.state);
  const app = cartzyBlingApp();
  if (!app) return back(publicBaseUrl, false, "Conexão com um clique não configurada.");

  // Troca o código por tokens usando o app do Cartzy
  const tokenResponse = await fetch(BLING_TOKEN_URL, {
    method: "POST",
    headers: {
      "enable-jwt": "1", Authorization: `Basic ${btoa(`${app.client_id}:${app.client_secret}`)}`,
      "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json",
    },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: `${supabaseUrl}/functions/v1/bling-oauth-callback` }),
  });
  const raw = await tokenResponse.text();
  let t: any = null;
  try { t = JSON.parse(raw); } catch { /* resposta inválida */ }
  if (!tokenResponse.ok || !t?.access_token) {
    console.error("[bling-oauth-callback] cartzy app: troca do código falhou", tokenResponse.status, raw.slice(0, 200));
    return back(publicBaseUrl, false, "O Bling recusou a autorização. Tente de novo.");
  }

  // Impede que a mesma conta do Bling fique ligada a duas lojas do Cartzy
  const tenantId = st.tenant_id;
  const companyId = await readCompanyId(t.access_token);
  if (companyId) {
    const { data: other } = await supabase.from("integration_bling").select("tenant_id").eq("bling_company_id", companyId).neq("tenant_id", tenantId).limit(1);
    if (other && other.length) {
      console.error(`[bling-oauth-callback] empresa ${companyId} já ligada a outra loja (${other[0].tenant_id}); tenant=${tenantId}`);
      return back(publicBaseUrl, false, "Esta conta do Bling já está conectada a outra loja no Cartzy. Fale com o suporte.");
    }
  }

  // Monta os dados a gravar: modo "cartzy", sem credenciais próprias, com os tokens e a empresa do Bling
  const expiresAt = new Date(Date.now() + (Number(t.expires_in) || 21600) * 1000).toISOString();
  const patch: Record<string, unknown> = {
    app_mode: "cartzy",
    client_id: null,
    client_secret: null,
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    token_expires_at: expiresAt,
    bling_company_id: companyId,
    is_active: true,
    updated_at: new Date().toISOString(),
  };
  if (!companyId) delete patch.bling_company_id; // não apaga uma empresa já conhecida
  // Atualiza a integração existente ou cria uma nova já com os módulos padrão ligados
  const { data: existing } = await supabase.from("integration_bling").select("id").eq("tenant_id", tenantId).maybeSingle();
  const { error } = existing
    ? await supabase.from("integration_bling").update(patch).eq("id", existing.id)
    : await supabase.from("integration_bling").insert({
      tenant_id: tenantId, ...patch,
      sync_orders: true, sync_products: true, sync_stock: false, sync_invoices: true,
      sync_marketplaces: true, sync_ecommerce: true, sync_logistics: true,
    });
  if (error) {
    console.error("[bling-oauth-callback] cartzy app: erro ao salvar", error.message);
    return back(publicBaseUrl, false, "Erro ao salvar a conexão. Tente de novo.");
  }
  console.log(`[bling-oauth-callback] conectado pelo aplicativo do Cartzy: tenant=${tenantId} empresa=${companyId || "(aprende no 1º aviso)"}`);
  return back(publicBaseUrl, true);
}
