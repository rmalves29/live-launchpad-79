/**
 * fe-send-message — Fluxo de Envio (grupos VIP): manda UMA mensagem para um ou vários grupos de WhatsApp da loja.
 *
 * Caminho da mensagem até o grupo:
 *  1. A loja monta a mensagem na tela do Fluxo de Envio (MessageComposer, em src/components/fluxo-envio) ou o
 *     agendador (função fe-process-scheduled, rodada pelo cron) pega uma mensagem agendada que venceu.
 *     Antes de chamar aqui, quem chama já gravou uma linha por grupo na tabela fe_messages com status "sending".
 *  2. Esta função recebe a loja (tenant_id), a lista de grupos (group_ids) e, opcionalmente, os ids dessas linhas
 *     de fe_messages (message_ids, na mesma ordem dos grupos), além do tipo e do conteúdo.
 *  3. Confere quem chama (só a própria loja, super admin ou o agendador com a chave de serviço), valida o conteúdo
 *     (enquete, carrossel/botão, mídia obrigatória) e lê as credenciais do WhatsApp em integration_whatsapp.
 *  4. Busca os grupos em fe_groups (só os da loja) para pegar o código do grupo no WhatsApp (group_jid).
 *  5. Para cada grupo: espera um pouco (anti-bloqueio), ignora se a mesma mensagem já saiu para o grupo nos últimos
 *     60 s, envia pelo provedor da loja (UazAPI ou Z-API) e atualiza a linha de fe_messages para "sent" ou "failed".
 *  6. Envio assíncrono (async): responde 202 na hora e processa em lotes de 10 grupos; cada lote chama esta mesma
 *     função de novo para os grupos restantes, com uma pausa antes de começar (limite de tempo de cada execução).
 *
 * Provedores: UazAPI (via _shared/uazapi-api.ts; aceita carrossel, botão e visualização única) e Z-API (chamadas diretas).
 * Erros de validação voltam com status 200 e um campo de erro no JSON (a tela lê esse campo).
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  sendText as uazSendText,
  sendImage as uazSendImage,
  sendAudio as uazSendAudio,
  sendVideo as uazSendVideo,
  sendVideoNote as uazSendVideoNote,
  sendPoll as uazSendPoll,
  sendMedia as uazSendMedia,
  sendLinkButton as uazSendLinkButton,
  sendCarousel as uazSendCarousel,
  type UazapiConfig,
} from "../_shared/uazapi-api.ts";
import { observeCaller } from "../_shared/internal-auth.ts";
import { authorizeTenantCaller, guardResponse } from "../_shared/auth-guard.ts";

// Cabeçalhos CORS para a tela do navegador poder chamar a função.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Endereço base da API da Z-API (o caminho da instância é montado depois com id e token).
const ZAPI_BASE_URL = "https://api.z-api.io";

/** Cartão de carrossel (ou o único cartão da mensagem com botão): título, descrição, texto do botão, imagem e link. */
type Card = { title: string; description: string; button_text: string; image_url: string; product_url: string };

/** Diz se o valor parece um link https válido. */
const isHttps = (u: unknown) => /^https:\/\/[^\s]+\.[^\s]+/i.test(String(u || "").trim());
/** Limpa a lista de cartões vinda da tela: descarta o que não é objeto e tira espaços de cada campo. */
function cleanCards(raw: unknown): Card[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((c) => c && typeof c === "object").map((c: any) => ({
    title: String(c.title ?? "").trim(), description: String(c.description ?? "").trim(),
    button_text: String(c.button_text ?? "").trim(), image_url: String(c.image_url ?? "").trim(), product_url: String(c.product_url ?? "").trim(),
  }));
}
/** Erro de validação do carrossel/botão (ou null). */
function cardsError(type: string, cards: Card[], text?: string): string | null {
  if (type === "button") {
    const c = cards[0];
    if (!text?.trim()) return "Mensagem com botão precisa de texto";
    if (!c || !c.button_text || c.button_text.length > 20) return "Texto do botão vazio ou com mais de 20 caracteres";
    if (!isHttps(c.product_url)) return "Link do botão precisa começar com https://";
    return null;
  }
  if (cards.length < 2 || cards.length > 10) return "Carrossel precisa de 2 a 10 cartões";
  for (const c of cards) {
    if (!c.button_text || c.button_text.length > 20) return "Cada cartão precisa de texto de botão (até 20 caracteres)";
    if (!isHttps(c.image_url) || !isHttps(c.product_url)) return "Cada cartão precisa de imagem e link com https://";
  }
  return null;
}
/** Reserva quando o botão/carrossel não sai: o texto com os links, para a mensagem não se perder. */
function fallbackText(type: string, text: string | undefined, cards: Card[]): string {
  if (type === "button") return `${(text || "").trim()}\n\n👉 ${cards[0].button_text}: ${cards[0].product_url}`.trim();
  const lines = cards.map((c) => `• ${c.title}${c.description ? ` (${c.description})` : ""}: ${c.product_url}`);
  return [(text || "").trim(), ...lines].filter(Boolean).join("\n");
}

