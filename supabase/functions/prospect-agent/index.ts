// Acesso do Jarvis (agente de prospecção local, antigo Harvey) ao WhatsApp próprio da Manuela, da Cartzy.
// O número do Jarvis é uma instância própria na UazAPI, guardada na "empresa" técnica JARVIS_TENANT_ID.
// Ações de conexão (painel do Jarvis): wa_status, wa_create, wa_qr, wa_disconnect, wa_register.
// Respostas de lojas abordadas antes pelo número da OrderZap continuam sendo lidas (as duas caixas).
// Autenticação: cabeçalho x-agent-key = segredo PROSPECT_AGENT_KEY (definido pelo Rafael nos Secrets).
// Ações: status, send, replies, opt_out.
// Tabelas: integration_whatsapp (instância do Jarvis), prospect_leads (lojas abordadas e quem pediu para sair),
// whatsapp_messages (mensagens enviadas e respostas recebidas). WhatsApp pela UazAPI (_shared/uazapi-api.ts).
// Regras: até DAILY_CAP primeiras mensagens por dia, nada das 20h às 8h (Brasília), nunca para quem pediu para sair.
import { ORDERZAP_TENANT_ID } from "../_shared/platform.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  addChatLabel, connectInstance, createInstance, disconnectInstance, ensureLabel, getInstanceStatus, getUazapiConfig,
  runTypingSegments, sendPresenceAvailable, sendText, setWebhook,
} from "../_shared/uazapi-api.ts";
import { JARVIS_TENANT_ID } from "../_shared/jarvis-agenda.ts";

/** Nome da etiqueta colocada na conversa de cada loja abordada. */
const LABEL_NAME = "lead";
const DAILY_CAP = Number(Deno.env.get("PROSPECT_AGENT_DAILY_CAP") || 50); // primeiras mensagens por dia
const QUIET_START = 20, QUIET_END = 8; // horário de Brasília: não envia das 20h às 8h

/** Monta resposta JSON (sem CORS: só o agente local chama). */
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
/** Deixa só os dígitos. */
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/** Só dígitos e põe o DDI 55 quando vier só com DDD (10 ou 11 dígitos). */
function normalizePhone(p: unknown): string {
  let d = digits(p);
  if (d && !d.startsWith("55") && (d.length === 10 || d.length === 11)) d = "55" + d;
  return d;
}
/** DDD + 8 últimos dígitos: casa número com e sem o nono dígito. */
function phoneKey(p: unknown): string {
  let d = digits(String(p ?? "").split("@")[0]);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length === 11 && d[2] === "9") d = d.slice(0, 2) + d.slice(3);
  return d;
}
/** Compara dois textos em tempo constante (para a chave secreta não vazar por tempo de resposta). */
function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
/** Hora atual (0 a 23) no horário de Brasília. */
function brtHour(d = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", hour: "numeric", hourCycle: "h23" }).format(d));
}
/** Início do dia de hoje (meia-noite de Brasília) em texto ISO. */
function brtDayStartIso(d = new Date()): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d); // AAAA-MM-DD
  return new Date(`${day}T00:00:00-03:00`).toISOString();
}

