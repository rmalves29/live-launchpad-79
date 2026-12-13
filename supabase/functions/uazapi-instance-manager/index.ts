/**
 * Edge function "uazapi-instance-manager" — gerencia a conexão de WhatsApp da loja pela UAZAPI.
 * Quem chama: telas src/pages/whatsapp/ConexaoZAPI.tsx e src/pages/sendflow/Index.tsx (login da loja,
 * conferido por authorizeTenantCaller).
 * Ações: provision (cria a conexão automática com o token de administrador da plataforma e devolve o QR Code),
 * save_credentials (grava URL/token digitados), init_instance, status (atualiza o telefone conectado),
 * qrcode/connect, disconnect, reconfigure_webhook (aponta o webhook para a função uazapi-webhook).
 * Tabela: integration_whatsapp. Chamadas à UAZAPI ficam em _shared/uazapi-api.ts.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { authorizeTenantCaller, guardResponse } from "../_shared/auth-guard.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  connectInstance,
  getInstanceStatus,
  disconnectInstance,
  createInstance,
  setWebhook,
  type UazapiConfig,
} from "../_shared/uazapi-api.ts";

/** Cabeçalhos CORS: chamada direto do navegador. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Conexão da Manuela/Jarvis: é nela que fica o admin token da uazapi usado para criar as conexões das lojas.
const PLATFORM_UAZAPI_TENANT_ID = "a7a1e5c0-7a2c-4b6e-9a11-0a1a2b3c4d5e";

/** Nome da instância na uazapi: o nome digitado pela loja + o começo do tenant_id (único). */
export function instanceNameFor(name: unknown, tenantId: string): string {
  const base = String(name || "loja").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "loja";
  return `${base}-${String(tenantId).slice(0, 8)}`;
}

/** Resposta JSON com os cabeçalhos CORS. */
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