/** Corpo que a função recebe (vindo da tela do Fluxo de Envio ou do agendador fe-process-scheduled). */
interface SendRequest {
  tenant_id: string;
  group_ids: string[];
  message_ids?: string[];
  content_type: "text" | "image" | "audio" | "video" | "video_note" | "poll" | "carousel" | "button";
  // Carrossel (2-10 cartões) ou mensagem com botão (1 cartão): texto do botão escolhido pela loja. Só UazAPI.
  carousel_cards?: Card[];
  content_text?: string;
  media_url?: string;
  poll_options?: string[];
  poll_selectable_count?: number;
  mention_all?: boolean;
  
  async?: boolean;
  // Envio em lotes (async): espera antes de começar este lote, em ms.
  batch_delay_ms?: number;
}

// Cada execução tem limite de tempo (~400 s) e cada grupo leva ~20 s (digitação
// simulada e pausas). Por isso o envio assíncrono vai de 10 em 10 grupos: cada
// lote chama o próximo, que começa depois de uma pausa.
const BATCH_SIZE = 10;
const BATCH_PAUSE_MS = 45_000;

/**
 * Lê a integração de WhatsApp ativa da loja (tabela integration_whatsapp).
 * Devolve as credenciais da UazAPI ou da Z-API, conforme o provedor; null se não houver ou estiver incompleta.
 */
async function getCredentials(supabase: any, tenantId: string) {
  const { data, error } = await supabase
    .from("integration_whatsapp")
    .select("zapi_instance_id, zapi_token, zapi_client_token, uazapi_url, uazapi_token, provider")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .maybeSingle();

  if (error || !data) return null;

  const provider = data.provider || "zapi";

  if (provider === "uazapi") {
    if (!data.uazapi_url || !data.uazapi_token) return null;
    return { provider: "uazapi", uaz: { url: data.uazapi_url, token: data.uazapi_token } as UazapiConfig };
  }

  if (!data.zapi_instance_id || !data.zapi_token) return null;
  return {
    provider: "zapi",
    instanceId: data.zapi_instance_id,
    token: data.zapi_token,
    clientToken: data.zapi_client_token || "",
  };
}

// ===== Seção: Envio pela Z-API =====
// ─── Z-API ───────────────────────────────────────────────────────────────────

/** Z-API: lista os telefones dos participantes do grupo (usado para "marcar todos"). Em erro, devolve lista vazia. */
async function getZapiGroupParticipants(baseUrl: string, clientToken: string, groupJid: string): Promise<string[]> {
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (clientToken) headers["Client-Token"] = clientToken;
    const phone = groupJid.replace("@g.us", "");
    const res = await fetch(baseUrl + "/group-metadata/" + phone, { method: "GET", headers });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.participants || [])
      .map((p: any) => (p.phone || p.id || "").replace("@c.us", "").replace(/\D/g, ""))
      .filter((p: string) => p.length > 0);
  } catch { return []; }
}

/**
 * Z-API: envia um conteúdo para um grupo. Devolve a resposta HTTP crua da Z-API.
 * Imagem e vídeo redondo mandam o texto numa segunda mensagem, depois de uma pequena pausa.
 */
