// Conexão com um clique do Mercado Pago e do Melhor Envio: status, link de autorização e desconexão.
// Exige usuário da própria loja (ou super admin). Nenhum token volta para o navegador.
// Quem chama: as telas de integração do Mercado Pago e do Melhor Envio, com { action, tenant_id, provider }.
// Ações: status (das duas conexões), authorize (gera o link de login e guarda o código de uso único), disconnect.
// Tabelas: provider_oauth_states, integration_mp, shipping_integrations. Volta do login: provider-oauth-callback.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
import { authorizeTenantCaller, guardResponse } from "../_shared/auth-guard.ts";
import {
  OAUTH_PROVIDERS, STATE_TTL_MS, authorizationUrl, callbackUrl, isProvider, oauthApp, pkceChallenge, randomCode,
} from "../_shared/provider-oauth.ts";

/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
/** Monta resposta JSON com CORS. */
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
/** Lê uma variável de ambiente. */
const env = (k: string) => Deno.env.get(k);

/** Resumo da conexão que pode ir para o navegador (situação, datas, renovação automática), sem tokens. */
function describe(row: any, expiresCol: string) {
  if (!row) return { connected: false };
  return {
    connected: !!row.access_token && row.is_active !== false,
    is_active: row.is_active,
    connected_via: row.connected_via || "manual",
    oauth_status: row.oauth_status || null,
    oauth_connected_at: row.oauth_connected_at || null,
    oauth_last_refresh_at: row.oauth_last_refresh_at || null,
    oauth_last_error: row.oauth_last_error || null,
    expires_at: row[expiresCol] || null,
    auto_renew: row.connected_via === "oauth" && !!row.refresh_token,
    needs_reconnect: row.oauth_status === "reconectar",
  };
}

// ===== Seção: Entrada da função =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const supabaseUrl = env("SUPABASE_URL")!;
    const supabase = createClient(supabaseUrl, env("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "").slice(0, 20);
    const tenantId = String(body.tenant_id || "").trim().slice(0, 60);
    if (!tenantId) return json({ error: "tenant_id é obrigatório" }, 400);

    const guard = await authorizeTenantCaller(req, supabase, tenantId);
    if (!guard.ok) return guardResponse(guard, corsHeaders);

    // Situação das duas conexões e quais serviços têm o login automático liberado
    if (action === "status") {
      const [{ data: mp }, { data: me }] = await Promise.all([
        supabase.from("integration_mp").select("access_token, refresh_token, is_active, connected_via, oauth_status, oauth_connected_at, oauth_last_refresh_at, oauth_last_error, token_expires_at").eq("tenant_id", tenantId).maybeSingle(),
        supabase.from("shipping_integrations").select("access_token, refresh_token, is_active, connected_via, oauth_status, oauth_connected_at, oauth_last_refresh_at, oauth_last_error, expires_at").eq("tenant_id", tenantId).eq("provider", "melhor_envio").maybeSingle(),
      ]);
      return json({
        success: true,
        available: Object.fromEntries(OAUTH_PROVIDERS.map((p) => [p, !!oauthApp(p, env)])),
        mercado_pago: describe(mp, "token_expires_at"),
        melhor_envio: describe(me, "expires_at"),
      });
    }

    const provider = body.provider;
    if (!isProvider(provider)) return json({ error: "Serviço inválido" }, 400);

    // Gera o link de autorização do serviço (Mercado Pago usa também PKCE)
    if (action === "authorize") {
      const app = oauthApp(provider, env);
      if (!app) return json({ success: false, code: "not_configured", error: "Conexão automática ainda não liberada. Use a opção de colar o token." });
      const state = randomCode();
      const verifier = provider === "mercado_pago" ? randomCode() : null;
      // limpa códigos vencidos e grava o novo (uso único, 10 min)
      await supabase.from("provider_oauth_states").delete().lt("expires_at", new Date(Date.now() - 86_400_000).toISOString());
      const { error } = await supabase.from("provider_oauth_states").insert({
        state, tenant_id: tenantId, provider, code_verifier: verifier,
        user_id: guard.userId || null, expires_at: new Date(Date.now() + STATE_TTL_MS).toISOString(),
      });
      if (error) return json({ success: false, error: "Não foi possível iniciar a conexão" });
      const url = authorizationUrl(provider, {
        clientId: app.clientId,
        redirectUri: callbackUrl(supabaseUrl),
        state,
        codeChallenge: verifier ? await pkceChallenge(verifier) : undefined,
      });
      return json({ success: true, authorization_url: url });
    }

    // Desconecta: apaga os tokens e volta para o modo manual
    if (action === "disconnect") {
      const clear = { access_token: null, refresh_token: null, is_active: false, connected_via: "manual", oauth_status: null, oauth_last_error: null, updated_at: new Date().toISOString() };
      const q = provider === "mercado_pago"
        ? supabase.from("integration_mp").update({ ...clear, token_expires_at: null, oauth_account_id: null }).eq("tenant_id", tenantId)
        : supabase.from("shipping_integrations").update({ ...clear, expires_at: null }).eq("tenant_id", tenantId).eq("provider", "melhor_envio");
      const { error } = await q;
      if (error) return json({ success: false, error: "Não foi possível desconectar" });
      return json({ success: true });
    }

    return json({ error: "Ação inválida" }, 400);
  } catch (e) {
    console.error("[provider-oauth]", (e as Error).message);
    return json({ success: false, error: "Erro interno" }, 500);
  }
});
