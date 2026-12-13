/**
 * push-vapid-public-key — devolve a chave pública VAPID (variável VAPID_PUBLIC_KEY), que o navegador precisa
 * para se inscrever nas notificações push. Quem chama: as páginas da loja antes de pedir permissão. Pública, sem banco.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
// ===== Seção: Entrada da função =====
serve((req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY") || "";
  return new Response(JSON.stringify({ publicKey }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