async function sendToGroupZapi(
  baseUrl: string,
  clientToken: string,
  groupJid: string,
  contentType: string,
  contentText?: string,
  mediaUrl?: string,
  mentionAll?: boolean,
  pollOptions?: string[],
  pollSelectableCount?: number
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (clientToken) headers["Client-Token"] = clientToken;
  const phone = groupJid;

  // "Marcar todos": busca os participantes para mencioná-los na mensagem
  let mentioned: string[] | undefined;
  if (mentionAll) {
    mentioned = await getZapiGroupParticipants(baseUrl, clientToken, groupJid);
    if (mentioned.length === 0) mentioned = undefined;
  }

  // Escolhe a rota da Z-API conforme o tipo de conteúdo
  switch (contentType) {
    case "text": {
      const body: any = { phone, message: contentText };
      if (mentioned) body.mentioned = mentioned;
      return fetch(baseUrl + "/send-text", { method: "POST", headers, body: JSON.stringify(body) });
    }
    case "image": {
      const imgRes = await fetch(baseUrl + "/send-image", {
        method: "POST", headers, body: JSON.stringify({ phone, image: mediaUrl }),
      });
      if (contentText && contentText.trim()) {
        await new Promise((r) => setTimeout(r, 1500 + Math.random() * 1000));
        const txtBody: any = { phone, message: contentText };
        if (mentioned) txtBody.mentioned = mentioned;
        await fetch(baseUrl + "/send-text", { method: "POST", headers, body: JSON.stringify(txtBody) });
      }
      return imgRes;
    }
    case "audio":
      return fetch(baseUrl + "/send-audio", { method: "POST", headers, body: JSON.stringify({ phone, audio: mediaUrl }) });
    case "video": {
      const body: any = { phone, video: mediaUrl, caption: contentText || "" };
      if (mentioned) body.mentioned = mentioned;
      return fetch(baseUrl + "/send-video", { method: "POST", headers, body: JSON.stringify(body) });
    }
    case "video_note": {
      const ptvRes = await fetch(baseUrl + "/send-ptv", { method: "POST", headers, body: JSON.stringify({ phone, ptv: mediaUrl }) });
      if (contentText && contentText.trim()) {
        await new Promise((r) => setTimeout(r, 800));
        const body: any = { phone, message: contentText };
        if (mentioned) body.mentioned = mentioned;
        await fetch(baseUrl + "/send-text", { method: "POST", headers, body: JSON.stringify(body) });
      }
      return ptvRes;
    }
    case "poll":
      return fetch(baseUrl + "/send-poll", {
        method: "POST", headers,
        body: JSON.stringify({
          phone,
          message: contentText,
          poll: (pollOptions || []).map((name) => ({ name })),
          pollMaxOptions: pollSelectableCount || 1,
        }),
      });
    default:
      throw new Error("Tipo de conteudo nao suportado: " + contentType);
  }
}

// ===== Seção: Envio pela UazAPI =====
// ─── UAZAPI ──────────────────────────────────────────────────────────────────

/**
 * UazAPI: envia um conteúdo para um grupo. Devolve sucesso/erro e o id da mensagem no WhatsApp.
 * Reservas: imagem que falha vira texto; botão/carrossel que falha vira texto com os links; vídeo redondo vira vídeo comum.
 * ATENÇÃO: aqui a opção "marcar todos" (mention_all) não é usada — ela só funciona no envio pela Z-API.
 */
