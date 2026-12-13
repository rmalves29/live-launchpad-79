// refresh-all-tokens v2.0 - Proactive token renewal for all integrations (Bling + Melhor Envio)
/**
 * Edge Function: bling-refresh-tokens
 * Renova com antecedência os tokens de acesso das integrações Bling e Melhor Envio de todas as empresas.
 * Só renova quem vence nas próximas 48 horas; quem ainda está longe de vencer é pulado.
 * Quem chama: cron (agendamento no banco). Também pode ser chamada à mão.
 * Banco: integration_bling, shipping_integrations (provider melhor_envio), tenants (nomes) e audit_logs (falhas críticas).
 * Regra importante: se o refresh token morreu de vez, a integração é desativada e a loja precisa autorizar de novo.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { blingAppCreds } from "../_shared/bling-app.ts";

/** Cabeçalhos CORS para a função poder ser chamada pelo navegador. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Endereço do Bling para renovar o token. */
const BLING_TOKEN_URL = "https://api.bling.com.br/Api/v3/oauth/token";
/** Janela de antecedência (em horas) para renovar antes de vencer. */
const PROACTIVE_HOURS = 48; // Refresh if expiring within 48h

/** Resultado da renovação de uma integração (vai no resumo devolvido pela função). */
interface RefreshResult {
  tenant_id: string;
  tenant_name: string;
  provider: string;
  success: boolean;
  error?: string;
  expires_at?: string;
  action?: string; // 'refreshed' | 'skipped' | 'deactivated'
}

/** O Bling respondeu que o refresh token é inválido? Olha o código do erro (400/401 com "invalid_grant"), não palavras soltas. */
export function isInvalidGrant(status: number, body: string): boolean {
  if (status !== 400 && status !== 401) return false;
  try {
    const j = JSON.parse(body);
    const e = j?.error;
    const code = typeof e === "string" ? e : e?.type || e?.code || "";
    return String(code).toLowerCase() === "invalid_grant";
  } catch {
    return false;
  }
}

/** Diz se o token vence dentro do prazo informado (em horas); sem data de vencimento, considera que precisa renovar. */
function isExpiringSoon(expiresAt: string | null, hoursThreshold: number): boolean {
  if (!expiresAt) return true; // No expiry info = assume needs refresh
  const expiry = new Date(expiresAt).getTime();
  const threshold = Date.now() + hoursThreshold * 60 * 60 * 1000;
  return expiry < threshold;
}

/** Grava em audit_logs uma falha grave de renovação (exige nova autorização manual) e escreve no log. */
async function logCriticalFailure(
  supabase: any,
  tenantId: string,
  provider: string,
  errorMessage: string
) {
  try {
    await supabase.from("audit_logs").insert({
      tenant_id: tenantId,
      entity: "integration",
      entity_id: provider,
      action: "token_refresh_failed",
      meta: {
        provider,
        error: errorMessage,
        requires_manual_reauth: true,
        timestamp: new Date().toISOString(),
      },
    });
    console.error(`[refresh-tokens] CRITICAL: ${provider} token for tenant ${tenantId} - ${errorMessage}`);
  } catch (e) {
    console.error(`[refresh-tokens] Failed to log audit:`, e);
  }
}

