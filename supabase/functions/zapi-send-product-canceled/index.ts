/**
 * zapi-send-product-canceled — avisa o cliente pelo WhatsApp que um produto foi cancelado/removido do pedido dele.
 *
 * Quem chama: gatilhos do banco e telas do painel quando um item sai do carrinho/pedido.
 * Corpo: tenant_id, customer_phone, product_name e (opcional) product_code.
 *
 * Passos: valida o corpo → confere a loja → lê credenciais (integration_whatsapp; respeita a chave
 *   "enviar aviso de produto cancelado") → limite de mensagens por minuto da loja → template PRODUCT_CANCELED
 *   → push primeiro (se enviou push, não manda WhatsApp) → consentimento V2 → espera anti-bloqueio → envia
 *   pela uazapi ou Z-API → registra em whatsapp_messages.
 *
 * Tabelas: tenants, integration_whatsapp, whatsapp_templates, whatsapp_messages (e as de consentimento via consent-v2).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkConsent, logSkipped } from "../_shared/consent-v2.ts";
import {
  antiBlockDelayLive,
  logAntiBlockDelay,
  addMessageVariation,
  getThrottleDelay,
  checkTenantRateLimit,
  simulateTyping,
} from "../_shared/anti-block-delay.ts";
import {
  sendText as uazSendText,
  sendPresenceAvailable,
  runTypingSegments,
  type UazapiConfig,
} from "../_shared/uazapi-api.ts";
import { tryPushBeforeWhatsApp } from "../_shared/push-fallback.ts";
import { observeCaller } from "../_shared/internal-auth.ts";

// Cabeçalhos CORS (aceita também o cabeçalho x-webhook-secret).
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-webhook-secret",
};

// Endereço base da API da Z-API.
const ZAPI_BASE_URL = "https://api.z-api.io";

// Formato do corpo da requisição.
interface ProductCanceledRequest {
  tenant_id: string;
  customer_phone: string;
  product_name: string;
  product_code?: string;
}

// Verificação de chamada interna: aceita se vier com a chave de serviço ou do próprio domínio do Supabase.
// ATENÇÃO: no fim sempre devolve verdadeiro (só registra um aviso), então na prática nunca bloqueia ninguém.
function validateInternalRequest(req: Request): boolean {
  const authHeader = req.headers.get("authorization");
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (authHeader && supabaseServiceKey && authHeader.includes(supabaseServiceKey.substring(0, 50))) return true;
  const origin = req.headers.get("origin") || req.headers.get("referer") || "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  if (supabaseUrl && origin.includes(new URL(supabaseUrl).hostname)) return true;
  console.log("[zapi-send-product-canceled] Warning: Request without internal validation markers");
  return true;
}

// Lê a integração WhatsApp ativa da loja. Devolve null se faltar credencial, um marcador "desligado"
// se a loja desativou este aviso, ou os dados do provedor (uazapi ou Z-API).
async function getCredentials(supabase: any, tenantId: string) {
  const { data, error } = await supabase
    .from("integration_whatsapp")
    .select("zapi_instance_id, zapi_token, zapi_client_token, uazapi_url, uazapi_token, provider, is_active, send_product_canceled_msg")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .maybeSingle();

  if (error || !data) return null;
  if (data.send_product_canceled_msg === false) return { disabled: true };

  const provider = data.provider || "zapi";
  if (provider === "uazapi") {
    if (!data.uazapi_url || !data.uazapi_token) return null;
    return { provider: "uazapi" as const, uaz: { url: data.uazapi_url, token: data.uazapi_token } as UazapiConfig, disabled: false };
  }
  if (!data.zapi_instance_id || !data.zapi_token) return null;
  return {
    provider: "zapi" as const,
    instanceId: data.zapi_instance_id,
    token: data.zapi_token,
    clientToken: data.zapi_client_token || "",
    disabled: false,
  };
}

// Busca o template PRODUCT_CANCELED da loja; se estiver desativado avisa, se não existir usa um texto padrão.
async function getTemplate(supabase: any, tenantId: string): Promise<{ disabled: boolean; content: string | null }> {
  const { data: template } = await supabase
    .from("whatsapp_templates")
    .select("content, is_active")
    .eq("tenant_id", tenantId)
    .eq("type", "PRODUCT_CANCELED")
    .maybeSingle();
  if (template && template.is_active === false) return { disabled: true, content: null };
  if (template?.content) return { disabled: false, content: template.content };
  return { disabled: false, content: "O produto \"{{produto}}\" foi cancelado do seu pedido.\n\nQualquer duvida, entre em contato conosco." };
}

// Limpa o telefone (só dígitos, sem zeros à esquerda) e garante o DDI 55.
function formatPhoneNumber(phone: string): string {
  let cleaned = phone.replace(/\D/g, "").replace(/^0+/, "");
  if (!cleaned.startsWith("55")) cleaned = "55" + cleaned;
  return cleaned;
}

// Troca as variáveis do template (produto e código) pelos dados recebidos.
function formatMessage(template: string, data: ProductCanceledRequest): string {
  let productDisplay = data.product_name;
  if (data.product_code) productDisplay = data.product_name + " (" + data.product_code + ")";
  return template
    .replace(/\{\{produto\}\}/g, productDisplay)
    .replace(/\{\{codigo\}\}/g, data.product_code || "");
}

// Valida o corpo: campos obrigatórios, nome até 200 caracteres e telefone entre 10 e 15 dígitos.
function validateRequest(body: any): body is ProductCanceledRequest {
  if (!body || typeof body !== "object") return false;
  if (!body.tenant_id || typeof body.tenant_id !== "string") return false;
  if (!body.customer_phone || typeof body.customer_phone !== "string") return false;
  if (!body.product_name || typeof body.product_name !== "string") return false;
  if (body.product_name.length > 200) return false;
  if (body.customer_phone.replace(/\D/g, "").length < 10) return false;
  if (body.customer_phone.replace(/\D/g, "").length > 15) return false;
  return true;
}

// ===== Seção: Entrada e validações =====
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  observeCaller(req, "zapi-send-product-canceled"); // etapa 4.4: só registra quem chama (não bloqueia)

  const timestamp = new Date().toISOString();

  try {
    if (!validateInternalRequest(req)) {
      return new Response(JSON.stringify({ error: "Nao autorizado" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const body = await req.json();
    if (!validateRequest(body)) {
      return new Response(JSON.stringify({ error: "Dados invalidos ou incompletos" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const { tenant_id, customer_phone, product_name, product_code } = body;
    console.log("[" + timestamp + "] [zapi-send-product-canceled] Processing for tenant " + tenant_id);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Confere se a loja existe.
    const { data: tenant, error: tenantError } = await supabase.from("tenants").select("id").eq("id", tenant_id).maybeSingle();
    if (tenantError || !tenant) {
      return new Response(JSON.stringify({ error: "Tenant nao encontrado", sent: false }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ===== Seção: Credenciais, limite e template =====
    const credentials = await getCredentials(supabase, tenant_id);
    if (!credentials) {
      return new Response(JSON.stringify({ error: "WhatsApp nao configurado", sent: false }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    if (credentials.disabled) {
      return new Response(JSON.stringify({ sent: false, disabled: true }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Limite de mensagens por minuto por loja (anti-bloqueio, contado na memória da função).
    if (!checkTenantRateLimit(tenant_id)) {
      return new Response(JSON.stringify({ sent: false, rateLimited: true }), { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const templateResult = await getTemplate(supabase, tenant_id);
    if (templateResult.disabled) {
      console.log("[zapi-send-product-canceled] SKIPPED: template PRODUCT_CANCELED está desativado para o tenant", tenant_id);
      return new Response(JSON.stringify({ sent: false, disabled: true }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Monta o texto final, com uma pequena variação para não parecer mensagem repetida.
    const template = templateResult.content!;
    const baseMessage = formatMessage(template, body);
    const message = addMessageVariation(baseMessage);
    const formattedPhone = formatPhoneNumber(customer_phone);

    // Push-first: se o cliente tiver assinatura ativa e template habilitado, envia push e SUPRIME o WhatsApp.
    const pushSent = await tryPushBeforeWhatsApp({
      tenantId: tenant_id,
      templateType: "cart_item_removed",
      customerPhone: customer_phone,
      vars: {
        produto: product_name + (product_code ? " (" + product_code + ")" : ""),
        codigo: product_code || "",
      },
    });
    if (pushSent) {
      return new Response(JSON.stringify({ sent: false, push_sent: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }


    // ===== Seção: Consentimento e espera =====
    // CONSENT V2: respeita bloqueio (waiting_reply/blocked)
    const consent = await checkConsent(supabase, tenant_id, formattedPhone);
    if (!consent.allow) {
      await logSkipped(supabase, tenant_id, formattedPhone, "product_canceled", consent.reason, product_name + " (" + product_code + ")");
      console.log("[zapi-send-product-canceled] SKIPPED por consentimento (" + consent.reason + "):", formattedPhone);
      return new Response(JSON.stringify({ sent: false, skipped: "consent_" + consent.reason }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Se o mesmo telefone recebeu mensagem há pouco, esta chamada espera alguns segundos antes de seguir.
    const throttleDelay = await getThrottleDelay(formattedPhone);
    if (throttleDelay > 0) console.log("[zapi-send-product-canceled] Throttle delay: " + (throttleDelay / 1000).toFixed(1) + "s");

    // ===== Seção: Envio pelo WhatsApp =====
    let sendOk = false;

    if (credentials.provider === "uazapi") {
      // uazapi: mostra "online" e "digitando" antes de enviar.
      await sendPresenceAvailable(credentials.uaz, formattedPhone);
      await runTypingSegments(credentials.uaz, formattedPhone, message.length);
      const result = await uazSendText(credentials.uaz, formattedPhone, message);
      sendOk = result.success;
    } else {
      // Z-API: simula digitação e aplica a pausa anti-bloqueio antes de enviar.
      await simulateTyping(credentials.instanceId, credentials.token, credentials.clientToken, formattedPhone, message.length, true);
      const delayMs = await antiBlockDelayLive();
      logAntiBlockDelay("zapi-send-product-canceled", delayMs);

      const sendUrl = ZAPI_BASE_URL + "/instances/" + credentials.instanceId + "/token/" + credentials.token + "/send-text";
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (credentials.clientToken) headers["Client-Token"] = credentials.clientToken;

      const response = await fetch(sendUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({ phone: formattedPhone, message }),
      });
      const responseText = await response.text();
      console.log("[zapi-send-product-canceled] Response: " + response.status + " - " + responseText.substring(0, 200));
      sendOk = response.ok;
    }

    // ===== Seção: Registro no histórico =====
    await supabase.from("whatsapp_messages").insert({
      tenant_id,
      phone: formattedPhone,
      message: message.substring(0, 500),
      type: "outgoing",
      product_name: product_name.substring(0, 100),
      sent_at: new Date().toISOString(),
      delivery_status: sendOk ? "SENT" : "FAILED",
    });

    return new Response(JSON.stringify({ sent: sendOk }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (error: any) {
    console.error("[zapi-send-product-canceled] Error:", error.message);
    return new Response(JSON.stringify({ error: error.message, sent: false }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});