// ===== Seção: Entrada da função =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // ATENÇÃO: o usuário lido aqui não é usado depois (quem valida o acesso é a checagem logo abaixo).
    const authHeader = req.headers.get("Authorization") || "";
    const { data: { user } } = await supabase.auth.getUser(authHeader.replace("Bearer ", ""));

    const body = await req.json();
    const { action, tenant_id } = body;
    if (!tenant_id) return json({ error: "tenant_id obrigatório" }, 400);

    const guard = await authorizeTenantCaller(req, supabase, tenant_id);
    if (!guard.ok) return json({ error: guard.error }, guard.status);

    // Conexão atual da loja (se já tiver URL e token da UAZAPI)
    const { data: integration } = await supabase
      .from("integration_whatsapp")
      .select("id, uazapi_url, uazapi_token, uazapi_admin_token, provider")
      .eq("tenant_id", tenant_id)
      .maybeSingle();

    const cfg: UazapiConfig | null = integration?.uazapi_url && integration?.uazapi_token
      ? { url: integration.uazapi_url, token: integration.uazapi_token }
      : null;

    switch (action) {
      case "provision": {
        // Conexão automática (02/12/2026): a loja digita um nome e clica em Gerar QR Code; o servidor cria a
        // instância na uazapi com o admin token da plataforma (guardado na conexão da Manuela/Jarvis, nunca
        // copiado para a loja), grava a conexão da loja, liga o webhook e já devolve o QR Code.
        let conn = cfg;
        if (!conn) {
          const { data: platform } = await supabase.from("integration_whatsapp")
            .select("uazapi_url, uazapi_admin_token").eq("tenant_id", PLATFORM_UAZAPI_TENANT_ID).maybeSingle();
          if (!platform?.uazapi_url || !platform?.uazapi_admin_token) {
            return json({ error: "Servidor de WhatsApp da plataforma não configurado. Fale com o suporte." }, 500);
          }
          const instName = instanceNameFor(body.name, tenant_id);
          const created = await createInstance({ url: platform.uazapi_url, adminToken: platform.uazapi_admin_token }, instName,
            String(body.name || instName).slice(0, 60));
          if (!created.success || !created.token) return json({ error: created.error || "Falha ao criar a conexão" }, 500);
          const payload = {
            uazapi_url: String(platform.uazapi_url).replace(/\/+$/, ""),
            uazapi_token: created.token,
            provider: "uazapi",
            is_active: true,
            updated_at: new Date().toISOString(),
          };
          const { error: saveErr } = integration?.id
            ? await supabase.from("integration_whatsapp").update(payload).eq("id", integration.id)
            : await supabase.from("integration_whatsapp").insert({
              tenant_id, ...payload, instance_name: instName, webhook_secret: crypto.randomUUID(),
            });
          if (saveErr) return json({ error: `Conexão criada, mas não foi possível salvar: ${saveErr.message}` }, 500);
          conn = { url: payload.uazapi_url, token: created.token };
          await setWebhook(conn, `${supabaseUrl}/functions/v1/uazapi-webhook`);
        }
        const qr = await connectInstance(conn, body.phone);
        if (qr.error) return json({ error: qr.error }, 500);
        return json({ success: true, created: !cfg, qrCode: qr.qrcode, pairCode: qr.paircode, status: qr.status });
      }

      // ----- save_credentials: grava URL/token informados manualmente e liga o webhook -----
      case "save_credentials": {
        const { uazapi_url, uazapi_token, uazapi_admin_token } = body;
        if (!uazapi_url || !uazapi_token) return json({ error: "uazapi_url e uazapi_token são obrigatórios" }, 400);
        const payload: Record<string, unknown> = {
          uazapi_url: String(uazapi_url).replace(/\/+$/, ""),
          uazapi_token,
          uazapi_admin_token: uazapi_admin_token || null,
          provider: "uazapi",
          is_active: true,
          updated_at: new Date().toISOString(),
        };
        if (integration?.id) {
          const { error: upErr } = await supabase.from("integration_whatsapp").update(payload).eq("id", integration.id);
          if (upErr) {
            console.error("[uazapi-instance-manager] update falhou:", upErr.message);
            return json({ error: `Não foi possível salvar as credenciais: ${upErr.message}` }, 500);
          }
        } else {
          // instance_name é UNIQUE na tabela: um nome fixo ("uazapi") só servia para a primeira loja.
          // Cada loja ganha o seu, derivado do tenant_id.
          const { error: insErr } = await supabase.from("integration_whatsapp").insert({
            tenant_id,
            ...payload,
            instance_name: `uazapi-${String(tenant_id).slice(0, 8)}`,
            webhook_secret: crypto.randomUUID(),
          });
          if (insErr) {
            console.error("[uazapi-instance-manager] insert falhou:", insErr.message);
            return json({ error: `Não foi possível salvar as credenciais: ${insErr.message}` }, 500);
          }
        }
        // Configurar webhook automaticamente
        const newCfg: UazapiConfig = { url: String(payload.uazapi_url), token: String(payload.uazapi_token) };
        const webhookUrl = `${supabaseUrl}/functions/v1/uazapi-webhook`;
        const hk = await setWebhook(newCfg, webhookUrl);
        return json({ success: true, webhook: hk });
      }

      // ----- init_instance: cria uma instância com o token de administrador que a própria loja salvou -----
      case "init_instance": {
        // Cria uma nova instância usando admintoken
        const { name } = body;
        if (!integration?.uazapi_url || !integration?.uazapi_admin_token) {
          return json({ error: "URL da uazapi e admin token são obrigatórios para criar instância" }, 400);
        }
        const instName = (name || `tenant-${tenant_id.slice(0, 8)}`).toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 40);
        const result = await createInstance({ url: integration.uazapi_url, adminToken: integration.uazapi_admin_token }, instName);
        if (!result.success) return json({ error: result.error || "Falha ao criar instância", raw: result.raw }, 500);
        await supabase.from("integration_whatsapp").update({
          uazapi_token: result.token,
          provider: "uazapi",
          is_active: true,
          updated_at: new Date().toISOString(),
        }).eq("id", integration.id);

        const newCfg: UazapiConfig = { url: integration.uazapi_url, token: result.token! };
        const webhookUrl = `${supabaseUrl}/functions/v1/uazapi-webhook`;
        await setWebhook(newCfg, webhookUrl);
        return json({ success: true, instance_name: instName, token: result.token });
      }

      // ----- status: consulta se está conectado e salva o telefone conectado -----
      case "status": {
        if (!cfg) return json({ connected: false, status: "not_configured" });
        const result = await getInstanceStatus(cfg);
        // Atualizar telefone conectado
        if (result.connected && result.user?.phone && integration?.id) {
          await supabase.from("integration_whatsapp").update({
            connected_phone: result.user.phone,
            last_status_check: new Date().toISOString(),
          }).eq("id", integration.id);
        }
        return json(result);
      }

      // ----- qrcode/connect: gera QR Code ou código de pareamento -----
      case "qrcode":
      case "connect": {
        if (!cfg) return json({ error: "Credenciais uazapi não configuradas" }, 400);
        const result = await connectInstance(cfg, body.phone);
        if (result.error) return json({ error: result.error }, 500);
        return json({ success: true, qrCode: result.qrcode, pairCode: result.paircode, status: result.status });
      }

      // ----- disconnect: desconecta o WhatsApp -----
      case "disconnect": {
        if (!cfg) return json({ error: "Credenciais uazapi não configuradas" }, 400);
        const result = await disconnectInstance(cfg);
        return json(result);
      }

      // ----- reconfigure_webhook: aponta de novo o webhook para a função uazapi-webhook -----
      case "reconfigure_webhook": {
        if (!cfg) return json({ error: "Credenciais uazapi não configuradas" }, 400);
        const webhookUrl = `${supabaseUrl}/functions/v1/uazapi-webhook`;
        const result = await setWebhook(cfg, webhookUrl);
        return json({ ...result, webhook_url: webhookUrl });
      }

      default:
        return json({ error: `Action inválida: ${action}` }, 400);
    }
  } catch (e: any) {
    console.error("[uazapi-instance-manager] Error:", e.message);
    return json({ error: e.message }, 500);
  }
});