// ===== Seção: Entrada e autenticação (chave do agente) =====
Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "use POST" }, 405);
  const expected = Deno.env.get("PROSPECT_AGENT_KEY") || "";
  if (!expected) return json({ error: "PROSPECT_AGENT_KEY não configurada no servidor" }, 503);
  if (!safeEqual(req.headers.get("x-agent-key") || "", expected)) return json({ error: "Unauthorized" }, 401);

  const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");

    // ===== Seção: Conexão do WhatsApp do Jarvis =====
    // ---------- conexão do WhatsApp do Jarvis (botão no painel) ----------
    if (action.startsWith("wa_")) {
      const { data: integ } = await admin.from("integration_whatsapp")
        .select("id, uazapi_url, uazapi_token, uazapi_admin_token, connected_phone").eq("tenant_id", JARVIS_TENANT_ID).maybeSingle();
      if (!integ?.uazapi_url) return json({ success: false, error: "Configuração do WhatsApp do Jarvis não encontrada no Cartzy" });
      const jcfg = integ.uazapi_token ? { url: integ.uazapi_url, token: integ.uazapi_token } : null;
      const webhookUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/uazapi-webhook`;
      // Situação da conexão (atualiza o número conectado se mudou)
      if (action === "wa_status") {
        if (!jcfg) return json({ success: true, created: false, connected: false, status: "sem_instancia" });
        const st = await getInstanceStatus(jcfg);
        if (st.connected && st.user?.phone && st.user.phone !== integ.connected_phone) {
          await admin.from("integration_whatsapp").update({ connected_phone: st.user.phone, last_status_check: new Date().toISOString() }).eq("id", integ.id);
        }
        return json({ success: true, created: true, connected: !!st.connected, status: st.status, phone: st.user?.phone || null, name: st.user?.name || null });
      }
      if (action === "wa_register") {
        // O Jarvis conecta o número direto na UazAPI (no PC do Rafael) e avisa o Cartzy qual é a
        // instância, para a confirmação e os lembretes da agenda saírem pelo mesmo número.
        const token = String(body.token || "").trim();
        if (!token) return json({ success: false, error: "token da instância ausente" }, 400);
        const st = await getInstanceStatus({ url: integ.uazapi_url, token });
        if (!st.status || st.status === "error") return json({ success: false, error: "a UazAPI não reconheceu essa instância" });
        if (token !== integ.uazapi_token || (st.user?.phone && st.user.phone !== integ.connected_phone)) {
          await admin.from("integration_whatsapp").update({
            uazapi_token: token, provider: "uazapi", is_active: true,
            connected_phone: st.user?.phone || integ.connected_phone, updated_at: new Date().toISOString(),
          }).eq("id", integ.id);
        }
        return json({ success: true, connected: !!st.connected, phone: st.user?.phone || null });
      }
      // Cria a instância na UazAPI (se ainda não existe) e aponta o webhook para o Cartzy
      if (action === "wa_create") {
        if (jcfg) return json({ success: true, created: true, already: true });
        if (!integ.uazapi_admin_token) return json({ success: false, error: "Falta o token de administrador da UazAPI para criar a instância" });
        const r = await createInstance({ url: integ.uazapi_url, adminToken: integ.uazapi_admin_token }, "jarvis-manuela", "Jarvis Manuela");
        if (!r.success || !r.token) return json({ success: false, error: r.error || "A UazAPI não criou a instância" });
        await admin.from("integration_whatsapp").update({ uazapi_token: r.token, provider: "uazapi", is_active: true, updated_at: new Date().toISOString() }).eq("id", integ.id);
        const hk = await setWebhook({ url: integ.uazapi_url, token: r.token }, webhookUrl);
        return json({ success: true, created: true, webhook: hk.success });
      }
      if (!jcfg) return json({ success: false, error: "Crie a conexão primeiro" });
      // Gera o QR Code (ou código de pareamento pelo telefone) para conectar
      if (action === "wa_qr") {
        const r = await connectInstance(jcfg, body.phone ? normalizePhone(body.phone) : undefined);
        if (r.error) return json({ success: false, error: r.error });
        await setWebhook(jcfg, webhookUrl);
        return json({ success: true, qrcode: r.qrcode || null, paircode: r.paircode || null, status: r.status || null });
      }
      if (action === "wa_disconnect") return json(await disconnectInstance(jcfg));
      return json({ success: false, error: "ação de WhatsApp inválida" }, 400);
    }

    // ===== Seção: Ações de prospecção =====
    const { cfg, error: cfgErr } = await getUazapiConfig(admin, JARVIS_TENANT_ID);
    if (!cfg && action !== "replies" && action !== "opt_out") {
      return json({ success: false, error: cfgErr || "WhatsApp do Jarvis não conectado: crie a conexão no painel do Jarvis", retry: true });
    }

    /** Quantas primeiras mensagens o agente já mandou hoje. */
    const sentToday = async () => {
      const { count } = await admin.from("prospect_leads").select("id", { count: "exact", head: true })
        .gte("enviado_em", brtDayStartIso()).eq("fonte", "agente");
      return count ?? 0;
    };

    if (action === "status") {
      const st = await getInstanceStatus(cfg!);
      return json({ success: true, whatsapp: st, sent_today: await sentToday(), daily_cap: DAILY_CAP, quiet_hours: `${QUIET_START}h-${QUIET_END}h` });
    }

    // Envia uma mensagem: confere horário, se pediu para sair, se já recebeu e o limite diário; simula digitação e envia
    if (action === "send") {
      // kind: "first" (primeira abordagem, conta no limite diário) | "reply" (resposta a quem já respondeu)
      const kind = body.kind === "reply" ? "reply" : "first";
      const phone = normalizePhone(body.phone);
      const message = typeof body.message === "string" ? body.message.trim() : "";
      if (phone.length < 12 || !message) return json({ success: false, error: "phone e message são obrigatórios" }, 400);
      // test=true: mensagem de teste do Rafael. Vale a qualquer hora, não conta no limite
      // diário e não registra o número como lead. O Harvey nunca manda esse campo.
      const isTest = body.test === true;
      const h = brtHour();
      if (!isTest && (h >= QUIET_START || h < QUIET_END)) return json({ success: false, error: "fora do horário de envio (8h às 20h)", retry: true });

      const key = phoneKey(phone);
      // ATENÇÃO: lê todos os leads sem limite; se a tabela passar do limite padrão de linhas do Supabase, a checagem de duplicado pode falhar.
      const { data: known } = await admin.from("prospect_leads").select("id, whatsapp, status");
      const same = (known || []).filter((l: any) => phoneKey(l.whatsapp) === key);
      if (same.some((l: any) => l.status === "descartado")) return json({ success: false, error: "contato pediu para não receber mensagens" });
      if (kind === "first" && !isTest) {
        if (same.some((l: any) => ["enviado"].includes(l.status))) return json({ success: false, error: "primeira mensagem já enviada para este número" });
        if ((await sentToday()) >= DAILY_CAP) return json({ success: false, error: `limite diário de ${DAILY_CAP} atingido`, retry: true });
      }

      const c = cfg!;
      try { await runTypingSegments(c, phone, message.length); } catch { /* ignore */ }
      const sent = await sendText(c, phone, message);
      try { await sendPresenceAvailable(c, phone); } catch { /* ignore */ }
      if (!sent.success && /disconnect|desconect|not connected|503/i.test(String(sent.error || ""))) {
        return json({ success: false, error: `WhatsApp do Jarvis desconectado: ${sent.error}`, retry: true });
      }
      await admin.from("whatsapp_messages").insert({
        tenant_id: JARVIS_TENANT_ID, phone, message: message.substring(0, 500), type: "outgoing",
        sent_at: new Date().toISOString(), zapi_message_id: sent.messageId ?? null, delivery_status: sent.success ? "SENT" : "FAILED",
      });
      if (!sent.success) return json({ success: false, error: `envio: ${sent.error}` });

      // Primeira abordagem: grava/atualiza o lead e coloca a etiqueta na conversa
      if (kind === "first" && !isTest) {
        const lead = {
          handle: String(body.handle || "").slice(0, 80) || null,
          nome_loja: String(body.nome_loja || body.company || "").slice(0, 120) || null,
          segmento: String(body.segmento || "").slice(0, 60) || null,
          whatsapp: phone, fonte: "agente", status: "enviado",
          evidencia_live: String(body.evidencia || "").slice(0, 300) || null,
          lote_data: new Date().toISOString().slice(0, 10), aprovado_em: new Date().toISOString(), enviado_em: new Date().toISOString(),
        };
        if (same.length) await admin.from("prospect_leads").update({ status: "enviado", enviado_em: lead.enviado_em, fonte: "agente" }).eq("id", same[0].id);
        else {
          const ins = await admin.from("prospect_leads").insert(lead);
          if (ins.error?.code === "23505") await admin.from("prospect_leads").insert({ ...lead, handle: null }); // @ já usado por outro número
        }
        try {
          const lbl = await ensureLabel(c, LABEL_NAME);
          if (lbl.labelId) await addChatLabel(c, phone, lbl.labelId);
        } catch { /* etiqueta é opcional */ }
      }
      return json({ success: true, message_id: sent.messageId ?? null });
    }

    // Lista as respostas recebidas (nas duas caixas: Jarvis e OrderZap) só dos números abordados
    if (action === "replies") {
      // Respostas recebidas no WhatsApp da OrderZap, só de números que o agente abordou.
      const since = body.since ? new Date(body.since) : new Date(Date.now() - 24 * 3600e3);
      if (isNaN(since.getTime())) return json({ success: false, error: "since inválido" }, 400);
      const { data: leads } = await admin.from("prospect_leads").select("whatsapp, nome_loja, handle, enviado_em").in("status", ["enviado", "descartado"]);
      const byKey = new Map((leads || []).map((l: any) => [phoneKey(l.whatsapp), l]));
      const { data: msgs, error } = await admin.from("whatsapp_messages")
        .select("id, phone, message, received_at, created_at, whatsapp_group_name")
        .in("tenant_id", [JARVIS_TENANT_ID, ORDERZAP_TENANT_ID]).eq("type", "incoming").gt("created_at", since.toISOString())
        .order("created_at", { ascending: true }).limit(500);
      if (error) return json({ success: false, error: error.message });
      // Só conversa privada com a loja, depois da primeira mensagem: mensagens de grupo
      // (pedidos por código, "[WEBHOOK] Processado: ...") não são resposta à abordagem.
      const out = (msgs || []).filter((m: any) => {
        const l: any = byKey.get(phoneKey(m.phone));
        if (!l || m.whatsapp_group_name) return false;
        if (String(m.message || "").startsWith("[WEBHOOK]")) return false;
        if (l.enviado_em && new Date(m.created_at) < new Date(l.enviado_em)) return false;
        return true;
      }).map((m: any) => {
        const l: any = byKey.get(phoneKey(m.phone));
        return { id: String(m.id), phone: normalizePhone(l.whatsapp), text: m.message || "", at: m.received_at || m.created_at, nome_loja: l.nome_loja, handle: l.handle };
      });
      return json({ success: true, replies: out });
    }

    // Marca o número como "pediu para sair" (cria o lead se não existir)
    if (action === "opt_out") {
      const key = phoneKey(body.phone);
      if (key.length < 10) return json({ success: false, error: "phone inválido" }, 400);
      const { data: known } = await admin.from("prospect_leads").select("id, whatsapp");
      const ids = (known || []).filter((l: any) => phoneKey(l.whatsapp) === key).map((l: any) => l.id);
      if (ids.length) await admin.from("prospect_leads").update({ status: "descartado", erro: "pediu para sair" }).in("id", ids);
      else await admin.from("prospect_leads").insert({ whatsapp: normalizePhone(body.phone), fonte: "agente", status: "descartado", erro: "pediu para sair" });
      return json({ success: true });
    }

    return json({ success: false, error: "action inválida (status, send, replies, opt_out)" }, 400);
  } catch (e) {
    console.error("[prospect-agent]", e);
    return json({ success: false, error: (e as Error)?.message || "erro interno" });
  }
});
