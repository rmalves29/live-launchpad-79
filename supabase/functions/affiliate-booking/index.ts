// Programa de afiliados: agenda pública (/indicacao), indicação pelo painel do afiliado e gestão de reuniões no admin.
//
// affiliate-booking — Edge Function pública (POST com campo "action") do programa de afiliados da Cartzy.
// Quem chama: página pública /indicacao e /i/<código> (horários e agendamento), página /agenda e a conversa da
//   Manuela (Jarvis), painel do afiliado (indicar) e tela de reuniões do super admin (remarcar, cancelar, Google).
// Tabelas: platform_affiliates, platform_affiliate_settings (agenda), platform_affiliate_leads, profiles, tenants;
//   RPC platform_lead_register. Também cria/move eventos no Google Agenda e manda WhatsApp pela zapi-send-message.
// Ações: slots, book, jarvis_slots, jarvis_book, indicate, google_status, admin_reschedule, admin_cancel, admin_retry_google.
// deno-lint-ignore-file no-explicit-any
import { ORDERZAP_TENANT_ID } from "../_shared/platform.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { formatBrt, isValidSlot, listSlots, normalizeAgenda } from "../_shared/affiliate-agenda.ts";
import { createMeetEvent, deleteEvent, googleConfigured, moveEvent } from "../_shared/google-calendar.ts";
import { availableSlots, isSlotFree } from "../_shared/agenda-availability.ts";
import { JARVIS_MINUTES, JARVIS_TENANT_ID, jarvisSlotFree, jarvisSlots } from "../_shared/jarvis-agenda.ts";

// ===== Seção: Configuração e ajudantes =====
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

/** Endereço do app (usado no link de indicação) e cliente Supabase com chave de serviço. */
const SITE = "https://app.cartzy.com.br";
const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const sb = createClient(url, serviceKey, { auth: { persistSession: false } });
/** Limpa um valor de texto (sem espaços nas pontas) e corta no tamanho máximo. */
const s = (v: unknown, max = 300) => String(v ?? "").trim().slice(0, max);

let DRY = false; // testes: sem WhatsApp real e sem evento real

/** Envia WhatsApp pela função zapi-send-message (pela loja da plataforma por padrão). Devolve null se deu certo ou o erro. */
async function sendWhatsApp(phone: string | null, message: string, tenantId = ORDERZAP_TENANT_ID): Promise<string | null> {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 10) return "telefone inválido";
  if (DRY) { console.log("[affiliate-booking] DRY whatsapp", digits.slice(-4)); return null; }
  const { data, error } = await sb.functions.invoke("zapi-send-message", { body: { tenant_id: tenantId, phone: digits, message } });
  if (error) return error.message;
  if (data?.error) return String(data.error);
  if (data?.sent === false || data?.success === false) return "envio recusado";
  return null;
}

/** Busca um afiliado APROVADO pelo código de indicação (só letras e números, maiúsculas). */
async function approvedByCode(codigo: unknown) {
  const c = s(codigo, 30).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!c) return null;
  const { data } = await sb.from("platform_affiliates").select("id, nome, codigo").eq("codigo", c).eq("status", "aprovado").maybeSingle();
  return data;
}

/** Lê a agenda (dias e horários) configurada pelo admin para as reuniões de afiliados. */
async function agenda() {
  const { data } = await sb.from("platform_affiliate_settings").select("agenda").eq("id", 1).maybeSingle();
  return normalizeAgenda(data?.agenda);
}

/** Horários futuros já ocupados (reuniões agendadas e onboardings). */
async function bookedSlots() {
  const { data } = await sb.from("platform_affiliate_leads").select("meeting_at")
    .or("status.eq.reuniao_agendada,meeting_type.eq.onboarding").gte("meeting_at", new Date().toISOString());
  return (data || []).map((r: any) => r.meeting_at as string);
}

