/**
 * zapi-send-tracking — manda ao cliente, pelo WhatsApp, a mensagem com o código de rastreio do pedido.
 *
 * Quem chama: gatilho do banco (sem cabeçalho authorization) quando o pedido recebe rastreio postado,
 *   ou o painel/outras funções (com authorization). Corpo: order_id, tenant_id, tracking_code, shipped_at.
 *
 * Regras importantes:
 *   - Só envia se a integração de frete confirmou a postagem (tracking_posted verdadeiro) e se o código
 *     recebido for igual ao gravado no pedido. Caso contrário, responde "bloqueado" sem enviar.
 *   - Respeita o template TRACKING da loja (pode estar desligado) e a configuração da Loja da Live.
 *   - Push primeiro: se o cliente tiver push ativo, manda push e NÃO manda WhatsApp.
 *   - Chamada vinda do painel recebe pausa anti-bloqueio e variação no texto; chamada do gatilho não espera.
 *
 * Tabelas: orders, integration_whatsapp, whatsapp_templates, whatsapp_messages.
 * APIs externas: uazapi ou Z-API (conforme o provedor da loja).
 */
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { liveTemplateOverride } from "../_shared/live-whatsapp.ts";
import {
  antiBlockDelayLive,
  logAntiBlockDelay,
  addMessageVariation,
  simulateTyping,
} from "../_shared/anti-block-delay.ts";
import {
  sendText as uazSendText,
  sendPresenceAvailable,
  sendPresenceComposing,
  calcTypingDuration,
} from "../_shared/uazapi-api.ts";
import { tryPushBeforeWhatsApp } from "../_shared/push-fallback.ts";
import { observeCaller } from "../_shared/internal-auth.ts";