async function sendToGroupUazapi(
  uaz: UazapiConfig,
  groupJid: string,
  contentType: string,
  contentText?: string,
  mediaUrl?: string,
  pollOptions?: string[],
  pollSelectableCount?: number,
  viewOnce?: boolean,
  cards: Card[] = []
): Promise<{ success: boolean; error?: string; messageId?: string }> {
  try {
    // A uazapi usa o formato "<id>@g.us"; converte do formato da Z-API "<id>-group" se precisar
    const jid = groupJid.includes("@g.us")
      ? groupJid
      : groupJid.replace(/-group$/i, "") + "@g.us";

    // Visualização única: só imagem, vídeo e áudio. Se falhar, NÃO cai para envio comum (a pessoa pediu que não ficasse salvo).
    if (viewOnce && (contentType === "image" || contentType === "video" || contentType === "audio")) {
      return await uazSendMedia(uaz, jid, contentType, mediaUrl || "", contentType === "audio" ? undefined : contentText || undefined, undefined, true);
    }

    switch (contentType) {
      case "text": {
        return await uazSendText(uaz, jid, contentText || "");
      }
      case "image": {
        const imgResult = await uazSendImage(uaz, jid, mediaUrl || "", contentText || "");
        if (!imgResult.success && contentText?.trim()) {
          console.warn(`[fe-send-message] uazapi media failed for group ${jid}; falling back to text. Error: ${imgResult.error}`);
          const textResult = await uazSendText(uaz, jid, contentText);
          if (textResult.success) return textResult;
        }
        return imgResult;
      }
      case "poll":
        return await uazSendPoll(uaz, jid, contentText || "", pollOptions || [], pollSelectableCount || 1);
      case "button":
      case "carousel": {
        // Botão com o CTA da loja. O link também vai no fim do texto (em alguns aparelhos/WhatsApp Web o botão não aparece em grupos).
        const res = contentType === "button"
          ? await uazSendLinkButton(uaz, jid, fallbackText("button", contentText, cards), cards[0].button_text, cards[0].product_url, mediaUrl || cards[0].image_url || null)
          : await uazSendCarousel(uaz, jid, contentText || "", cards);
        if (res.success) return res;
        console.warn(`[fe-send-message] ${contentType} falhou para ${jid} (${res.error}); enviando como texto com link`);
        const txt = await uazSendText(uaz, jid, fallbackText(contentType, contentText, cards));
        return txt.success ? txt : res;
      }
      case "audio":
        return await uazSendAudio(uaz, jid, mediaUrl || "");
      case "video":
        return await uazSendVideo(uaz, jid, mediaUrl || "", contentText);
      case "video_note": {
        // Vídeo redondo de verdade (ptv). Se o WhatsApp recusar o formato, cai para vídeo comum para a mensagem não se perder.
        let res = await uazSendVideoNote(uaz, jid, mediaUrl || "");
        if (!res.success) {
          console.warn(`[fe-send-message] ptv falhou para ${jid} (${res.error}); enviando como vídeo comum`);
          res = await uazSendVideo(uaz, jid, mediaUrl || "");
        }
        if (contentText && contentText.trim()) {
          await new Promise((r) => setTimeout(r, 800));
          await uazSendText(uaz, jid, contentText);
        }
        return res;
      }
      default:
        return { success: false, error: "Tipo de conteudo nao suportado: " + contentType };
    }
  } catch (e: any) {
    return { success: false, error: e.message };
  }
}