/** Cria/move o evento no Google; sem Google conectado a reunião fica salva e o admin vê o aviso. */
async function syncGoogle(lead: any, minutes: number) {
  if (DRY) return { link: lead.meeting_link ?? null, error: null };
  if (!googleConfigured()) {
    await sb.from("platform_affiliate_leads").update({ google_error: "Google Agenda não conectado" }).eq("id", lead.id);
    return { link: null, error: "Google Agenda não conectado" };
  }
  try {
    if (lead.google_event_id) {
      await moveEvent(lead.google_event_id, lead.meeting_at, minutes);
      await sb.from("platform_affiliate_leads").update({ google_error: null }).eq("id", lead.id);
      return { link: lead.meeting_link, error: null };
    }
    const ev = await createMeetEvent({
      summary: `Cartzy · ${lead.empresa || lead.nome}`,
      description: `Lead: ${lead.nome}\nEmpresa: ${lead.empresa || "-"}\nWhatsApp: ${lead.whatsapp || "-"}${lead.email ? `\nE-mail: ${lead.email}` : ""}${lead.origem === "jarvis" ? "\nOrigem: agenda da Manuela (Jarvis)" : ""}\nInstagram: ${lead.instagram ? "@" + lead.instagram : "-"}\nVende em live: ${lead.vende_live ? "sim" : "não"}`,
      start: lead.meeting_at, minutes,
    });
    await sb.from("platform_affiliate_leads").update({ google_event_id: ev.id, meeting_link: ev.link, google_error: null }).eq("id", lead.id);
    return { link: ev.link, error: null };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    console.error("[affiliate-booking] google:", msg);
    await sb.from("platform_affiliate_leads").update({ google_error: msg }).eq("id", lead.id);
    return { link: null, error: msg };
  }
}

/** Marca o horário (constraint única impede dois no mesmo slot). */
async function setMeeting(leadId: string, at: string, onboarding = false): Promise<{ lead?: any; error?: string }> {
  // Onboarding (contratação direta) mantém o status do funil; apresentação volta para 'reuniao_agendada'
  const patch = onboarding ? { meeting_at: at, alert_sent_at: null, link_sent_at: null } : { meeting_at: at, status: "reuniao_agendada", meeting_type: "apresentacao" };
  const { data, error } = await sb.from("platform_affiliate_leads")
    .update(patch).eq("id", leadId).select("*").single();
  if (error) return { error: error.code === "23505" ? "Esse horário acabou de ser reservado. Escolha outro." : "Não foi possível agendar agora" };
  return { lead: data };
}

/** Texto de confirmação da reunião enviado por WhatsApp (com o link, se já existir). */
const confirmText = (nome: string, at: string, link: string | null) =>
  `Olá, ${nome.split(" ")[0]}! ✅ Sua reunião com a Cartzy está confirmada para ${formatBrt(at)} (horário de Brasília), com duração de 30 minutos.` +
  (link ? `\n\nLink da reunião: ${link}` : `\n\nVocê vai receber o link da reunião aqui no horário marcado.`);

/** Usuário logado a partir do token do cabeçalho Authorization (ou null). */
async function authUser(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const { data } = await createClient(url, anonKey, { global: { headers: { Authorization: auth } } }).auth.getUser();
  return data?.user ?? null;
}