// ======================== BLING REFRESH ========================
/** Renova os tokens de todas as integrações Bling ativas com refresh token; devolve um resultado por empresa. */
async function refreshBlingTokens(supabase: any, tenantMap: Map<string, string>): Promise<RefreshResult[]> {
  const results: RefreshResult[] = [];

  // Busca as integrações Bling ativas que têm refresh token
  const { data: integrations, error } = await supabase
    .from("integration_bling")
    .select("id, tenant_id, client_id, client_secret, refresh_token, token_expires_at, is_active, app_mode")
    .eq("is_active", true)
    .not("refresh_token", "is", null);

  if (error || !integrations?.length) {
    console.log(`[refresh-tokens] Bling: ${error ? 'Error: ' + error.message : 'No active integrations'}`);
    return results;
  }

  console.log(`[refresh-tokens] Bling: Found ${integrations.length} active integrations`);

  for (const integration of integrations) {
    const tenantName = tenantMap.get(integration.tenant_id) || "Desconhecido";

    // Skip if token is not expiring soon
    if (!isExpiringSoon(integration.token_expires_at, PROACTIVE_HOURS)) {
      results.push({
        tenant_id: integration.tenant_id,
        tenant_name: tenantName,
        provider: "bling",
        success: true,
        action: "skipped",
        expires_at: integration.token_expires_at,
      });
      continue;
    }

    // Sem credenciais do aplicativo (próprio da loja ou do Cartzy) não dá para renovar
    if (!blingAppCreds(integration)) {
      results.push({
        tenant_id: integration.tenant_id,
        tenant_name: tenantName,
        provider: "bling",
        success: false,
        error: "Credenciais incompletas",
      });
      continue;
    }

    // Pede ao Bling um novo par de tokens usando o refresh token atual
    try {
      console.log(`[refresh-tokens] Bling: Refreshing token for ${tenantName}`);
      const credentials = btoa(`${blingAppCreds(integration)!.client_id}:${blingAppCreds(integration)!.client_secret}`);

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
        console.error(`[refresh-tokens] Bling error for ${tenantName}:`, errorText);

        // Só desativa quando o Bling diz EXPLICITAMENTE que o refresh token não vale mais (invalid_grant).
        // Texto solto como "expired" em erro de gateway/limite não é motivo para derrubar a integração.
        const deadToken = isInvalidGrant(tokenResponse.status, errorText);
        if (deadToken) {
          // Outra rotina pode ter renovado o token no meio tempo (o refresh token do Bling troca a cada uso).
          // Se o refresh token salvo já não é o que usamos, a integração está viva: não desativar.
          const { data: current } = await supabase
            .from("integration_bling")
            .select("refresh_token")
            .eq("id", integration.id)
            .maybeSingle();
          if (current?.refresh_token && current.refresh_token !== integration.refresh_token) {
            console.log(`[refresh-tokens] Bling: ${tenantName} já foi renovado por outra rotina, mantendo ativo`);
            results.push({
              tenant_id: integration.tenant_id,
              tenant_name: tenantName,
              provider: "bling",
              success: true,
              action: "skipped",
            });
            continue;
          }
        }
        if (deadToken) {
          // Deactivate - requires manual reauth
          await supabase
            .from("integration_bling")
            .update({ is_active: false, updated_at: new Date().toISOString() })
            .eq("id", integration.id);

          await logCriticalFailure(supabase, integration.tenant_id, "bling",
            "Refresh token expirado - reautorização manual necessária");

          results.push({
            tenant_id: integration.tenant_id,
            tenant_name: tenantName,
            provider: "bling",
            success: false,
            action: "deactivated",
            error: "Refresh token expirado - reautorização necessária",
          });
        } else {
          results.push({
            tenant_id: integration.tenant_id,
            tenant_name: tenantName,
            provider: "bling",
            success: false,
            error: `API error: ${errorText.substring(0, 200)}`,
          });
        }
        continue;
      }

      // Deu certo: grava os novos tokens e o novo vencimento (padrão 6 horas)
      const tokenData = await tokenResponse.json();
      const expiresAt = new Date(Date.now() + (tokenData.expires_in || 21600) * 1000);

      await supabase
        .from("integration_bling")
        .update({
          access_token: tokenData.access_token,
          refresh_token: tokenData.refresh_token,
          token_expires_at: expiresAt.toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", integration.id);

      console.log(`[refresh-tokens] Bling: ✓ Token renewed for ${tenantName}`);
      results.push({
        tenant_id: integration.tenant_id,
        tenant_name: tenantName,
        provider: "bling",
        success: true,
        action: "refreshed",
        expires_at: expiresAt.toISOString(),
      });

      await new Promise(r => setTimeout(r, 500)); // Rate limit
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro desconhecido";
      results.push({
        tenant_id: integration.tenant_id,
        tenant_name: tenantName,
        provider: "bling",
        success: false,
        error: msg,
      });
    }
  }

  return results;
}

// ======================== MELHOR ENVIO REFRESH ========================
/** Renova os tokens do Melhor Envio (tabela shipping_integrations); usa credenciais da loja ou as globais do ambiente. */
async function refreshMelhorEnvioTokens(supabase: any, tenantMap: Map<string, string>): Promise<RefreshResult[]> {
  const results: RefreshResult[] = [];

  // Busca as integrações Melhor Envio ativas que têm refresh token
  const { data: integrations, error } = await supabase
    .from("shipping_integrations")
    .select("id, tenant_id, access_token, refresh_token, client_id, client_secret, expires_at, sandbox, is_active")
    .eq("provider", "melhor_envio")
    .eq("is_active", true)
    .not("refresh_token", "is", null);

  if (error || !integrations?.length) {
    console.log(`[refresh-tokens] Melhor Envio: ${error ? 'Error: ' + error.message : 'No active integrations'}`);
    return results;
  }

  console.log(`[refresh-tokens] Melhor Envio: Found ${integrations.length} active integrations`);

  // Use env-level client credentials as fallback
  const globalClientId = Deno.env.get("ME_CLIENT_ID") || Deno.env.get("MELHOR_ENVIO_CLIENT_ID");
  const globalClientSecret = Deno.env.get("ME_CLIENT_SECRET") || Deno.env.get("MELHOR_ENVIO_CLIENT_SECRET");

  for (const integration of integrations) {
    const tenantName = tenantMap.get(integration.tenant_id) || "Desconhecido";

    if (!isExpiringSoon(integration.expires_at, PROACTIVE_HOURS)) {
      results.push({
        tenant_id: integration.tenant_id,
        tenant_name: tenantName,
        provider: "melhor_envio",
        success: true,
        action: "skipped",
        expires_at: integration.expires_at,
      });
      continue;
    }

    // Credenciais: as da própria integração ou, se faltarem, as globais do ambiente
    const clientId = integration.client_id || globalClientId;
    const clientSecret = integration.client_secret || globalClientSecret;

    if (!clientId || !clientSecret || !integration.refresh_token) {
      results.push({
        tenant_id: integration.tenant_id,
        tenant_name: tenantName,
        provider: "melhor_envio",
        success: false,
        error: "Credenciais ou refresh_token ausentes",
      });
      continue;
    }

    try {
      console.log(`[refresh-tokens] Melhor Envio: Refreshing token for ${tenantName}`);
      // Pede o novo token ao Melhor Envio (produção ou sandbox)
      const baseUrl = integration.sandbox
        ? "https://sandbox.melhorenvio.com.br"
        : "https://melhorenvio.com.br";

      const tokenResponse = await fetch(`${baseUrl}/oauth/token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "OrderZaps/1.0",
        },
        body: JSON.stringify({
          grant_type: "refresh_token",
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: integration.refresh_token,
        }),
      });

      if (!tokenResponse.ok) {
        const errorText = await tokenResponse.text();
        console.error(`[refresh-tokens] Melhor Envio error for ${tenantName}:`, errorText);

        // ATENÇÃO: aqui qualquer resposta 401 (ou texto com invalid_grant) desativa a integração, critério mais solto que o usado no Bling acima.
        if (tokenResponse.status === 401 || errorText.includes("invalid_grant")) {
          await supabase
            .from("shipping_integrations")
            .update({ is_active: false, updated_at: new Date().toISOString() })
            .eq("id", integration.id);

          await logCriticalFailure(supabase, integration.tenant_id, "melhor_envio",
            "Refresh token expirado - reautorização manual necessária");

          results.push({
            tenant_id: integration.tenant_id,
            tenant_name: tenantName,
            provider: "melhor_envio",
            success: false,
            action: "deactivated",
            error: "Refresh token expirado - reautorização necessária",
          });
        } else {
          results.push({
            tenant_id: integration.tenant_id,
            tenant_name: tenantName,
            provider: "melhor_envio",
            success: false,
            error: `API error: ${errorText.substring(0, 200)}`,
          });
        }
        continue;
      }

      // Deu certo: grava os novos tokens (vencimento padrão de 30 dias)
      const tokenData = await tokenResponse.json();
      const expiresAt = new Date(Date.now() + (tokenData.expires_in || 2592000) * 1000);

      await supabase
        .from("shipping_integrations")
        .update({
          access_token: tokenData.access_token,
          refresh_token: tokenData.refresh_token,
          expires_at: expiresAt.toISOString(),
          token_type: tokenData.token_type || "Bearer",
          updated_at: new Date().toISOString(),
        })
        .eq("id", integration.id);

      console.log(`[refresh-tokens] Melhor Envio: ✓ Token renewed for ${tenantName}`);
      results.push({
        tenant_id: integration.tenant_id,
        tenant_name: tenantName,
        provider: "melhor_envio",
        success: true,
        action: "refreshed",
        expires_at: expiresAt.toISOString(),
      });

      await new Promise(r => setTimeout(r, 300));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro desconhecido";
      results.push({
        tenant_id: integration.tenant_id,
        tenant_name: tenantName,
        provider: "melhor_envio",
        success: false,
        error: msg,
      });
    }
  }

  return results;
}

// ======================== MAIN HANDLER ========================
serve(async (req) => {
  // ===== Seção: Ponto de entrada HTTP =====
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    console.log("[refresh-tokens] Starting proactive token renewal...");

    // Mapa id -> nome das empresas, só para deixar o resumo e os logs legíveis
    // Build tenant name map
    const { data: tenants } = await supabase.from("tenants").select("id, name");
    const tenantMap = new Map((tenants || []).map((t: any) => [t.id, t.name]));

    // Run both refreshes in parallel
    const [blingResults, meResults] = await Promise.all([
      refreshBlingTokens(supabase, tenantMap),
      refreshMelhorEnvioTokens(supabase, tenantMap),
    ]);

    // Monta o resumo com as contagens (renovados, pulados, desativados, erros)
    const allResults = [...blingResults, ...meResults];
    const successCount = allResults.filter(r => r.success).length;
    const errorCount = allResults.filter(r => !r.success).length;
    const refreshedCount = allResults.filter(r => r.action === "refreshed").length;
    const skippedCount = allResults.filter(r => r.action === "skipped").length;
    const deactivatedCount = allResults.filter(r => r.action === "deactivated").length;

    const summary = {
      message: "Renovação proativa de tokens concluída",
      processed: allResults.length,
      refreshed: refreshedCount,
      skipped: skippedCount,
      deactivated: deactivatedCount,
      success: successCount,
      errors: errorCount,
      timestamp: new Date().toISOString(),
      results: allResults,
    };

    console.log(`[refresh-tokens] Done: ${refreshedCount} refreshed, ${skippedCount} skipped, ${errorCount} errors, ${deactivatedCount} deactivated`);

    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("[refresh-tokens] General error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Erro desconhecido", timestamp: new Date().toISOString() }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
