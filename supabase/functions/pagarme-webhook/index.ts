/**
 * pagarme-webhook — recebe da Pagar.me os avisos de pagamento dos PEDIDOS das lojas (cobrança feita com a conta Pagar.me da própria loja).
 * Quem chama: a Pagar.me, na URL de notificação com o tenant_id da loja na query string.
 * O que faz: registra o aviso; se for pagamento confirmado, acha os pedidos pelo external_reference ("tenant:uuid;orders:1,2")
 * ou, se não houver, pelo id do pedido/checkout da Pagar.me dentro do link de pagamento, e marca como pagos.
 * Avisos de cancelamento/estorno são ignorados por política. Depois de pago, o gatilho do banco (process_paid_order)
 * manda o WhatsApp e, se a loja usa Bling, esta função chama bling-sync-orders.
 * Tabelas: webhook_logs, orders, integration_bling, audit_logs.
 * ATENÇÃO: o aviso não é conferido (nem assinatura nem consulta na API da Pagar.me) antes de marcar pedidos como pagos.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-hub-signature",
};

// ===== Seção: Entrada do webhook =====
serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !serviceKey) {
    return new Response(JSON.stringify({ error: "Server config missing" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const sb = createClient(supabaseUrl, serviceKey);

  try {
    // Loja vem na query string da URL de notificação
    const url = new URL(req.url);
    const tenantId = url.searchParams.get("tenant_id");
    const body = await req.json();

    console.log("[pagarme-webhook] Received webhook:", JSON.stringify(body, null, 2));
    console.log("[pagarme-webhook] Tenant ID from query:", tenantId);

    // Log webhook recebido
    await sb.from("webhook_logs").insert({
      webhook_type: "pagarme_webhook",
      status_code: 200,
      payload: body,
      tenant_id: tenantId,
    });

    // Pagar.me envia webhooks em diferentes formatos dependendo do evento
    // Formato padrão: { id, type, data: { ... } }
    // Formato alternativo: { event, ... } ou diretamente os dados do charge/order
    // Descobre o tipo do evento (os formatos da Pagar.me variam)
    const eventType = body.type || body.event || 
      (body.current_status === 'paid' ? 'charge.paid' : null) ||
      (body.status === 'paid' ? 'charge.paid' : null);
    const eventData = body.data || body;

    console.log("[pagarme-webhook] Detected event type:", eventType);
    console.log("[pagarme-webhook] Event data keys:", Object.keys(eventData));

    if (!eventType) {
      console.log("[pagarme-webhook] Could not determine event type, checking for paid status directly");
      
      // Tentar identificar pagamento pelo status diretamente
      const isPaid = body.status === 'paid' || 
                     body.current_status === 'paid' ||
                     eventData?.status === 'paid' ||
                     eventData?.current_status === 'paid';
      
      if (!isPaid) {
        console.log("[pagarme-webhook] Not a payment confirmation event");
        return new Response(JSON.stringify({ status: "ok", message: "Event logged but not a payment" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // Processar eventos de pagamento - aceitar múltiplos formatos
    const isPaymentEvent = eventType === "charge.paid" || 
                           eventType === "order.paid" ||
                           eventType === "transaction.paid" ||
                           eventType === "payment.paid" ||
                           body.status === 'paid' ||
                           body.current_status === 'paid';

    // ===== Seção: Pagamento confirmado =====
    if (isPaymentEvent) {
      console.log("[pagarme-webhook] Processing payment event:", eventType);

      // Extrair external_reference de múltiplos locais possíveis
      const metadata = eventData.metadata || 
                       eventData.charge?.metadata || 
                       body.metadata ||
                       body.charge?.metadata ||
                       body.order?.metadata ||
                       {};
      
      // external_reference pode vir em diferentes campos
      const externalReference = metadata.external_reference || 
                                 metadata.externalReference ||
                                 eventData.external_reference ||
                                 eventData.code ||
                                 body.external_reference ||
                                 body.code ||
                                 "";

      console.log("[pagarme-webhook] External reference found:", externalReference);
      console.log("[pagarme-webhook] Metadata:", JSON.stringify(metadata));

      // Parse external_reference: "tenant:UUID;orders:1,2,3"
      const orderIds = parseOrderIds(externalReference);
      const parsedTenantId = parseTenantId(externalReference) || tenantId;

      console.log("[pagarme-webhook] Parsed tenant_id:", parsedTenantId);
      console.log("[pagarme-webhook] Parsed order_ids:", orderIds);

      // Sem números de pedido no external_reference: procura pelo id da Pagar.me dentro do link de pagamento
      if (orderIds.length === 0) {
        console.log("[pagarme-webhook] No order IDs from external_reference, trying fallback by checkout code");
        
        // Fallback: try to find orders by the Pagar.me order/checkout code in payment_link
        const pagarmeOrderId = body.id || eventData.id || eventData.code || "";
        const pagarmeCheckoutId = eventData.checkouts?.[0]?.id || "";
        
        let foundOrders: any[] = [];
        
        if (pagarmeOrderId) {
          const { data } = await sb
            .from("orders")
            .select("id, is_paid, tenant_id")
            .ilike("payment_link", `%${pagarmeOrderId}%`)
            .eq("is_paid", false);
          if (data && data.length > 0) foundOrders = data;
        }
        
        if (foundOrders.length === 0 && pagarmeCheckoutId) {
          const { data } = await sb
            .from("orders")
            .select("id, is_paid, tenant_id")
            .ilike("payment_link", `%${pagarmeCheckoutId}%`)
            .eq("is_paid", false);
          if (data && data.length > 0) foundOrders = data;
        }
        
        if (foundOrders.length > 0) {
          console.log(`[pagarme-webhook] Found ${foundOrders.length} order(s) by payment_link fallback`);
          // ATENÇÃO: a linha abaixo usa paymentMethod e pmInstallments, que só são declarados mais abaixo no mesmo bloco;
          // se este caminho rodar, dá erro de "variável usada antes de ser criada" e cai no tratamento de erro (500).
          for (const order of foundOrders) {
            await markOrderAsPaid(sb, order.id, order.tenant_id || parsedTenantId, body.id || "unknown", paymentMethod, pmInstallments);
          }
          return new Response(
            JSON.stringify({ status: "ok", orders_updated: foundOrders.map((o: any) => o.id), source: "payment_link_fallback" }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        
        // Log failure for debug
        await sb.from("webhook_logs").insert({
          webhook_type: "pagarme_no_orders_found",
          status_code: 200,
          payload: { 
            external_reference: externalReference, 
            metadata,
            pagarme_order_id: pagarmeOrderId,
            pagarme_checkout_id: pagarmeCheckoutId,
          },
          tenant_id: parsedTenantId,
        });
        
        return new Response(JSON.stringify({ status: "ok", message: "No orders to update" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      console.log("[pagarme-webhook] Updating orders:", orderIds);

      // Extract payment method info from Pagar.me webhook
      const charge = eventData.charges?.[0] || eventData.charge || eventData || {};
      const lastTransaction = charge.last_transaction || charge.lastTransaction || {};
      const pmType = lastTransaction.transaction_type || lastTransaction.transactionType || 
                     charge.payment_method || eventData.payment_method || "";
      // Map Pagar.me types: credit_card, debit_card, boleto, pix, voucher
      let paymentMethod = pmType;
      if (pmType === "voucher") paymentMethod = "other";
      const pmInstallments = lastTransaction.installments || charge.installments || 1;
      console.log(`[pagarme-webhook] Payment method: ${paymentMethod}, installments: ${pmInstallments}`);

      // Marcar pedidos como pagos
      for (const orderId of orderIds) {
        await markOrderAsPaid(sb, orderId, parsedTenantId, body.id, paymentMethod, pmInstallments);
      }

      return new Response(
        JSON.stringify({ status: "ok", orders_updated: orderIds }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ===== Seção: Cancelamento/estorno (ignorado) =====
    // Processar eventos de cancelamento/estorno
    // NOTA: order.closed NÃO é cancelamento — significa que o checkout foi finalizado/concluído
    // charge.payment_failed e charge.underpaid também NÃO devem cancelar — são apenas tentativas falhas
    const isCancelEvent = eventType === "charge.refunded" ||
                          eventType === "charge.chargedback" ||
                          eventType === "order.canceled" ||
                          body.status === 'canceled' ||
                          body.status === 'refunded' ||
                          body.status === 'chargedback' ||
                          body.current_status === 'refunded' ||
                          body.current_status === 'canceled' ||
                          body.current_status === 'chargedback';

    if (isCancelEvent) {
      // Política: notificações de cancelamento/estorno do gateway são ignoradas silenciosamente.
      console.log("[pagarme-webhook] Cancellation/refund event ignored by policy:", eventType);
      return new Response(
        JSON.stringify({ status: "ok", ignored: "cancellation event ignored by policy" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Outros eventos
    console.log("[pagarme-webhook] Event not processed:", eventType);
    return new Response(
      JSON.stringify({ status: "ok", message: "Event logged but not processed" }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e) {
    console.error("[pagarme-webhook] Error:", e);

    await sb.from("webhook_logs").insert({
      webhook_type: "pagarme_webhook_error",
      status_code: 500,
      error_message: e instanceof Error ? e.message : String(e),
    });

    return new Response(JSON.stringify({ error: "Internal error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

/** Extrai os números de pedido do trecho "orders:1,2,3" do external_reference. */
function parseOrderIds(externalRef: string): number[] {
  // Format: "tenant:UUID;orders:1,2,3"
  const match = externalRef.match(/orders:([0-9,]+)/);
  if (!match) return [];
  return match[1].split(",").map(Number).filter((n) => !isNaN(n) && n > 0);
}