// Cabeçalhos CORS para chamadas vindas do navegador.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  observeCaller(req, "zapi-send-tracking"); // etapa 4.4: só registra quem chama (não bloqueia)

  try {
    // Sem cabeçalho authorization = chamada feita pelo gatilho do banco (precisa ser rápida, sem pausas longas).
    const { order_id, tenant_id, tracking_code, shipped_at } = await req.json();
    const isDbTriggerCall = !req.headers.get("authorization");

    console.log("[TRACKING] Iniciando envio:", { order_id, tenant_id, tracking_code });

    // Valida os parâmetros obrigatórios.
    if (!order_id || !tenant_id || !tracking_code) {
      return new Response(JSON.stringify({ success: false, error: "Parâmetros obrigatórios: order_id, tenant_id, tracking_code" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // ===== Seção: Busca do pedido e travas de segurança =====
    const { data: order, error: orderError } = await supabase
      .from("orders")
      .select("id, tenant_id, customer_phone, customer_name, total_amount, unique_order_id, melhor_envio_tracking_code, tracking_posted, shipped_at")
      .eq("id", order_id)
      .eq("tenant_id", tenant_id)
      .single();

    if (orderError || !order) {
      return new Response(JSON.stringify({ success: false, error: "Pedido não encontrado" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Regra central e obrigatória para qualquer integração atual ou futura:
    // receber/gravar o código não significa que a encomenda foi postada.
    // A mensagem só pode sair depois de a integração confirmar tracking_posted.
    const storedTrackingCode = String(order.melhor_envio_tracking_code || "").trim();
    if (order.tracking_posted !== true) {
      console.log("[TRACKING] Envio bloqueado: postagem ainda não confirmada", { order_id, tenant_id });
      return new Response(JSON.stringify({
        success: false,
        blocked: true,
        error: "Mensagem bloqueada: a integração ainda não confirmou a postagem",
      }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    if (!storedTrackingCode || storedTrackingCode !== String(tracking_code).trim()) {
      console.log("[TRACKING] Envio bloqueado: código não confere com o pedido", { order_id, tenant_id });
      return new Response(JSON.stringify({
        success: false,
        blocked: true,
        error: "Mensagem bloqueada: código de rastreio divergente",
      }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ===== Seção: Credenciais do WhatsApp =====
    // Sem integração ativa: grava um log de falha em whatsapp_messages e encerra.
    const { data: integration } = await supabase
      .from("integration_whatsapp")
      .select("zapi_instance_id, zapi_token, zapi_client_token, uazapi_url, uazapi_token, provider")
      .eq("tenant_id", tenant_id)
      .eq("is_active", true)
      .maybeSingle();

    if (!integration) {
      await supabase.from("whatsapp_messages").insert({
        tenant_id, phone: order.customer_phone,
        message: "FALHA ao enviar rastreio " + tracking_code + " - Integração não configurada",
        type: "system_log", order_id: order.id, created_at: new Date().toISOString(),
      });
      return new Response(JSON.stringify({ success: false, error: "Integração WhatsApp não configurada" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Confere se o provedor escolhido (uazapi ou Z-API) tem as credenciais completas.
    const provider = integration.provider || "zapi";
    if (provider === "uazapi" && (!integration.uazapi_url || !integration.uazapi_token)) {
      return new Response(JSON.stringify({ success: false, error: "Credenciais uazapi incompletas" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    if (provider === "zapi" && (!integration.zapi_instance_id || !integration.zapi_token)) {
      return new Response(JSON.stringify({ success: false, error: "Credenciais Z-API incompletas" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ===== Seção: Montagem do texto =====
    // Template TRACKING da loja (tabela whatsapp_templates).
    const { data: template } = await supabase
      .from("whatsapp_templates")
      .select("content, is_active")
      .eq("tenant_id", tenant_id)
      .eq("type", "TRACKING")
      .maybeSingle();

    // Pedido da Loja da Live: o lojista pode desligar a mensagem ou trocar o texto (Loja da Live > WhatsApp).
    const liveCfg = await liveTemplateOverride(supabase, tenant_id, order_id, "TRACKING");
    if ((template && template.is_active === false) || (liveCfg.isLive && liveCfg.disabled)) {
      console.log("[zapi-send-tracking] SKIPPED: template TRACKING está desativado para o tenant", tenant_id);
      return new Response(JSON.stringify({ success: true, skipped: "template_disabled" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Texto padrão, usado quando a loja não tem template próprio.
    const defaultTemplate = "Seu pedido *#{{order_id}}* foi enviado!\n\nCódigo de Rastreio: *{{tracking_code}}*\nData de Envio: {{shipped_at}}\n\nRastreie em: https://www.melhorrastreio.com.br/rastreio/{{tracking_code}}";
    let messageContent = (liveCfg.isLive && liveCfg.content) || template?.content || defaultTemplate;

    // Data de envio: usa a gravada no pedido; se não houver, a recebida; senão, hoje (horário de São Paulo).
    const confirmedShippedAt = order.shipped_at || shipped_at;
    const shippedDate = confirmedShippedAt
      ? new Date(confirmedShippedAt).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
      : new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
    const customerName = order.customer_name ? ", " + order.customer_name : "";
    // Troca as variáveis do template pelos dados reais do pedido.
    messageContent = messageContent
      .replace(/\{\{customer_name\}\}/g, customerName)
      .replace(/\{\{order_id\}\}/g, order.unique_order_id || String(order.id))
      .replace(/\{\{tracking_code\}\}/g, tracking_code)
      .replace(/\{\{shipped_at\}\}/g, shippedDate);

    // Telefone só com dígitos e DDI 55.
    let phone = order.customer_phone.replace(/\D/g, "");
    if (!phone.startsWith("55")) phone = "55" + phone;

    // Push-first: se o cliente tiver assinatura ativa e template habilitado, envia push e SUPRIME o WhatsApp.
    const pushSent = await tryPushBeforeWhatsApp({
      tenantId: tenant_id,
      templateType: "tracking_code",
      customerPhone: order.customer_phone,
      vars: {
        nome: order.customer_name || "Cliente",
        customer_name: order.customer_name || "",
        order_id: order.unique_order_id || String(order.id),
        tracking_code,
        shipped_at: shippedDate,
      },
    });
    if (pushSent) {
      return new Response(JSON.stringify({ success: true, push_sent: true, whatsapp_sent: false }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ===== Seção: Envio pelo WhatsApp =====
    let sendSuccess = false;
    let msgId: string | null = null;

    if (provider === "uazapi") {
      // uazapi: mostra "online" e "digitando" antes de enviar o texto.
      const cfg = { url: integration.uazapi_url!, token: integration.uazapi_token! };
      if (!isDbTriggerCall) messageContent = addMessageVariation(messageContent);
      await sendPresenceAvailable(cfg, phone);
      await (await import("../_shared/uazapi-api.ts")).runTypingSegments(cfg, phone, messageContent.length);
      const result = await uazSendText(cfg, phone, messageContent);
      sendSuccess = result.success;
      msgId = result.messageId || null;
    } else {
      // Z-API: no envio manual, simula digitação, espera a pausa anti-bloqueio e varia o texto.
      if (!isDbTriggerCall) {
        await simulateTyping(integration.zapi_instance_id, integration.zapi_token, integration.zapi_client_token, phone, messageContent.length, true);
        const delayMs = await antiBlockDelayLive();
        logAntiBlockDelay("zapi-send-tracking", delayMs);
        messageContent = addMessageVariation(messageContent);
      }
      const zapiUrl = "https://api.z-api.io/instances/" + integration.zapi_instance_id + "/token/" + integration.zapi_token + "/send-text";
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (integration.zapi_client_token) headers["Client-Token"] = integration.zapi_client_token;

      // Timeout curto (4 s) quando vem do gatilho do banco, para não travar a transação.
      const zapiResponse = await fetch(zapiUrl, {
        method: "POST", headers,
        signal: AbortSignal.timeout(isDbTriggerCall ? 4000 : 15000),
        body: JSON.stringify({ phone, message: messageContent }),
      });
      const zapiResult = await zapiResponse.json();
      sendSuccess = zapiResponse.ok;
      msgId = zapiResult.messageId || null;
    }

    // ===== Seção: Registro no histórico =====
    await supabase.from("whatsapp_messages").insert({
      tenant_id, phone: order.customer_phone, message: messageContent,
      type: "outgoing", order_id: order.id, sent_at: new Date().toISOString(),
      zapi_message_id: msgId, delivery_status: sendSuccess ? "SENT" : "FAILED",
    });

    return new Response(JSON.stringify({ success: sendSuccess, messageId: msgId }),
      { status: sendSuccess ? 200 : 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return new Response(JSON.stringify({ success: false, error: msg }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
