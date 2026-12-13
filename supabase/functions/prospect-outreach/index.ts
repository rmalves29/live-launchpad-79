/**
 * prospect-outreach — envio de prospecção pelo WhatsApp da OrderZap (instância UazAPI da empresa técnica ORDERZAP_TENANT_ID).
 * Quem chama: o painel de prospecção do super admin. Só super_admin.
 * Ações: send (envia a mensagem simulando digitação, depois etiqueta "lead" e arquiva a conversa), tag_archive (etiqueta e
 * arquiva até 200 números) e check (mostra se a conversa existe, está arquivada e as etiquetas).
 * Tabelas: profiles (permissão), whatsapp_messages (registro do envio). WhatsApp: _shared/uazapi-api.ts.
 */
import { ORDERZAP_TENANT_ID } from "../_shared/platform.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  getUazapiConfig, sendText, runTypingSegments, sendPresenceAvailable,
  ensureLabel, addChatLabel, archiveChat, findChat, type UazapiConfig,
} from "../_shared/uazapi-api.ts";

/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
/** Nome da etiqueta colocada na conversa de cada loja abordada. */
const LABEL_NAME = "lead";

/** Monta resposta JSON com CORS. */
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

/** Pausa em milissegundos. */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Só dígitos e põe o DDI 55 quando vier só com DDD (10 ou 11 dígitos). */
function normalizePhone(p: unknown): string {
  let d = String(p ?? "").replace(/\D/g, "");
  if (d && !d.startsWith("55") && (d.length === 10 || d.length === 11)) d = "55" + d;
  return d;
}

// ===== Seção: Entrada e permissão (só super admin) =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const admin = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
    const userClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) return json({ error: "Unauthorized" }, 401);
    const { data: profile } = await admin.from("profiles").select("role").eq("id", userData.user.id).maybeSingle();
    if (profile?.role !== "super_admin") return json({ error: "Forbidden: super_admin role required" }, 403);

    const body = await req.json().catch(() => ({}));
    const action = body?.action;

    // Instância de WhatsApp da OrderZap
    const { cfg, error: cfgErr } = await getUazapiConfig(admin, ORDERZAP_TENANT_ID);
    if (!cfg) return json({ success: false, error: cfgErr || "Instância OrderZap indisponível" });

    // cache do id da etiqueta nesta execução
    // cache só do sucesso: falha tenta de novo no próximo telefone
    let cachedLabelId: string | null = null;
    const getLabel = async (): Promise<{ labelId?: string; error?: string }> => {
      if (cachedLabelId) return { labelId: cachedLabelId };
      const r = await ensureLabel(cfg, LABEL_NAME);
      if (r.labelId) cachedLabelId = r.labelId;
      return r;
    };

    /**
     * Coloca a etiqueta "lead" e arquiva a conversa do número (usando o id real da conversa, com ou sem o nono dígito).
     * Confere se ficou arquivada e tenta de novo uma vez. Devolve o que deu certo e a lista de erros.
     */
    const tagAndArchive = async (c: UazapiConfig, phone: string) => {
      const errors: string[] = [];
      // usa o chatid real se o /chat/find mostrar número diferente (com/sem 9)
      const before = await findChat(c, phone);
      const target = before.chatid ? before.chatid.split("@")[0] : phone;
      let labeled = false;
      const lbl = await getLabel();
      if (lbl.labelId) {
        const r = await addChatLabel(c, target, lbl.labelId);
        labeled = r.success;
        if (!r.success) errors.push(`etiqueta: ${r.error}`);
      } else errors.push(`etiqueta: ${lbl.error}`);
      let a = await archiveChat(c, target, true);
      if (!a.success) errors.push(`arquivar: ${a.error}`);
      await sleep(2000);
      let check = await findChat(c, target);
      if (!check.archived) {
        a = await archiveChat(c, target, true);
        if (!a.success) errors.push(`arquivar (2ª): ${a.error}`);
        await sleep(3000);
        check = await findChat(c, target);
      }
      if (!check.found) errors.push(`verificação: chat não encontrado no /chat/find${check.error ? ` (${check.error})` : ""}`);
      return {
        chatid_used: target, chatid_differs: target !== phone, labeled, archived: a.success,
        archived_verified: check.archived === true, labels: check.labels ?? null, errors,
      };
    };

    // ===== Seção: Ações =====
    if (action === "send") {
      const phone = normalizePhone(body.phone);
      const message = typeof body.message === "string" ? body.message.trim() : "";
      if (phone.length < 12 || !message) return json({ success: false, error: "phone e message são obrigatórios" }, 400);

      try { await runTypingSegments(cfg, phone, message.length); } catch { /* ignore */ }
      const sent = await sendText(cfg, phone, message);
      try { await sendPresenceAvailable(cfg, phone); } catch { /* ignore */ }
      try {
        await admin.from("whatsapp_messages").insert({
          tenant_id: ORDERZAP_TENANT_ID,
          phone,
          message: message.substring(0, 500),
          type: "outgoing",
          sent_at: new Date().toISOString(),
          zapi_message_id: sent.messageId ?? null,
          delivery_status: sent.success ? "SENT" : "FAILED",
        });
      } catch (e) { console.error("[prospect-outreach] log error", e); }

      if (!sent.success) return json({ success: false, sent: false, labeled: false, archived: false, errors: [`envio: ${sent.error}`] });
      // Espera 8 s depois do envio antes de etiquetar e arquivar
      await sleep(8000);
      const t = await tagAndArchive(cfg, phone);
      return json({ success: true, sent: true, ...t });
    }

    // Etiqueta e arquiva uma lista de números
    if (action === "tag_archive") {
      const phones: string[] = Array.isArray(body.phones) ? body.phones.map(normalizePhone).filter((p: string) => p.length >= 12) : [];
      if (!phones.length) return json({ success: false, error: "phones é obrigatório" }, 400);
      if (phones.length > 200) return json({ success: false, error: "máximo de 200 telefones" }, 400);
      const results: Record<string, unknown>[] = [];
      for (const phone of phones) results.push({ phone, ...(await tagAndArchive(cfg, phone)) });
      return json({ success: true, results });
    }

    // Só consulta a situação das conversas
    if (action === "check") {
      const phones: string[] = Array.isArray(body.phones) ? body.phones.map(normalizePhone).filter((p: string) => p.length >= 12) : [];
      if (!phones.length) return json({ success: false, error: "phones é obrigatório" }, 400);
      if (phones.length > 200) return json({ success: false, error: "máximo de 200 telefones" }, 400);
      const results: Record<string, unknown>[] = [];
      for (const phone of phones) {
        const r = await findChat(cfg, phone);
        results.push({ phone, found: r.found, chatid: r.chatid ?? null, archived: r.archived ?? null, labels: r.labels ?? null, raw_resumido: r.raw ?? null, error: r.error });
      }
      return json({ success: true, results });
    }

    return json({ success: false, error: "action inválida (use send, tag_archive ou check)" }, 400);
  } catch (e: any) {
    console.error("[prospect-outreach]", e);
    return json({ success: false, error: e?.message || "erro interno" });
  }
});