/** Extrai o id da loja do trecho "tenant:uuid" do external_reference (ou null). */
function parseTenantId(externalRef: string): string | null {
  // Format: "tenant:UUID;orders:1,2,3"
  const match = externalRef.match(/tenant:([a-f0-9-]+)/i);
  return match ? match[1] : null;
}

/**
 * Marca um pedido como pago (forma de pagamento e parcelas), registra no webhook_logs e sincroniza com o Bling.
 * Não faz nada se o pedido não existe ou já está pago. Erros ficam só no console.
 */
async function markOrderAsPaid(
  sb: ReturnType<typeof createClient>,
  orderId: number,
  tenantId: string | null,
  webhookEventId: string,
  paymentMethod?: string | null,
  installments?: number
) {
  try {
    console.log(`[pagarme-webhook] Marking order ${orderId} as paid`);

    // Verificar se o pedido existe e buscar informações
    const { data: existingOrder } = await sb
      .from("orders")
      .select("id, is_paid, tenant_id, customer_phone, total_amount")
      .eq("id", orderId)
      .single();

    if (!existingOrder) {
      console.log(`[pagarme-webhook] Order ${orderId} not found`);
      return;
    }

    if (existingOrder.is_paid) {
      console.log(`[pagarme-webhook] Order ${orderId} already marked as paid`);
      return;
    }

    // Usar tenant do pedido se não vier no webhook
    const orderTenantId = existingOrder.tenant_id || tenantId;

    // Marcar como pago - o TRIGGER do banco de dados vai disparar zapi-send-paid-order automaticamente
    const updateData: any = { is_paid: true };
    if (paymentMethod) updateData.payment_method = paymentMethod;
    if (installments && installments > 0) updateData.payment_installments = installments;

    const { error } = await sb
      .from("orders")
      .update(updateData)
      .eq("id", orderId);

    if (error) {
      console.error(`[pagarme-webhook] Error updating order ${orderId}:`, error);
      return;
    }

    console.log(`[pagarme-webhook] Order ${orderId} marked as paid successfully`);

    // Log sucesso
    await sb.from("webhook_logs").insert({
      webhook_type: "pagarme_payment_success",
      status_code: 200,
      payload: { order_id: orderId, payment_id: webhookEventId },
      tenant_id: orderTenantId,
      response: `Order ${orderId} marked as paid`,
    });

    // Nota: A notificação WhatsApp é enviada pelo trigger do banco de dados (process_paid_order)

    // Sync com Bling se configurado
    await syncOrderWithBling(sb, orderId, orderTenantId);
  } catch (e) {
    console.error(`[pagarme-webhook] Exception updating order ${orderId}:`, e);
  }
}

