// Dispatcher (cron) da automação de retorno.
// A cada execução:
//   1. Marca como 'expired' pendências vencidas.
//   2. Pega pendências scheduled com invite_send_at <= now() e dispara o
//      convite privado no WhatsApp, movendo para status = 'invited'.
//
// Parte do Fluxo de Envio (grupos VIP): "automação de retorno" = convidar de volta quem saiu de um grupo.
// As pendências são criadas por fe-return-automation-trigger (tabela fe_return_pending); este arquivo as envia.
// Tabelas: fe_return_pending, fe_return_automations (texto do convite e se está ativa), fe_groups (nome e link),
// customers (nome da pessoa). O envio é feito pela função zapi-send-message (mensagem privada, não no grupo).
// Variáveis do texto do convite: {nome}, {grupo} e {link_grupo}.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Cabeçalhos CORS (permite chamada a partir do navegador).
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Rate limit: 1 mensagem a cada 5s. Cron roda a cada 1min → processamos até 12 por execução.
const BATCH = 12;
const RATE_LIMIT_MS = 5000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Troca as variáveis entre chaves no texto (ex.: nome, grupo, link do grupo) pelos valores; variável desconhecida vira vazio. */
function fillVars(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{(\w+)\}/g, (_m, k) => vars[k] ?? "");
}

// ===== Seção: Entrada da função (chamada pelo cron) =====
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const nowIso = new Date().toISOString();
  let expired = 0;
  let invited = 0;
  let failed = 0;

  try {
    // Expirar convites/vencidos
    const { data: expiredRows } = await supabase
      .from("fe_return_pending")
      .update({ status: "expired" })
      .in("status", ["scheduled", "invited"])
      .lt("expires_at", nowIso)
      .select("id");
    expired = expiredRows?.length || 0;

    // Buscar convites prontos para envio
    const { data: due } = await supabase
      .from("fe_return_pending")
      .select("id, tenant_id, automation_id, group_id, group_jid, phone")
      .eq("status", "scheduled")
      .lte("invite_send_at", nowIso)
      .limit(BATCH);

    // ATENÇÃO: a pendência só muda de status depois do envio; se duas execuções se sobrepuserem (12 envios x 5 s = ~60 s), o mesmo convite pode sair duas vezes.
    for (const p of due || []) {
      try {
        // Busca ao mesmo tempo a automação, o grupo e o nome do cliente
        const [{ data: a }, { data: g }, { data: cust }] = await Promise.all([
          supabase
            .from("fe_return_automations")
            .select("invite_message, is_active")
            .eq("id", p.automation_id)
            .maybeSingle(),
          p.group_id
            ? supabase
                .from("fe_groups")
                .select("group_name, invite_link")
                .eq("id", p.group_id)
                .maybeSingle()
            : Promise.resolve({ data: null } as any),
          supabase
            .from("customers")
            .select("name")
            .eq("tenant_id", p.tenant_id)
            .eq("phone", p.phone)
            .maybeSingle(),
        ]);

        // Automação desligada ou apagada: cancela a pendência
        if (!a || !a.is_active) {
          await supabase
            .from("fe_return_pending")
            .update({ status: "cancelled", error_message: "automation inactive" })
            .eq("id", p.id);
          continue;
        }

        // Monta o texto do convite com as variáveis
        const msg = fillVars(a.invite_message || "", {
          nome: (cust as any)?.name || "",
          grupo: (g as any)?.group_name || "",
          link_grupo: (g as any)?.invite_link || "",
        });

        // Envia a mensagem privada pelo WhatsApp da loja
        const { error: sendErr } = await supabase.functions.invoke(
          "zapi-send-message",
          { body: { tenant_id: p.tenant_id, phone: p.phone, message: msg } },
        );

        if (sendErr) throw sendErr;

        await supabase
          .from("fe_return_pending")
          .update({ status: "invited", invite_sent_at: new Date().toISOString() })
          .eq("id", p.id);
        invited++;
      } catch (e: any) {
        // Falha no envio: marca a pendência como "failed" com o motivo
        failed++;
        await supabase
          .from("fe_return_pending")
          .update({ status: "failed", error_message: String(e?.message || e).slice(0, 500) })
          .eq("id", p.id);
      }
      // Rate limit: 1 msg / 5s
      await sleep(RATE_LIMIT_MS);
    }

    return new Response(
      JSON.stringify({ ok: true, expired, invited, failed }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e: any) {
    console.error("[fe-return-automation-dispatcher] fatal:", e?.message);
    return new Response(JSON.stringify({ ok: false, error: e?.message, expired, invited, failed }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
