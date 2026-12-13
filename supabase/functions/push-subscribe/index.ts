/**
 * push-subscribe — guarda (ou atualiza) a inscrição de notificação push do navegador de uma cliente da loja.
 * Quem chama: as páginas públicas da loja quando a cliente aceita receber notificações (com endpoint e chaves do navegador,
 * e opcionalmente nome, telefone e @ do Instagram). Limite: 30 chamadas por minuto (rate-limit).
 * Tabelas: customers (tenta ligar a inscrição à cliente pelo telefone) e push_subscriptions (uma linha por endpoint).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// ===== Seção: Entrada da função =====
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = await req.json();
    const { tenant_id, customer_id, endpoint, p256dh, auth, user_agent, name, phone, instagram_handle } = body || {};
    if (!tenant_id || !endpoint || !p256dh || !auth) {
      return new Response(JSON.stringify({ success: false, error: "Dados obrigatórios ausentes." }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const rlBlocked = await enforceRateLimit(req, supabase, "push-subscribe", 30, 60);
    if (rlBlocked) return rlBlocked;

    // Try to link with an existing customer by phone
    let linkedCustomerId: number | null = customer_id ?? null;
    if (!linkedCustomerId && phone) {
      const digits = String(phone).replace(/\D/g, "");
      const { data: cust } = await supabase.from("customers").select("id").eq("tenant_id", tenant_id).ilike("phone", `%${digits.slice(-10)}%`).limit(1).maybeSingle();
      if (cust) linkedCustomerId = (cust as any).id;
    }

    // Grava a inscrição como ativa (se o endpoint já existe, atualiza)
    const row = {
      tenant_id, customer_id: linkedCustomerId, endpoint, p256dh, auth,
      user_agent: user_agent || null,
      name: name || null, phone: phone || null, instagram_handle: instagram_handle || null,
      is_active: true, last_seen_at: new Date().toISOString(),
    };
    const { error } = await supabase.from("push_subscriptions").upsert(row, { onConflict: "endpoint" });
    if (error) throw error;
    return new Response(JSON.stringify({ success: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e: any) {
    return new Response(JSON.stringify({ success: false, error: e?.message || "erro" }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