/**
 * "Cancela" um pedido — na prática só grava alerta em audit_logs e webhook_logs, sem mudar o pedido.
 * ATENÇÃO: esta função não é chamada em lugar nenhum do arquivo (código morto; a política atual ignora cancelamentos).
 */
async function markOrderAsCancelled(
  sb: ReturnType<typeof createClient>,
  orderId: number,
  tenantId: string | null,
  webhookEventId: string,
  reason: string
) {
  try {
    // NOVA REGRA: webhooks de estorno/cancelamento NÃO alteram o pedido.
    // Apenas registram um alerta para o admin decidir manualmente.
    console.log(`[pagarme-webhook] ⚠️ ALERTA de cancelamento para pedido ${orderId} (reason: ${reason}) — NÃO será cancelado automaticamente`);

    const { data: existingOrder } = await sb
      .from("orders")
      .select("id, is_paid, is_cancelled, tenant_id")
      .eq("id", orderId)
      .single();

    if (!existingOrder) {
      console.log(`[pagarme-webhook] Order ${orderId} not found`);
      return;
    }

    const orderTenantId = existingOrder.tenant_id || tenantId;

    await sb.from("audit_logs").insert({
      entity: "order",
      entity_id: String(orderId),
      action: "payment_refund_alert",
      tenant_id: orderTenantId,
      meta: {
        reason,
        webhook_event_id: webhookEventId,
        current_is_paid: existingOrder.is_paid,
        current_is_cancelled: existingOrder.is_cancelled,
        note: "Webhook de cancelamento recebido — nenhuma ação automática tomada. Cancelar manualmente se necessário.",
      },
    });

    await sb.from("webhook_logs").insert({
      webhook_type: "pagarme_payment_cancelled_alert",
      status_code: 200,
      payload: { order_id: orderId, reason, webhook_event_id: webhookEventId },
      tenant_id: orderTenantId,
      response: `Alert logged for order ${orderId} — no auto-cancel`,
    });

  } catch (e) {
    console.error(`[pagarme-webhook] Exception cancelling order ${orderId}:`, e);
  }
}