// ===== Seção: Roteamento das ações =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const action = s(body?.action, 30);
    // Modo de teste (sem WhatsApp/Google reais) só vale com a chave de serviço
    DRY = body?.dry_run === true && req.headers.get("Authorization") === `Bearer ${serviceKey}`;

    // ---------- público ----------
    if (action === "slots") {
      const a = await agenda();
      const aff = await approvedByCode(body.ref);
      return json({ success: true, slots: await availableSlots(a, await bookedSlots()), affiliate: aff ? { nome: aff.nome, codigo: aff.codigo } : null });
    }

    if (action === "book") {
      // Agendamento pela página pública: valida dados, confere horário, registra o lead, marca a reunião, Google e WhatsApp
      const nome = s(body.nome, 120), empresa = s(body.empresa, 120), whatsapp = s(body.whatsapp, 30), instagram = s(body.instagram, 120);
      const at = s(body.meeting_at, 40);
      if (!nome || !empresa || whatsapp.replace(/\D/g, "").length < 10) return json({ success: false, error: "Informe nome, empresa e WhatsApp com DDD" });
      const a = await agenda();
      if (!(await isSlotFree(a, at, await bookedSlots()))) return json({ success: false, error: "Horário indisponível. Escolha outro." });
      const aff = await approvedByCode(body.ref);
      const { data: reg, error: rErr } = await sb.rpc("platform_lead_register", {
        _affiliate_id: aff?.id ?? null, _nome: nome, _empresa: empresa, _whatsapp: whatsapp, _instagram: instagram,
        _vende_live: typeof body.vende_live === "boolean" ? body.vende_live : null, _origem: "landing", _notas: null,
      });
      if (rErr || !reg?.ok) return json({ success: false, error: reg?.error || "Não foi possível enviar agora" });
      const slotIso = new Date(at).toISOString();
      const r = await setMeeting(reg.lead_id, slotIso);
      if (r.error) return json({ success: false, error: r.error });
      const g = await syncGoogle(r.lead, a.duracao);
      const wErr = await sendWhatsApp(r.lead.whatsapp, confirmText(nome, slotIso, g.link));
      if (wErr) console.warn("[affiliate-booking] confirmação WhatsApp:", wErr);
      return json({ success: true, meeting_at: slotIso, lead_id: DRY ? reg.lead_id : undefined, whatsapp_sent: !wErr });
    }

    // ---------- agenda da Manuela (Jarvis): pública, /agenda ----------
    if (action === "jarvis_slots") {
      return json({ success: true, slots: await jarvisSlots(await bookedSlots()), minutes: JARVIS_MINUTES });
    }

    if (action === "jarvis_book") {
      // Agendamento pela agenda da Manuela: mesmos passos, com e-mail opcional e lead marcado como origem Jarvis
      const nome = s(body.nome, 120), email = s(body.email, 160).toLowerCase(), whatsapp = s(body.whatsapp, 30), empresa = s(body.empresa, 120);
      const at = s(body.meeting_at, 40);
      if (!nome || whatsapp.replace(/\D/g, "").length < 10) return json({ success: false, error: "Informe seu nome e o WhatsApp com DDD" });
      // E-mail é opcional (a Manuela marca pela conversa só com nome e telefone); se vier, precisa ser válido.
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ success: false, error: "Informe um e-mail válido" });
      if (!(await jarvisSlotFree(at, await bookedSlots()))) return json({ success: false, error: "Esse horário não está mais livre. Escolha outro." });
      const { data: reg, error: rErr } = await sb.rpc("platform_lead_register", {
        _affiliate_id: null, _nome: nome, _empresa: empresa, _whatsapp: whatsapp, _instagram: s(body.instagram, 120),
        _vende_live: true, _origem: "jarvis", _notas: "Agendou pela agenda da Manuela (Jarvis)",
      });
      if (rErr || !reg?.ok) return json({ success: false, error: reg?.error || "Não foi possível agendar agora" });
      if (email) await sb.from("platform_affiliate_leads").update({ email }).eq("id", reg.lead_id);
      const slotIso = new Date(at).toISOString();
      const r = await setMeeting(reg.lead_id, slotIso);
      if (r.error) return json({ success: false, error: r.error });
      // Marcado pela Manuela na conversa (ou pela /agenda): o lead passa a ser do Jarvis, para os lembretes
      // da agenda da Manuela (aviso 5 min antes e link na hora) — sem mexer em lead de afiliado.
      if (r.lead.origem !== "jarvis" && r.lead.origem !== "afiliado") {
        await sb.from("platform_affiliate_leads").update({ origem: "jarvis" }).eq("id", reg.lead_id);
      }
      const g = await syncGoogle({ ...r.lead, email: email || null }, JARVIS_MINUTES);
      // Na conversa a própria Manuela confirma: aqui não manda a confirmação de novo.
      if (body.from_chat === true) return json({ success: true, meeting_at: slotIso, google: !g.error, whatsapp_sent: false });
      const wErr = await sendWhatsApp(r.lead.whatsapp,
        `Oi, ${nome.split(" ")[0]}! Aqui é a Manuela, da Cartzy 😊 Sua apresentação com o Rafael está confirmada para ${formatBrt(slotIso)} (horário de Brasília), com 30 minutos.\n\n` +
        `5 minutos antes eu te aviso por aqui, e no horário te mando o link da reunião.`, JARVIS_TENANT_ID);
      if (wErr) console.warn("[affiliate-booking] confirmação Jarvis:", wErr);
      return json({ success: true, meeting_at: slotIso, lead_id: DRY ? reg.lead_id : undefined, whatsapp_sent: !wErr });
    }

    // ---------- afiliado ----------
    if (action === "indicate") {
      // Indicação feita pelo afiliado logado (pode mandar o link de agendamento por WhatsApp ao indicado)
      const user = await authUser(req);
      if (!user) return json({ error: "Unauthorized" }, 401);
      const { data: aff } = await sb.from("platform_affiliates").select("id, nome, codigo, status").eq("user_id", user.id).maybeSingle();
      if (!aff) return json({ success: false, error: "Afiliado não encontrado" });
      if (aff.status !== "aprovado") return json({ success: false, error: "Seu cadastro ainda não foi aprovado" });
      const nome = s(body.nome, 120), empresa = s(body.empresa, 120), whatsapp = s(body.whatsapp, 30);
      if (!nome || whatsapp.replace(/\D/g, "").length < 10) return json({ success: false, error: "Informe nome e WhatsApp com DDD" });
      const { data: reg, error } = await sb.rpc("platform_lead_register", {
        _affiliate_id: aff.id, _nome: nome, _empresa: empresa, _whatsapp: whatsapp, _instagram: s(body.instagram, 120),
        _vende_live: null, _origem: "afiliado", _notas: s(body.observacao, 1000) || null,
      });
      if (error) return json({ success: false, error: "Não foi possível salvar agora" });
      if (!reg?.ok) return json({ success: false, error: reg?.error || "Não foi possível salvar" }); // sem revelar quem indicou
      let sent: boolean | null = null;
      if (body.send_link === true) {
        const msg = `Oi, ${nome.split(" ")[0]}! Aqui é da Cartzy 👋 ${aff.nome.split(" ")[0]} indicou você. ` +
          `Escolha o melhor horário para uma conversa rápida de 30 minutos: ${SITE}/i/${aff.codigo}`;
        sent = !(await sendWhatsApp(whatsapp, msg));
      }
      return json({ success: true, lead_id: DRY ? reg.lead_id : undefined, whatsapp_sent: sent });
    }

    // ---------- super_admin ----------
    // Daqui para baixo: só super admin (confere o papel no perfil)
    const user = DRY ? { id: "dry" } : await authUser(req);
    if (!user) return json({ error: "Unauthorized" }, 401);
    if (!DRY) {
      const { data: prof } = await sb.from("profiles").select("role").eq("id", user.id).maybeSingle();
      if (prof?.role !== "super_admin") return json({ error: "Forbidden" }, 403);
    }

    if (action === "google_status") return json({ success: true, connected: googleConfigured() });

    const leadId = s(body.lead_id, 40);
    const { data: lead } = await sb.from("platform_affiliate_leads").select("*").eq("id", leadId).maybeSingle();
    if (!lead) return json({ success: false, error: "Lead não encontrado" });
    const a = await agenda();

    if (action === "admin_reschedule") {
      // Remarcar: horário futuro, atualiza a reunião (e a data de onboarding da loja), Google e avisa por WhatsApp
      const t = new Date(s(body.meeting_at, 40));
      if (isNaN(t.getTime()) || t.getTime() < Date.now()) return json({ success: false, error: "Escolha um horário futuro" });
      const onb = lead.meeting_type === "onboarding";
      const r = await setMeeting(lead.id, t.toISOString(), onb);
      // ATENÇÃO: a data de onboarding da loja é gravada ANTES de conferir se a remarcação deu certo (se o horário estiver ocupado, a loja fica com a data nova mesmo assim).
      if (onb && lead.tenant_id) await sb.from("tenants").update({ onboarding_meeting_at: t.toISOString() }).eq("id", lead.tenant_id);
      if (r.error) return json({ success: false, error: r.error });
      const g = await syncGoogle(r.lead, a.duracao);
      const wErr = await sendWhatsApp(lead.whatsapp, `Olá, ${lead.nome.split(" ")[0]}! Sua reunião com a Cartzy foi remarcada para ${formatBrt(t.toISOString())} (horário de Brasília).` +
        (g.link ? `\n\nLink: ${g.link}` : ""));
      return json({ success: true, google_error: g.error, whatsapp_sent: !wErr });
    }

    if (action === "admin_cancel") {
      // Cancelar: apaga o evento do Google, limpa a reunião e avisa a cliente se a reunião ainda era futura
      if (lead.google_event_id && !DRY && googleConfigured()) {
        try { await deleteEvent(lead.google_event_id); } catch (e) { console.error("[affiliate-booking] delete:", (e as Error).message); }
      }
      const onb = lead.meeting_type === "onboarding";
      if (onb && lead.tenant_id) await sb.from("tenants").update({ onboarding_meeting_at: null }).eq("id", lead.tenant_id);
      await sb.from("platform_affiliate_leads").update({
        ...(onb ? { meeting_type: "apresentacao" } : { status: "indicado" }), meeting_at: null, meeting_link: null, google_event_id: null, google_error: null,
      }).eq("id", lead.id);
      if (lead.meeting_at && new Date(lead.meeting_at).getTime() > Date.now() && body.notify !== false) {
        await sendWhatsApp(lead.whatsapp, `Olá, ${lead.nome.split(" ")[0]}! Sua reunião com a Cartzy de ${formatBrt(lead.meeting_at)} foi cancelada. Se quiser, é só responder aqui para marcarmos outro horário.`);
      }
      return json({ success: true });
    }

    if (action === "admin_retry_google") {
      // Tentar de novo criar/mover o evento no Google Agenda
      if (!lead.meeting_at || (lead.status !== "reuniao_agendada" && lead.meeting_type !== "onboarding")) return json({ success: false, error: "Lead sem reunião agendada" });
      const g = await syncGoogle(lead, a.duracao);
      return json(g.error ? { success: false, error: g.error } : { success: true, link: g.link });
    }

    return json({ success: false, error: "ação inválida" }, 400);
  } catch (e) {
    console.error("[affiliate-booking]", e);
    return json({ success: false, error: "erro interno" });
  }
});