// ===== Seção: Entrada da função (recebe o pedido e envia) =====
// ─── SERVE ────────────────────────────────────────────────────────────────────

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  observeCaller(req, "fe-send-message"); // etapa 4.4: só registra quem chama (não bloqueia)

  try {
    // Cliente do banco com a chave de serviço (acesso total; a checagem de quem chama é feita logo abaixo)
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Lê o pedido e limpa os cartões de carrossel/botão
    const body: SendRequest = await req.json();
    const { tenant_id, group_ids, message_ids, content_type, content_text, media_url, mention_all, poll_options, poll_selectable_count } = body;
    const cards = cleanCards(body.carousel_cards);


    // Validação: loja e grupos são obrigatórios
    if (!tenant_id || !group_ids?.length) {
      return new Response(JSON.stringify({ error: "tenant_id e group_ids sao obrigatorios" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Só a própria loja (usuário logado dela ou super admin) e o agendador (chave de serviço) mandam nos grupos.
    const acesso = await authorizeTenantCaller(req, supabase, tenant_id);
    if (!acesso.ok) return guardResponse(acesso, corsHeaders);

    // Validação do conteúdo conforme o tipo (enquete, carrossel/botão ou mídia)
    if (content_type === "poll") {
      const opts = (poll_options || []).map((o) => (o || "").trim()).filter(Boolean);
      if (!content_text?.trim() || opts.length < 2 || opts.length > 12) {
        return new Response(JSON.stringify({ error: "Enquete precisa de pergunta e de 2 a 12 opcoes" }), {
          status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    } else if (content_type === "carousel" || content_type === "button") {
      const err = cardsError(content_type, cards, content_text);
      if (err) {
        return new Response(JSON.stringify({ error: err }), {
          status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    } else if (content_type !== "text" && !media_url) {
      return new Response(JSON.stringify({ error: "media_url e obrigatorio para imagem, audio e video" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Credenciais do WhatsApp da loja
    const creds = await getCredentials(supabase, tenant_id);
    if (!creds) {
      return new Response(JSON.stringify({ error: "WhatsApp nao configurado" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Carrossel e botão só existem na UazAPI
    if ((content_type === "carousel" || content_type === "button") && creds.provider !== "uazapi") {
      return new Response(JSON.stringify({ error: "Carrossel e mensagem com botão só funcionam com o WhatsApp conectado pela UazAPI" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Monta o endereço da instância na Z-API (vazio quando o provedor é UazAPI)
    const zapiBaseUrl = creds.provider === "zapi"
      ? ZAPI_BASE_URL + "/instances/" + creds.instanceId + "/token/" + creds.token
      : "";

    // Busca os grupos pedidos, só os que pertencem à loja
    const { data: groups } = await supabase
      .from("fe_groups")
      .select("id, group_jid, group_name")
      .in("id", group_ids)
      .eq("tenant_id", tenant_id);

    if (!groups?.length) {
      return new Response(JSON.stringify({ error: "Nenhum grupo encontrado" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Liga cada grupo à sua linha de fe_messages (message_ids vem na mesma ordem de group_ids)
    const groupToMessageId = new Map<string, string>();
    if (Array.isArray(message_ids)) {
      group_ids.forEach((gid, idx) => { if (gid && message_ids[idx]) groupToMessageId.set(gid, message_ids[idx]); });
    }

    // Visualização única vem da própria mensagem (fe_messages.view_once): vale igual para envio imediato e agendado.
    const viewOnceByMessage = new Map<string, boolean>();
    if (Array.isArray(message_ids) && message_ids.length) {
      const { data: vo, error: voError } = await supabase
        .from("fe_messages")
        .select("id, view_once")
        .in("id", message_ids.filter(Boolean))
        .eq("tenant_id", tenant_id);
      if (voError) console.warn("[fe-send-message] view_once indisponivel:", voError.message);
      for (const row of vo || []) viewOnceByMessage.set(row.id, row.view_once === true);
    }

    /** Envia para cada grupo da lista, um por vez, e atualiza o status em fe_messages. Devolve o resultado por grupo. */
    const processGroups = async (list: typeof groups = groups) => {
      const results: Array<{ group_id: string; group_name: string; success: boolean; error?: string }> = [];

      for (const group of list) {
        try {
          // Pausa curta e aleatória entre um grupo e outro (anti-bloqueio)
          if (results.length > 0) {
            await new Promise((r) => setTimeout(r, 500 + Math.random() * 1000));
          }

          // Proteção contra envio duplicado: mesma mensagem já enviada a este grupo nos últimos 60 s
          const dupSince = new Date(Date.now() - 60_000).toISOString();
          let dupQuery = supabase
            .from("fe_messages")
            .select("id")
            .eq("tenant_id", tenant_id)
            .eq("group_id", group.id)
            .eq("content_type", content_type)
            .eq("status", "sent")
            .gte("sent_at", dupSince)
            .limit(1);
          if (content_text) dupQuery = dupQuery.eq("content_text", content_text);
          else dupQuery = dupQuery.is("content_text", null);
          if (media_url) dupQuery = dupQuery.eq("media_url", media_url);
          const { data: dup } = await dupQuery.maybeSingle();
          if (dup) {
            console.log("[fe-send-message] Duplicada ignorada - Group " + group.group_name);
            results.push({ group_id: group.id, group_name: group.group_name, success: true, error: "duplicada_ignorada" });
            const dupMessageId = groupToMessageId.get(group.id);
            let dupUpdate = supabase.from("fe_messages").update({ status: "sent", sent_at: new Date().toISOString() });
            if (dupMessageId) dupUpdate = dupUpdate.eq("id", dupMessageId).eq("status", "sending");
            else dupUpdate = dupUpdate.eq("tenant_id", tenant_id).eq("group_id", group.id).eq("status", "sending");
            await dupUpdate;
            continue;
          }

          // Envio de fato, pelo provedor configurado na loja
          let sent = false;
          let errMsg: string | undefined;
          let waMessageId: string | undefined;

          if (creds.provider === "uazapi") {
            const viewOnce = viewOnceByMessage.get(groupToMessageId.get(group.id) || "") === true;
            const result = await sendToGroupUazapi(creds.uaz!, group.group_jid, content_type, content_text, media_url, poll_options, poll_selectable_count, viewOnce, cards);
            sent = result.success;
            errMsg = result.error;
            waMessageId = result.messageId;
            console.log("[fe-send-message] uazapi - Group " + group.group_name + " (" + group.group_jid + "): sent=" + sent + (viewOnce ? " viewOnce" : "") + (errMsg ? " error=" + errMsg : ""));
          } else {
            const res = await sendToGroupZapi(zapiBaseUrl, creds.clientToken!, group.group_jid, content_type, content_text, media_url, mention_all, poll_options, poll_selectable_count);
            const resText = await res.text();
            sent = res.status >= 200 && res.status < 300;
            errMsg = sent ? undefined : resText.substring(0, 300);
            if (sent) {
              try { waMessageId = JSON.parse(resText)?.zaapId || JSON.parse(resText)?.messageId; } catch { /* ignore */ }
            }
            console.log("[fe-send-message] ZAPI - Group " + group.group_name + ": status=" + res.status);
          }

          // Grava o resultado na linha de fe_messages (só mexe em linhas que ainda estão "sending")
          results.push({ group_id: group.id, group_name: group.group_name, success: sent, error: errMsg });

          const messageId = groupToMessageId.get(group.id);
          const updatePayload: Record<string, unknown> = { status: sent ? "sent" : "failed", sent_at: new Date().toISOString() };
          if (!sent) updatePayload.error_message = String(errMsg || "Falha desconhecida").slice(0, 300);
          if (waMessageId) updatePayload.wa_message_id = waMessageId;
          let statusUpdate = supabase.from("fe_messages").update(updatePayload);
          if (messageId) {
            statusUpdate = statusUpdate.eq("id", messageId).eq("status", "sending");
          } else {
            statusUpdate = statusUpdate.eq("tenant_id", tenant_id).eq("group_id", group.id).eq("status", "sending");
          }
          await statusUpdate;
        } catch (err: any) {
          // Erro inesperado neste grupo: marca a linha como "failed" e segue para o próximo grupo
          console.error("[fe-send-message] Error sending to " + group.group_name + ":", err.message);
          results.push({ group_id: group.id, group_name: group.group_name, success: false, error: err.message });

          const messageId = groupToMessageId.get(group.id);
          let failUpdate = supabase.from("fe_messages").update({ status: "failed", error_message: String(err?.message || "Erro inesperado").slice(0, 300) });
          if (messageId) {
            failUpdate = failUpdate.eq("id", messageId).eq("status", "sending");
          } else {
            failUpdate = failUpdate.eq("tenant_id", tenant_id).eq("group_id", group.id).eq("status", "sending");
          }
          await failUpdate;
        }
      }

      return results;
    };

    // Envio assíncrono em lotes: processa até 10 grupos e chama esta mesma função para o restante
    if (body.async) {
      const batch = groups.slice(0, BATCH_SIZE);
      const rest = groups.slice(BATCH_SIZE);
      const runBatch = async () => {
        const wait = Math.max(0, Math.min(Number(body.batch_delay_ms) || 0, 120_000));
        if (wait) await new Promise((r) => setTimeout(r, wait));
        await processGroups(batch);
        if (rest.length) {
          const restIds = rest.map((g) => g.id);
          console.log(`[fe-send-message] Lote de ${batch.length} concluído; próximo lote de ${Math.min(rest.length, BATCH_SIZE)} em ${BATCH_PAUSE_MS / 1000}s (restam ${rest.length}).`);
          // Chama a própria função de novo para o próximo lote, com a chave de serviço e a pausa entre lotes
          const res = await fetch(`${supabaseUrl}/functions/v1/fe-send-message`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${supabaseKey}`, apikey: supabaseKey },
            body: JSON.stringify({
              ...body,
              group_ids: restIds,
              message_ids: Array.isArray(message_ids) ? restIds.map((id) => groupToMessageId.get(id) || "") : undefined,
              async: true,
              batch_delay_ms: BATCH_PAUSE_MS,
            }),
          });
          if (res.status >= 300) console.error(`[fe-send-message] Falha ao chamar o próximo lote: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
        }
      };
      // Mantém o processamento rodando depois da resposta 202
      EdgeRuntime.waitUntil(
        runBatch().catch((err) => console.error("[fe-send-message] Async processing error:", err?.message || err))
      );
      return new Response(
        JSON.stringify({ queued: true, total: groups.length, sent: 0, batches: Math.ceil(groups.length / BATCH_SIZE) }),
        { status: 202, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Envio síncrono: processa todos os grupos agora e devolve o resultado de cada um
    const results = await processGroups();

    return new Response(
      JSON.stringify({ results, total: results.length, sent: results.filter((r) => r.success).length }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    console.error("[fe-send-message] Error:", error.message);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});