/** Se a loja tem Bling ativo com sincronização de pedidos, chama bling-sync-orders para enviar o pedido pago. */
async function syncOrderWithBling(
  sb: ReturnType<typeof createClient>,
  orderId: number,
  tenantId: string | null
) {
  if (!tenantId) {
    console.log(`[pagarme-webhook] Cannot sync with Bling: no tenant_id`);
    return;
  }

  try {
    const { data: blingIntegration } = await sb
      .from("integration_bling")
      .select("is_active, sync_orders, access_token")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (!blingIntegration?.is_active || !blingIntegration?.sync_orders || !blingIntegration?.access_token) {
      console.log(`[pagarme-webhook] Bling ERP not configured or sync_orders disabled for tenant ${tenantId}`);
      return;
    }

    console.log(`[pagarme-webhook] Syncing order ${orderId} with Bling ERP...`);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    const response = await fetch(`${supabaseUrl}/functions/v1/bling-sync-orders`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        action: "send_order",
        order_id: orderId,
        tenant_id: tenantId,
      }),
    });

    const result = await response.json();

    if (response.ok && result.success) {
      console.log(`[pagarme-webhook] Order ${orderId} synced with Bling ERP successfully`);
    } else {
      console.error(`[pagarme-webhook] Bling sync failed for order ${orderId}:`, result);
    }
  } catch (e) {
    console.error(`[pagarme-webhook] Error syncing order ${orderId} with Bling:`, e);
  }
}
