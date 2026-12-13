/**
 * Edge function "tracking-posted-sync" — confere se as etiquetas com rastreio já foram postadas na transportadora.
 * Quem chama: cron (configurado numa migration do banco); aceita filtrar por loja e/ou pedido.
 * Para cada pedido (até 50, criados nos últimos 15 dias, com rastreio e ainda não postados) descobre a transportadora
 * e chama a função de etiquetas dela (correios-labels, mandae-labels, mandabem-labels, superfrete-labels,
 * frenet-labels, melhor-envio-labels), que marca o pedido como postado. Tabelas: orders, shipping_integrations.
 */
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/** Cabeçalhos CORS. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Máximo de pedidos conferidos por rodada. */
const BATCH_LIMIT = 50;

// Reconciliação de postagem: consulta o status das etiquetas que ainda não foram
// marcadas como postadas (tracking_posted = false) e delega para a função da
// integração correspondente, que grava tracking_posted = true quando a
// transportadora confirmar a postagem. O trigger trg_send_tracking_whatsapp
// dispara o WhatsApp automaticamente nesse momento.
// ===== Seção: Entrada da função =====
serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    // Filtros opcionais vindos no corpo (loja e pedido)
    let filterTenantId: string | null = null;
    let filterOrderId: number | null = null;
    try {
      const body = await req.json();
      filterTenantId = body?.tenant_id || null;
      filterOrderId = Number.isFinite(Number(body?.order_id)) ? Number(body.order_id) : null;
    } catch { /* sem body */ }

    // Só reconcilia pedidos recentes: evita disparar "pedido enviado" para
    // pedidos antigos que já foram entregues fora do sistema.
    const recentCutoff = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString();

    let query = supabase
      .from("orders")
      .select("id, tenant_id, melhor_envio_shipment_id, shipping_provider")
      .not("melhor_envio_tracking_code", "is", null)
      .neq("melhor_envio_tracking_code", "")
      .eq("tracking_posted", false)
      .neq("is_cancelled", true)
      .gte("created_at", recentCutoff)
      .order("id", { ascending: false })
      .limit(BATCH_LIMIT);

    if (filterTenantId) query = query.eq("tenant_id", filterTenantId);
    if (filterOrderId) query = query.eq("id", filterOrderId);

    const { data: orders, error } = await query;
    if (error) throw error;

    if (!orders || orders.length === 0) {
      return new Response(
        JSON.stringify({ success: true, message: "Nenhuma etiqueta pendente de postagem", checked: 0 }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    console.log(`[tracking-posted-sync] ${orders.length} etiquetas pendentes de postagem`);

    // Provedor ativo por tenant (para pedidos cujo rastreio veio do ERP e não tem shipment_id)
    const tenantIds = [...new Set(orders.map((o: any) => o.tenant_id))];
    const { data: integrations } = await supabase
      .from("shipping_integrations")
      .select("tenant_id, provider")
      .in("tenant_id", tenantIds)
      .eq("is_active", true);
    const providerByTenant = new Map<string, string>();
    for (const i of integrations || []) {
      if (!providerByTenant.has(i.tenant_id)) providerByTenant.set(i.tenant_id, i.provider);
    }

    const results: any[] = [];

    // ===== Seção: Para cada pedido, escolhe a função da transportadora e chama =====
    for (const order of orders) {
      const shipmentId: string = order.melhor_envio_shipment_id || "";

      // Identificar o provedor pelo prefixo do shipment_id
      let fnName: string | null = null;
      let action: string | null = null;
      let bearer = anonKey;
      if (/^PR/i.test(shipmentId)) {
        // Pré-postagem nativa dos Correios (a função exige service role quando chamada pelo cron)
        fnName = "correios-labels";
        action = "get_tracking";
        bearer = serviceKey;
      } else if (shipmentId.startsWith("mandae_")) {
        fnName = "mandae-labels";
        action = "get_tracking";
      } else if (shipmentId.startsWith("mandabem_")) {
        fnName = "mandabem-labels";
        action = "get_tracking";
      } else if (shipmentId.startsWith("superfrete_")) {
        fnName = "superfrete-labels";
        action = "get_status";
      } else if (shipmentId.startsWith("frenet_")) {
        fnName = "frenet-labels";
        action = "get_tracking";
      } else if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(shipmentId)) {
        // UUID = remessa do Melhor Envio (webhook é o caminho principal; isto é fallback)
        fnName = "melhor-envio-labels";
        action = "get_status";
      } else {
        // Sem shipment_id (rastreio veio do ERP ou foi colado): consulta a transportadora ativa do tenant.
        // Novas transportadoras: basta adicionar uma linha em PROVIDER_ROUTES.
        const PROVIDER_ROUTES: Record<string, [string, string]> = {
          mandae: ["mandae-labels", "get_tracking"],
          mandabem: ["mandabem-labels", "get_tracking"],
          frenet: ["frenet-labels", "get_tracking"],
          superfrete: ["superfrete-labels", "get_status"],
          melhor_envio: ["melhor-envio-labels", "get_status"],
          correios: ["correios-labels", "get_tracking"],
        };
        // Pedido com transportadora gravada no checkout usa ela; senão, a integração ativa da empresa
        const provider = order.shipping_provider || providerByTenant.get(order.tenant_id) || "";
        const route = PROVIDER_ROUTES[provider];
        if (!route) {
          results.push({ order_id: order.id, skipped: true });
          continue;
        }
        [fnName, action] = route;
        if (fnName === "correios-labels") bearer = serviceKey;
      }

      // Chama a função da transportadora; o resultado de cada pedido só vai para o log e para a resposta
      try {
        const resp = await fetch(`${supabaseUrl}/functions/v1/${fnName}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${bearer}`,
          },
          body: JSON.stringify({ action, tenant_id: order.tenant_id, order_id: order.id }),
        });
        const text = await resp.text();
        console.log(`[tracking-posted-sync] Pedido ${order.id} via ${fnName}: HTTP ${resp.status}`);
        results.push({ order_id: order.id, provider: fnName, status: resp.status });
      } catch (e) {
        console.error(`[tracking-posted-sync] Erro no pedido ${order.id}:`, e);
        results.push({ order_id: order.id, provider: fnName, error: e instanceof Error ? e.message : String(e) });
      }
    }

    return new Response(
      JSON.stringify({ success: true, checked: orders.length, results }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("[tracking-posted-sync] Erro crítico:", error);
    return new Response(
      JSON.stringify({ success: false, error: error instanceof Error ? error.message : String(error) }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
