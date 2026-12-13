/**
 * Edge function "whatsapp-official-send" — envia mensagem pela API oficial do WhatsApp (Cloud API da Meta).
 * Quem chama: a função zapi-send-message, quando a loja usa o WhatsApp oficial.
 * Tipos: texto, imagem, documento ou modelo (template). Regra da Meta: fora da janela de 24 h desde a última mensagem
 * recebida da cliente só pode mandar modelo aprovado (sem modelo informado, recusa com requires_template).
 * Tabelas: integration_whatsapp_official (número e token), whatsapp_messages (confere a janela e registra o envio).
 * Segurança: observeCaller só registra quem chama; ainda não bloqueia. Sempre responde com status 200.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { observeCaller } from "../_shared/internal-auth.ts";

/** Cabeçalhos CORS. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Versão da API Graph da Meta (pode mudar pelo segredo META_GRAPH_VERSION). */
const GRAPH_VERSION = Deno.env.get("META_GRAPH_VERSION") || "v21.0";

/** Dados aceitos no corpo: loja, telefone, texto, modelo (nome, idioma, componentes), mídia e legenda, tipo. */
interface SendBody {
  tenant_id: string;
  phone: string; // E.164 sem '+' ou com — normalizamos
  message?: string;
  template_name?: string;
  template_language?: string;
  template_components?: any[];
  mediaUrl?: string;
  caption?: string;
  messageType?: "text" | "image" | "document" | "template";
}

/** Telefone só com números, sem zeros na frente e com 55 (Brasil) no começo. */
function normalizePhone(phone: string): string {
  let p = (phone || "").replace(/\D/g, "");
  p = p.replace(/^0+/, "");
  if (!p.startsWith("55")) p = "55" + p;
  return p;
}

/** Diz se a cliente mandou alguma mensagem nas últimas 24 horas (janela de conversa livre da Meta). */
async function isWithin24h(supabase: any, tenantId: string, phone: string): Promise<boolean> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data } = await supabase
    .from("whatsapp_messages")
    .select("id, created_at")
    .eq("tenant_id", tenantId)
    .eq("phone", phone)
    .eq("type", "incoming")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return !!data;
}

// ===== Seção: Entrada da função =====
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  observeCaller(req, "whatsapp-official-send"); // etapa 4.4: só registra quem chama (não bloqueia)

  try {
    const body = (await req.json()) as SendBody;
    const { tenant_id, phone } = body;
    let { messageType = "text", message, template_name, template_language, template_components, mediaUrl, caption } = body;

    if (!tenant_id || !phone) {
      return new Response(JSON.stringify({ success: false, error: "tenant_id e phone são obrigatórios" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // Integração oficial da loja precisa existir e estar ativa
    const { data: integ } = await supabase
      .from("integration_whatsapp_official")
      .select("phone_number_id, access_token, is_active")
      .eq("tenant_id", tenant_id)
      .maybeSingle();

    if (!integ || !integ.is_active) {
      return new Response(JSON.stringify({ success: false, error: "Integração WhatsApp Oficial não configurada/ativa" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const to = normalizePhone(phone);

    // Janela 24h: se for envio livre e estiver fora da janela, tentamos template
    if (messageType !== "template") {
      const within = await isWithin24h(supabase, tenant_id, to);
      if (!within && !template_name) {
        return new Response(JSON.stringify({
          success: false,
          error: "Fora da janela de 24h. É necessário usar template aprovado.",
          requires_template: true,
        }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      if (!within && template_name) {
        messageType = "template";
      }
    }

    // Monta o corpo da mensagem conforme o tipo
    let payload: any;
    if (messageType === "text") {
      payload = { messaging_product: "whatsapp", to, type: "text", text: { body: message || "" } };
    } else if (messageType === "image") {
      payload = { messaging_product: "whatsapp", to, type: "image", image: { link: mediaUrl, caption: caption || "" } };
    } else if (messageType === "document") {
      payload = { messaging_product: "whatsapp", to, type: "document", document: { link: mediaUrl, caption: caption || "" } };
    } else if (messageType === "template") {
      payload = {
        messaging_product: "whatsapp", to, type: "template",
        template: {
          name: template_name,
          language: { code: template_language || "pt_BR" },
          components: template_components || [],
        },
      };
    }

    // Envia para a Meta
    const url = `https://graph.facebook.com/${GRAPH_VERSION}/${integ.phone_number_id}/messages`;
    const resp = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${integ.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const respText = await resp.text();
    let data: any;
    try { data = JSON.parse(respText); } catch { data = { raw: respText }; }

    const ok = resp.ok && !data?.error;
    const waMsgId = data?.messages?.[0]?.id || null;

    // Registra o envio em whatsapp_messages (falha aqui só vai para o log)
    try {
      await supabase.from("whatsapp_messages").insert({
        tenant_id, phone: to,
        message: (message || caption || template_name || "").toString().substring(0, 500),
        type: "outgoing",
        sent_at: new Date().toISOString(),
        zapi_message_id: waMsgId,
        delivery_status: ok ? "SENT" : "FAILED",
      });
    } catch (e) { console.error("[whatsapp-official-send] log error", e); }

    return new Response(JSON.stringify({
      success: ok, sent: ok, status: resp.status, phone: to,
      messageId: waMsgId, response: data,
    }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (err: any) {
    console.error("[whatsapp-official-send] error", err);
    return new Response(JSON.stringify({ success: false, error: err.message }), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
