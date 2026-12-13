/**
 * frenet-tracking-sync — atualiza o rastreio dos pedidos enviados pela Frenet (rodada por agendamento/cron).
 *
 * Pega até 200 pedidos com envio Frenet (id do envio começando com "frenet_") que ainda não estão "entregue",
 * chama a função frenet-labels (ação de rastreio) para cada um e, conforme os eventos, marca o pedido como
 * postado ou como entregue. Tabela: orders. Regras de "postado" em _shared/postage-confirmation.ts.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isPostedFromEvents, isPostedStatus } from "../_shared/postage-confirmation.ts";

// Cabeçalhos CORS (permite chamada a partir do navegador).
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Cron job: percorre pedidos Frenet com envio pendente e atualiza rastreio
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Pedidos Frenet ainda não entregues
    const { data: orders } = await supabase
      .from("orders")
      .select("id, tenant_id, melhor_envio_shipment_id, melhor_envio_tracking_code, observation, order_status")
      .like("melhor_envio_shipment_id", "frenet_%")
      .neq("order_status", "entregue")
      .limit(200);

    let processed = 0;
    let updated = 0;
    const results: any[] = [];

    for (const order of orders || []) {
      processed++;
      try {
        // Consulta o rastreio pela função frenet-labels (com a chave de serviço)
        const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/frenet-labels`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
          },
          body: JSON.stringify({ action: "get_tracking", tenant_id: order.tenant_id, order_id: order.id }),
        });
        const data = await r.json();
        if (data?.success) {
          updated++;
          // Se algum evento indica entrega, marca order_status=entregue
          const events = data.tracking?.events || [];
          const delivered = isPostedFromEvents(events) && /entregue|delivered/i.test(
            JSON.stringify(events.map((e: any) => e?.EventDescription || e?.description || e?.status || ""))
          );
          const posted = isPostedFromEvents(events);
          if (delivered) {
            await supabase.from("orders").update({ order_status: "entregue", tracking_posted: true }).eq("id", order.id);
          } else if (posted) {
            await supabase.from("orders").update({ tracking_posted: true }).eq("id", order.id);
          }
        }
        results.push({ order_id: order.id, ok: !!data?.success });
      } catch (e: any) {
        results.push({ order_id: order.id, error: e.message });
      }
    }

    return new Response(JSON.stringify({ success: true, processed, updated, results }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: any) {
    console.error("[frenet-tracking-sync] Error:", error);
    return new Response(JSON.stringify({ success: false, error: error.message }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
