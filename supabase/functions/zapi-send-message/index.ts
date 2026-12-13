/**
 * zapi-send-message — envia UMA mensagem avulsa de WhatsApp (texto, imagem ou documento) para um número ou grupo.
 *
 * Quem chama: telas e outras funções do sistema que precisam mandar uma mensagem solta
 *   (ex.: envio manual pelo painel, avisos pontuais). Mensagens automáticas de pedido usam as funções zapi-send-* próprias.
 * Corpo esperado: tenant_id, phone, message e, opcionalmente, mediaUrl, caption e messageType.
 *
 * Caminho do envio:
 *   1. Se a loja for a "orderzap" com WhatsApp oficial, tenta primeiro a função whatsapp-official-send.
 *   2. Senão (ou se falhar), lê as credenciais da tabela integration_whatsapp e escolhe o provedor:
 *      uazapi (simula "digitando" antes) ou Z-API (simulateTyping da pausa anti-bloqueio).
 *   3. Registra a mensagem enviada na tabela whatsapp_messages (status SENT ou FAILED).
 *
 * Tabelas: integration_whatsapp, tenants, whatsapp_messages. APIs externas: Z-API e uazapi.
 * Segurança: observeCaller só registra quem chamou (não bloqueia a chamada).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { simulateTyping } from "../_shared/anti-block-delay.ts";
import { observeCaller } from "../_shared/internal-auth.ts";
import {
  sendText as uazSendText,
  sendImage as uazSendImage,
  sendDocument as uazSendDocument,
  sendPresenceAvailable,
  sendPresenceComposing,
  calcTypingDuration,
  type UazapiConfig,
} from "../_shared/uazapi-api.ts";

// Cabeçalhos CORS para o navegador conseguir chamar a função.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Endereço base da API da Z-API.
const ZAPI_BASE_URL = "https://api.z-api.io";

// Formato do corpo da requisição que a função recebe.
interface SendMessageRequest {
  tenant_id: string;
  phone: string;
  message: string;
  mediaUrl?: string;
  caption?: string;
  messageType?: "text" | "image" | "document";
}

// Resultado da busca de credenciais: uazapi, Z-API ou um erro com a mensagem.
type Credentials =
  | { provider: "uazapi"; cfg: UazapiConfig }
  | { provider: "zapi"; instanceId: string; token: string; clientToken: string }
  | { error: string };

// Busca a integração WhatsApp ativa da loja e devolve as credenciais do provedor configurado (uazapi ou Z-API).
// Se faltar algo, devolve um objeto com a mensagem de erro.
async function getCredentials(supabase: any, tenantId: string): Promise<Credentials> {
  const { data, error } = await supabase
    .from("integration_whatsapp")
    .select("zapi_instance_id, zapi_token, zapi_client_token, uazapi_url, uazapi_token, provider, is_active")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .maybeSingle();

  if (error) return { error: "Erro ao buscar credenciais" };
  if (!data) return { error: "Integração WhatsApp não configurada" };

  // Sem provedor definido, assume Z-API (padrão antigo).
  const provider = data.provider || "zapi";
  if (provider === "uazapi") {
    if (!data.uazapi_url || !data.uazapi_token) return { error: "Credenciais uazapi incompletas" };
    return { provider: "uazapi", cfg: { url: data.uazapi_url, token: data.uazapi_token } };
  }
  if (!data.zapi_instance_id || !data.zapi_token) return { error: "Credenciais Z-API incompletas" };
  return {
    provider: "zapi",
    instanceId: data.zapi_instance_id,
    token: data.zapi_token,
    clientToken: data.zapi_client_token || "",
  };
}

// Limpa o telefone (só dígitos, sem zeros à esquerda) e garante o DDI 55 do Brasil.
function formatPhoneNumber(phone: string): string {
  let cleaned = phone.replace(/\D/g, "").replace(/^0+/, "");
  if (!cleaned.startsWith("55")) cleaned = "55" + cleaned;
  return cleaned;
}

// Diz se o destino é um grupo do WhatsApp (termina em @g.us ou -group).
function isGroupJid(phone: string): boolean {
  return phone.includes("@g.us") || /-group$/i.test(phone);
}

// Converte o identificador do grupo para o formato que cada provedor aceita (uazapi: @g.us; Z-API: -group).
function normalizeGroupJid(phone: string, provider: "zapi" | "uazapi"): string {
  const id = phone.replace("@g.us", "").replace(/-group$/i, "");
  if (provider === "uazapi") return id + "@g.us";
  return id + "-group"; // Z-API native format
}

// ===== Seção: Entrada da requisição =====
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  observeCaller(req, "zapi-send-message"); // etapa 4.4: só registra quem chama (não bloqueia)

  try {
    // Lê o corpo e valida os campos obrigatórios.
    const body: SendMessageRequest = await req.json();
    const { tenant_id, phone, message, mediaUrl, caption, messageType = "text" } = body;

    if (!tenant_id || !phone || !message) {
      return new Response(JSON.stringify({ error: "tenant_id, phone e message são obrigatórios" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Cliente do banco com chave de serviço (ignora RLS).
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Loja "orderzap" com WhatsApp oficial: tenta enviar pela API oficial; se falhar, segue pelo caminho normal abaixo.
    const isGroup = isGroupJid(phone);
    if (!isGroup) {
      const { data: tenantRow } = await supabase.from("tenants").select("whatsapp_provider, slug").eq("id", tenant_id).maybeSingle();
      const slug = (tenantRow as any)?.slug;
      const wp = (tenantRow as any)?.whatsapp_provider;
      if (wp === "official" && slug === "orderzap") {
        const { data: routed, error: routedErr } = await supabase.functions.invoke("whatsapp-official-send", { body: { tenant_id, phone, message, mediaUrl, caption, messageType } });
        if (!routedErr && routed) return new Response(JSON.stringify(routed), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
        console.error("[zapi-send-message] Official API failed:", routedErr?.message);
      }
    }

    // ===== Seção: Credenciais e formatação do destino =====
    const credentials = await getCredentials(supabase, tenant_id);
    if ("error" in credentials) {
      return new Response(JSON.stringify({ error: credentials.error, sent: false }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const formattedPhone = isGroup
      ? normalizeGroupJid(phone, credentials.provider)
      : formatPhoneNumber(phone);
    // IDs devolvidos pelo provedor, guardados no histórico para acompanhar a entrega.
    let sendOk = false;
    let zapiMessageId: string | null = null;
    let zapiZaapId: string | null = null;

    // ===== Seção: Envio pela uazapi =====
    // Para contato individual, mostra "online" e "digitando" por um tempo proporcional ao tamanho do texto (anti-bloqueio).
    if (credentials.provider === "uazapi") {
      if (!isGroup) {
        await sendPresenceAvailable(credentials.cfg, formattedPhone);
        await (await import("../_shared/uazapi-api.ts")).runTypingSegments(credentials.cfg, formattedPhone, message.length);
      }
      // Escolhe o tipo de envio: imagem, documento ou texto.
      let result: { success: boolean; messageId?: string; error?: string };
      if (messageType === "image" && mediaUrl) {
        result = await uazSendImage(credentials.cfg, formattedPhone, mediaUrl, caption);
      } else if (messageType === "document" && mediaUrl) {
        result = await uazSendDocument(credentials.cfg, formattedPhone, mediaUrl);
      } else {
        result = await uazSendText(credentials.cfg, formattedPhone, message);
      }
      sendOk = result.success;
      zapiMessageId = result.messageId || null;
      if (!sendOk) console.error("[zapi-send-message] uazapi error:", result.error, "| phone:", formattedPhone);
      else console.log("[zapi-send-message] uazapi OK | phone:", formattedPhone);
    } else {
      // ===== Seção: Envio pela Z-API =====
      // Simula "digitando" antes de enviar (pausa anti-bloqueio).
      await simulateTyping(credentials.instanceId, credentials.token, credentials.clientToken, formattedPhone, message.length, true);
      const baseUrl = ZAPI_BASE_URL + "/instances/" + credentials.instanceId + "/token/" + credentials.token;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (credentials.clientToken) headers["Client-Token"] = credentials.clientToken;

      let response: Response;
      if (messageType === "image") {
        if (!mediaUrl) return new Response(JSON.stringify({ error: "mediaUrl obrigatório" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
        response = await fetch(baseUrl + "/send-image", { method: "POST", headers, body: JSON.stringify({ phone: formattedPhone, image: mediaUrl, caption: caption || "" }) });
      } else if (messageType === "document") {
        if (!mediaUrl) return new Response(JSON.stringify({ error: "mediaUrl obrigatório" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
        response = await fetch(baseUrl + "/send-document", { method: "POST", headers, body: JSON.stringify({ phone: formattedPhone, document: mediaUrl }) });
      } else {
        response = await fetch(baseUrl + "/send-text", { method: "POST", headers, body: JSON.stringify({ phone: formattedPhone, message }) });
      }

      // Lê a resposta da Z-API para pegar os IDs da mensagem (se não vier JSON, ignora).
      const responseText = await response.text();
      sendOk = response.ok;
      try {
        const rd = JSON.parse(responseText);
        zapiMessageId = rd.messageId || rd.zapiMessageId || null;
        zapiZaapId = rd.zaapId || rd.id || null;
      } catch { /* ignore */ }
    }

    // ===== Seção: Registro no histórico =====
    // Salva a mensagem (até 500 caracteres) em whatsapp_messages; erro aqui não impede a resposta.
    try {
      await supabase.from("whatsapp_messages").insert({
        tenant_id,
        phone: formattedPhone,
        message: message.substring(0, 500),
        type: "outgoing",
        sent_at: new Date().toISOString(),
        zapi_message_id: zapiMessageId,
        zapi_zaap_id: zapiZaapId,
        delivery_status: sendOk ? "SENT" : "FAILED",
      });
    } catch (logError) {
      console.error("[zapi-send-message] Error logging:", logError);
    }

    // Resposta: 200 se enviou, 500 se o provedor recusou.
    return new Response(
      JSON.stringify({ sent: sendOk, phone: formattedPhone, messageId: zapiMessageId, zaapId: zapiZaapId }),
      { status: sendOk ? 200 : 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    return new Response(JSON.stringify({ error: "Erro interno: " + error.message, sent: false }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
