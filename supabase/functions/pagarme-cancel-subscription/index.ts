/**
 * pagarme-cancel-subscription — cancela a assinatura do plano do Cartzy de uma empresa.
 * Quem chama: a tela de assinatura/plano, com { subscription_id } e o login do usuário no cabeçalho.
 * Permissão: admin da própria empresa ou super admin. Usa a conta Pagar.me do Cartzy (PAGARME_ORDERZAP_API_KEY).
 * O que faz: apaga a assinatura na Pagar.me (se existir) e marca a linha de subscription_recurrences como cancelada,
 * valendo até o fim do período atual. Tabelas: subscription_recurrences, profiles. Sempre responde 200.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Endereço base da API v5 da Pagar.me. */
const PAGARME_API = "https://api.pagar.me/core/v5";

/** Monta resposta JSON com CORS. */
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// ===== Seção: Entrada da função =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    // Confere o login do usuário
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ success: false, error: "Não autenticado" }, 200);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );

    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes.user;
    if (!user) return json({ success: false, error: "Usuário inválido" }, 200);

    const { subscription_id } = await req.json();
    if (!subscription_id) return json({ success: false, error: "subscription_id obrigatório" }, 200);

    // Busca a assinatura pedida
    const { data: row } = await supabase
      .from("subscription_recurrences")
      .select("*")
      .eq("id", subscription_id)
      .maybeSingle();

    if (!row) return json({ success: false, error: "Assinatura não encontrada" }, 200);

    // Só o admin da empresa dona da assinatura ou o super admin pode cancelar
    const { data: profile } = await supabase
      .from("profiles")
      .select("tenant_id, role")
      .eq("id", user.id)
      .maybeSingle();

    const isSuper = profile?.role === "super_admin";
    const isOwner = profile?.tenant_id === row.tenant_id && (profile?.role === "tenant_admin" || isSuper);
    if (!isOwner && !isSuper) return json({ success: false, error: "Sem permissão" }, 200);

    const apiKey = Deno.env.get("PAGARME_ORDERZAP_API_KEY");
    if (!apiKey) return json({ success: false, error: "PAGARME_ORDERZAP_API_KEY não configurada" }, 200);
    const auth = "Basic " + btoa(`${apiKey}:`);

    // Cancela na Pagar.me, se a assinatura já existe lá
    if (row.pagarme_subscription_id) {
      const resp = await fetch(`${PAGARME_API}/subscriptions/${row.pagarme_subscription_id}`, {
        method: "DELETE",
        headers: { Authorization: auth, "Content-Type": "application/json" },
      });
      const out = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        console.error("[pagarme-cancel] erro:", resp.status, out);
        return json({ success: false, error: out?.message || "Erro ao cancelar na Pagar.me" }, 200);
      }
    }

    // Marca como cancelada no banco (continua valendo até o fim do período pago)
    await supabase
      .from("subscription_recurrences")
      .update({
        status: "canceled",
        canceled_at: new Date().toISOString(),
        cancel_at: row.current_period_end,
      })
      .eq("id", subscription_id);

    return json({ success: true });
  } catch (err) {
    console.error("[pagarme-cancel] erro:", err);
    return json({ success: false, error: String(err?.message || err) }, 200);
  }
});
