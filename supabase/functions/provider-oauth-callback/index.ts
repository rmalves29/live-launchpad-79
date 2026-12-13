// Volta da autorização do Mercado Pago / Melhor Envio. Público: o serviço redireciona o navegador da lojista para cá.
// O "state" é o código de uso único gerado pelo botão (10 min): sem ele válido, nada é gravado.
// O token vai para o mesmo campo que o token colado à mão já usava, então cobrança e frete seguem iguais.
// Quem chama: o navegador da lojista, redirecionado pelo Mercado Pago ou Melhor Envio depois do login iniciado em provider-oauth.
// Tabelas: provider_oauth_states (código de uso único), integration_mp (Mercado Pago), shipping_integrations (Melhor Envio),
// audit_logs. Regras de cada serviço (URLs, troca do código, leitura do token): _shared/provider-oauth.ts.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
import { meUserAgent, backToPanel, callbackUrl, isProvider, oauthApp, parseTokenResponse, tokenRequest, type OAuthProvider } from "../_shared/provider-oauth.ts";

/** Lê uma variável de ambiente. */
const env = (k: string) => Deno.env.get(k);
/** Endereço do painel do Cartzy (PUBLIC_BASE_URL ou o padrão). */
const panel = () => env("PUBLIC_BASE_URL") || "https://app.cartzy.com.br";
/** Redireciona o navegador de volta ao painel com o resultado (e o motivo do erro). */
const back = (provider: OAuthProvider | null, result: "success" | "error", reason?: string) =>
  Response.redirect(backToPanel(panel(), provider, result, reason), 302);

// ===== Seção: Entrada da volta da autorização =====
Deno.serve(async (req) => {
  let provider: OAuthProvider | null = null;
  try {
    const supabaseUrl = env("SUPABASE_URL")!;
    const supabase = createClient(supabaseUrl, env("SUPABASE_SERVICE_ROLE_KEY")!);
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state") || "";
    const err = url.searchParams.get("error");

    if (!state || state.length < 32 || state.length > 200) return back(null, "error", "Retorno inválido. Clique em Conectar de novo.");

    // consome o state (uso único): só quem tem o código gerado pelo nosso botão passa
    const { data: st } = await supabase
      .from("provider_oauth_states")
      .update({ used_at: new Date().toISOString() })
      .eq("state", state)
      .is("used_at", null)
      .gt("expires_at", new Date().toISOString())
      .select("tenant_id, provider, code_verifier")
      .maybeSingle();
    if (!st || !isProvider(st.provider)) return back(null, "error", "Link de conexão expirado. Clique em Conectar de novo.");
    provider = st.provider;

    if (err) return back(provider, "error", url.searchParams.get("error_description") || "A autorização foi cancelada.");
    if (!code) return back(provider, "error", "Retorno sem código de autorização. Clique em Conectar de novo.");

    // Troca o código de autorização pelos tokens no serviço
    const app = oauthApp(provider, env);
    if (!app) return back(provider, "error", "Conexão automática ainda não liberada.");

    const tr = tokenRequest(provider, app, { type: "authorization_code", code, redirectUri: callbackUrl(supabaseUrl), codeVerifier: st.code_verifier || undefined }, meUserAgent(env));
    const resp = await fetch(tr.url, { method: "POST", headers: tr.headers, body: tr.body });
    const tok = parseTokenResponse(provider, resp.status, await resp.text());
    if (!tok.ok) {
      console.error(`[provider-oauth-callback] ${provider} troca de código falhou: ${tok.error}`);
      return back(provider, "error", tok.error);
    }

    // ===== Seção: Grava a conexão =====
    const now = new Date().toISOString();
    const common = {
      access_token: tok.accessToken,
      refresh_token: tok.refreshToken,
      is_active: true,
      connected_via: "oauth",
      oauth_connected_at: now,
      oauth_last_refresh_at: now,
      oauth_status: "ok",
      oauth_last_error: null,
      updated_at: now,
    };
    let error: any = null;
    if (provider === "mercado_pago") {
      const row: Record<string, unknown> = { tenant_id: st.tenant_id, ...common, token_expires_at: tok.expiresAt, oauth_account_id: tok.accountId, environment: "production" };
      if (tok.publicKey) row.public_key = tok.publicKey;
      ({ error } = await supabase.from("integration_mp").upsert(row, { onConflict: "tenant_id" }));
    } else {
      // client_id/secret próprios saem: a renovação passa a usar o aplicativo do Cartzy
      ({ error } = await supabase.from("shipping_integrations").upsert({
        tenant_id: st.tenant_id, provider: "melhor_envio", ...common,
        expires_at: tok.expiresAt, scope: tok.scope, token_type: "Bearer", sandbox: false, client_id: null, client_secret: null,
      }, { onConflict: "tenant_id,provider" }));
    }
    if (error) {
      console.error(`[provider-oauth-callback] ${provider} salvar falhou:`, error.message);
      return back(provider, "error", "Erro ao salvar a conexão. Tente de novo.");
    }
    // Registra a conexão na auditoria
    await supabase.from("audit_logs").insert({
      tenant_id: st.tenant_id, entity: "integration", entity_id: provider, action: "oauth_connected",
      meta: { account_id: tok.accountId, expires_at: tok.expiresAt },
    });
    return back(provider, "success");
  } catch (e) {
    console.error("[provider-oauth-callback]", (e as Error).message);
    return back(provider, "error", "Erro interno. Tente de novo.");
  }
});
