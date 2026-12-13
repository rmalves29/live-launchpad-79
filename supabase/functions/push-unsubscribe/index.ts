/**
 * push-unsubscribe — desativa a inscrição de notificação push de um navegador (pelo endpoint).
 * Quem chama: as páginas públicas da loja quando a cliente desliga as notificações. Tabela: push_subscriptions. Sempre responde 200.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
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
    const { endpoint } = await req.json();
    if (!endpoint) return new Response(JSON.stringify({ success: false, error: "endpoint requerido" }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    await supabase.from("push_subscriptions").update({ is_active: false }).eq("endpoint", endpoint);
    return new Response(JSON.stringify({ success: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e: any) {
    return new Response(JSON.stringify({ success: false, error: e?.message }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
