// Renovação diária do acesso conectado pelo botão (Mercado Pago ~180 dias, Melhor Envio 30 dias).
// Renova com folga antes de vencer. Se o serviço recusar a renovação, marca "reconectar" e registra; não desliga
// a integração (o token atual segue valendo até vencer) — a tela da integração pede para conectar de novo.
// Quem chama: o agendamento diário (pg_cron). Tabelas: integration_mp, shipping_integrations (provider melhor_envio), audit_logs.
// Só renova conexões feitas pelo botão (connected_via = oauth) com refresh_token e que vencem dentro da folga do serviço.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
import { meUserAgent, RENEW_BEFORE_MS, oauthApp, parseTokenResponse, tokenRequest, type OAuthProvider } from "../_shared/provider-oauth.ts";

/** Lê uma variável de ambiente. */
const env = (k: string) => Deno.env.get(k);
/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };

/** Onde fica a conexão de cada serviço: tabela, coluna da data de vencimento e filtro extra. */
const TABLES: Record<OAuthProvider, { table: string; expires: string; filter: (q: any) => any }> = {
  mercado_pago: { table: "integration_mp", expires: "token_expires_at", filter: (q) => q },
  melhor_envio: { table: "shipping_integrations", expires: "expires_at", filter: (q) => q.eq("provider", "melhor_envio") },
};

/**
 * Renova os tokens de um serviço (até 200 conexões por rodada). Sucesso grava o token novo; falha registra o erro
 * e marca "reconectar" quando o serviço diz que a autorização não vale mais. Devolve a contagem de renovadas/falhas.
 */
async function renew(supabase: any, provider: OAuthProvider) {
  const app = oauthApp(provider, env);
  const out = { provider, renewed: 0, failed: 0, skipped: !app };
  if (!app) return out;
  const t = TABLES[provider];
  const limit = new Date(Date.now() + RENEW_BEFORE_MS[provider]).toISOString();
  const { data: rows } = await t.filter(supabase.from(t.table).select(`id, tenant_id, refresh_token, ${t.expires}`))
    .eq("connected_via", "oauth").not("refresh_token", "is", null).lte(t.expires, limit).limit(200);
  for (const row of rows || []) {
    const tr = tokenRequest(provider, app, { type: "refresh_token", refreshToken: row.refresh_token }, meUserAgent(env));
    let tok;
    try {
      const resp = await fetch(tr.url, { method: "POST", headers: tr.headers, body: tr.body });
      tok = parseTokenResponse(provider, resp.status, await resp.text());
    } catch (e) {
      tok = { ok: false as const, error: (e as Error).message.slice(0, 200), invalidGrant: false };
    }
    const now = new Date().toISOString();
    if (tok.ok) {
      await supabase.from(t.table).update({
        access_token: tok.accessToken,
        refresh_token: tok.refreshToken || row.refresh_token,
        [t.expires]: tok.expiresAt,
        oauth_status: "ok", oauth_last_error: null, oauth_last_refresh_at: now, updated_at: now,
      }).eq("id", row.id);
      out.renewed++;
    } else {
      await supabase.from(t.table).update({
        oauth_status: tok.invalidGrant ? "reconectar" : "ok", oauth_last_error: tok.error, updated_at: now,
      }).eq("id", row.id);
      await supabase.from("audit_logs").insert({
        tenant_id: row.tenant_id, entity: "integration", entity_id: provider, action: "oauth_refresh_failed",
        meta: { error: tok.error, requires_reconnect: tok.invalidGrant },
      });
      out.failed++;
    }
  }
  return out;
}

// ===== Seção: Entrada da função (agendada) =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const supabase = createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!);
    const result = [await renew(supabase, "mercado_pago"), await renew(supabase, "melhor_envio")];
    console.log("[provider-oauth-refresh]", JSON.stringify(result));
    return new Response(JSON.stringify({ success: true, result }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e) {
    console.error("[provider-oauth-refresh]", (e as Error).message);
    return new Response(JSON.stringify({ success: false }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
