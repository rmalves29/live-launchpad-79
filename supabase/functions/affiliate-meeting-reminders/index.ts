// Roda a cada minuto: alerta o aprovador 5 min antes e manda o link ao lead no horário da reunião.
// Idempotente: cada envio é "reservado" com update condicional antes de mandar.
//
// affiliate-meeting-reminders — Edge Function chamada pelo agendamento (cron) a cada minuto.
// Faz: (1) alerta ao aprovador 5 min antes da reunião; (1b) aviso ao cliente da agenda da Manuela;
//   (2) link do Meet ao lead na hora; (3) envia as mensagens pendentes da fila de boas-vindas (tenant_welcome_jobs).
// Tabelas: app_settings (telefone do aprovador), platform_affiliate_leads, platform_affiliates, tenant_welcome_jobs.
// Envio: função zapi-send-message (número da plataforma, com reserva pelo número do Jarvis) e WhatsApp da Manuela.
// deno-lint-ignore-file no-explicit-any
import { ORDERZAP_TENANT_ID } from "../_shared/platform.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { formatBrt } from "../_shared/affiliate-agenda.ts";
import { JARVIS_TENANT_ID } from "../_shared/jarvis-agenda.ts";
import { sendByManuela } from "../_shared/manuela-send.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
/** Cliente Supabase com chave de serviço. */
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

/** Envia WhatsApp pela função zapi-send-message usando o número de uma loja. Devolve null se deu certo, ou o erro. */
async function sendVia(tenantId: string, phone: string | null, message: string) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 10) return "telefone inválido";
  const { data, error } = await sb.functions.invoke("zapi-send-message", { body: { tenant_id: tenantId, phone: digits, message } });
  if (error) return error.message;
  if (data?.error) return String(data.error);
  if (data?.sent === false || data?.success === false) return "envio recusado";
  return null;
}
// Afiliadas: número da OrderZap. Se ele estiver fora do ar, tenta pelo número do Jarvis.
async function send(phone: string | null, message: string) {
  const err = await sendVia(ORDERZAP_TENANT_ID, phone, message);
  return err ? await sendVia(JARVIS_TENANT_ID, phone, message) : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  let alerts = 0, links = 0;
  try {
    // Número de quem aprova/atende as reuniões (configuração geral do app)
    const { data: appr } = await sb.from("app_settings").select("onboarding_approver_phone").limit(1).maybeSingle();
    const approver = String(appr?.onboarding_approver_phone || "").replace(/\D/g, "");

    // 1) alerta 5 min antes (janela: começa em até 5 min e ainda não começou)
    const { data: soon } = await sb.from("platform_affiliate_leads")
      .update({ alert_sent_at: iso(now) })
      .or("status.eq.reuniao_agendada,meeting_type.eq.onboarding").is("alert_sent_at", null)
      .gt("meeting_at", iso(now)).lte("meeting_at", iso(now + 5 * 60e3))
      .select("id, nome, empresa, whatsapp, instagram, meeting_at, meeting_link, affiliate_id");
    // ATENÇÃO: sem número do aprovador o laço para, mas os alertas já foram marcados como enviados (não serão reenviados).
    for (const l of soon || []) {
      if (!approver) { console.warn("[reminders] sem número aprovador"); break; }
      let afName = "";
      if (l.affiliate_id) afName = (await sb.from("platform_affiliates").select("nome").eq("id", l.affiliate_id).maybeSingle()).data?.nome || "";
      const err = await send(approver, `⏰ Reunião em 5 minutos (${formatBrt(l.meeting_at)})\n${l.nome} · ${l.empresa || "-"}\nWhatsApp: ${l.whatsapp || "-"}` +
        (l.instagram ? `\nInstagram: @${l.instagram}` : "") + (afName ? `\nIndicação: ${afName}` : "") + `\n${l.meeting_link || "Sem link do Meet (Google Agenda não conectado)"}`);
      if (err) console.error("[reminders] alerta:", err); else alerts++;
    }

    // 1b) leads da agenda da Manuela (Jarvis): aviso ao cliente 5 min antes, pelo número do Jarvis
    const { data: soonJ } = await sb.from("platform_affiliate_leads")
      .update({ client_alert_sent_at: iso(now) })
      .eq("origem", "jarvis").eq("status", "reuniao_agendada").is("client_alert_sent_at", null)
      .gt("meeting_at", iso(now)).lte("meeting_at", iso(now + 5 * 60e3))
      .select("id, nome, whatsapp, meeting_at");
    for (const l of soonJ || []) {
      const err = await sendVia(JARVIS_TENANT_ID, l.whatsapp, `Oi, ${String(l.nome).split(" ")[0]}! Aqui é a Manuela, da Cartzy 😊 ` +
        `Nossa reunião com o Rafael começa daqui a pouco, às ${formatBrt(l.meeting_at).split(" às ")[1]}. Em 5 minutos eu te mando o link por aqui.`);
      if (err) console.error("[reminders] aviso Jarvis:", err); else alerts++;
    }

    // 2) link do Meet ao lead no horário (até 30 min de atraso)
    const { data: due } = await sb.from("platform_affiliate_leads")
      .update({ link_sent_at: iso(now) })
      .or("status.eq.reuniao_agendada,meeting_type.eq.onboarding").is("link_sent_at", null)
      .lte("meeting_at", iso(now)).gt("meeting_at", iso(now - 30 * 60e3))
      .select("id, nome, whatsapp, meeting_link, origem");
    for (const l of due || []) {
      if (!l.meeting_link) continue;
      const err = l.origem === "jarvis"
        ? await sendVia(JARVIS_TENANT_ID, l.whatsapp, `${String(l.nome).split(" ")[0]}, chegou a hora! 🙂 Entre por este link: ${l.meeting_link}`)
        : await send(l.whatsapp, `Olá, ${String(l.nome).split(" ")[0]}! Nossa reunião começa agora 🙂\nEntre por aqui: ${l.meeting_link}`);
      if (err) console.error("[reminders] link:", err); else links++;
    }
    // 3) boas-vindas de empresa nova: link de pagamento 5 min depois do acesso (fila do tenant-welcome)
    let welcomes = 0;
    const { data: jobs } = await sb.from("tenant_welcome_jobs")
      .update({ status: "enviando" })
      .eq("status", "pendente").lte("send_after", iso(now))
      .select("id, phone, message");
    for (const j of jobs || []) {
      const err = await sendByManuela(sb, j.phone, j.message);
      await sb.from("tenant_welcome_jobs").update(err
        ? { status: "erro", error: err.slice(0, 300) }
        : { status: "enviado", sent_at: iso(Date.now()), error: null }).eq("id", j.id);
      if (err) console.error("[reminders] boas-vindas:", err); else welcomes++;
    }
    return new Response(JSON.stringify({ success: true, alerts, links, welcomes }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e) {
    console.error("[reminders]", e);
    return new Response(JSON.stringify({ success: false, error: String(e) }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
