/**
 * mp-webhook — recebe os avisos de pagamento do Mercado Pago (IPN antigo, Webhook V2 e merchant_order).
 * Quem chama: o próprio Mercado Pago, na URL de notificação montada com o tenant_id da loja na query string.
 * O que faz: consulta o pagamento na API do MP com o token da PRÓPRIA loja (integration_mp), e se estiver
 * aprovado marca o(s) pedido(s) como pagos (tabela orders) e, se a loja usa Bling, pede a sincronização (bling-sync-orders).
 * Tabelas: webhook_logs (registro de tudo), integration_mp, orders, integration_bling, audit_logs.
 * Regras: é a ÚNICA forma de confirmar pagamento do MP (nunca pelo navegador); avisos de cancelamento/estorno
 * são ignorados por política; sempre responde 200 para o MP não ficar reenviando.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { getActiveTenantMpToken } from "../_shared/tenant-mp-token.ts";

/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// ===== Seção: Entrada do webhook =====
serve(async (req) => {
  // Pré-checagem CORS do navegador
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Confere a configuração do Supabase antes de tudo
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !serviceKey) {
    console.error("[mp-webhook] Missing Supabase config");
    return new Response(JSON.stringify({ error: "Server config error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const sb = createClient(supabaseUrl, serviceKey);

  try {
    // O tenant_id vem na URL de notificação cadastrada no MP
    const url = new URL(req.url);
    const tenantIdFromQuery = url.searchParams.get("tenant_id");

    const body = await req.json();
    console.log("[mp-webhook] Received webhook:", JSON.stringify({ tenant_id: tenantIdFromQuery, body }));

    // Guarda o aviso bruto no log antes de processar
    await sb.from("webhook_logs").insert({
      webhook_type: "mercadopago_webhook",
      status_code: 200,
      tenant_id: tenantIdFromQuery,
      payload: body,
      response: "Webhook received",
    });

    // Consultar apenas com o token ativo do tenant informado na query string.
    let mpAccessToken: string | null = null;
    if (tenantIdFromQuery) {
      const { data: mpIntegration } = await sb
        .from("integration_mp")
        .select("access_token, is_active")
        .eq("tenant_id", tenantIdFromQuery)
        .maybeSingle();

      mpAccessToken = getActiveTenantMpToken(mpIntegration);
    }

    if (!mpAccessToken) {
      console.error("[mp-webhook] No MP access token found for tenant:", tenantIdFromQuery);
      return new Response(JSON.stringify({ error: "No MP token" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Descobre o tipo de aviso e encaminha para o processamento certo
    const { type, data, topic, resource, action } = body;

    // === IPN-style: topic=payment, resource=paymentId ===
    if (topic === "payment" && resource) {
      const paymentId = String(resource).replace(/\D/g, "");
      if (paymentId) {
        console.log(`[mp-webhook] IPN payment notification: ${paymentId}`);
        await processPayment(sb, paymentId, mpAccessToken, tenantIdFromQuery);
      }
    }

    // === Webhook V2 style: type=payment, data.id=paymentId ===
    if (type === "payment" && data?.id) {
      const paymentId = String(data.id);
      console.log(`[mp-webhook] Webhook V2 payment notification: ${paymentId}, action: ${action}`);
      await processPayment(sb, paymentId, mpAccessToken, tenantIdFromQuery);
    }

    // === Merchant order notification ===
    if (topic === "merchant_order" && resource) {
      console.log("[mp-webhook] Merchant order notification:", resource);
      await processMerchantOrder(sb, String(resource), mpAccessToken, tenantIdFromQuery);
    }

    // Sempre responde 200 (mesmo em erro) para o MP não reenviar em loop
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("[mp-webhook] Error processing webhook:", error);

    await sb.from("webhook_logs").insert({
      webhook_type: "mercadopago_webhook_error",
      status_code: 500,
      error_message: error instanceof Error ? error.message : String(error),
    });

    return new Response(JSON.stringify({ error: "Internal error" }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

// ──────────────────────────────────────────────────────────────────
// Payment processing
// ──────────────────────────────────────────────────────────────────

/**
 * Processa um pagamento do MP: busca os dados na API, ignora cancelamentos, e se aprovado
 * marca como pagos os pedidos citados no external_reference (formato "orders:1,2" e "tenant:uuid")
 * ou, se não houver, os pedidos cujo link de pagamento contém o preference_id.
 */
async function processPayment(sb: any, paymentId: string, mpAccessToken: string, tenantIdHint: string | null) {
  console.log(`[mp-webhook] Processing payment: ${paymentId}`);

  try {
    const payment = await fetchPaymentFromMP(paymentId, mpAccessToken);
    if (!payment) {
      await sb.from("webhook_logs").insert({
        webhook_type: "mercadopago_payment_fetch_error",
        status_code: 0,
        tenant_id: tenantIdHint,
        error_message: `Failed to fetch payment ${paymentId}`,
        payload: { payment_id: paymentId },
      });
      return;
    }

    console.log(`[mp-webhook] Payment ${paymentId}: status=${payment.status}, external_reference=${payment.external_reference}, preference_id=${payment.preference_id}`);

    // ── Cancelled / Refunded ──
    const isCancelled = ["refunded", "cancelled", "charged_back", "rejected"].includes(payment.status);

    if (isCancelled) {
      // Política: notificações de cancelamento/estorno do gateway são ignoradas silenciosamente.
      console.log(`[mp-webhook] Payment ${paymentId} status=${payment.status} — cancellation event ignored by policy`);
      return;
    }

    // ── Approved ──
    if (payment.status !== "approved") {
      console.log(`[mp-webhook] Payment ${paymentId} not approved (status: ${payment.status}), skipping`);
      await sb.from("webhook_logs").insert({
        webhook_type: "mercadopago_payment_not_approved",
        status_code: 200,
        tenant_id: tenantIdHint,
        payload: { payment_id: paymentId, status: payment.status, external_reference: payment.external_reference },
      });
      return;
    }

    // Lê os números dos pedidos e a loja a partir do external_reference
    const externalRef = payment.external_reference || "";
    const orderIds = parseOrderIds(externalRef);
    const tenantId = parseTenantId(externalRef) || tenantIdHint;

    console.log(`[mp-webhook] Payment ${paymentId} APPROVED. external_ref="${externalRef}", parsed orderIds=[${orderIds}], tenantId=${tenantId}`);

    // Detect payment method (pix | credit_card | debit_card | ticket=boleto | account_money | bank_transfer)
    const mpType = String(payment.payment_type_id || "").toLowerCase();
    const mpMethod = String(payment.payment_method_id || "").toLowerCase();
    let detectedMethod: string = mpType || mpMethod || "";
    if (mpType === "ticket" || mpMethod === "bolbradesco") detectedMethod = "boleto";
    if (mpType === "credit_card") detectedMethod = "credit_card";
    if (mpType === "debit_card") detectedMethod = "debit_card";
    if (mpType === "bank_transfer" && mpMethod === "pix") detectedMethod = "pix";
    if (mpMethod === "pix") detectedMethod = "pix";
    const detectedInstallments = Number(payment.installments) || 1;

    // Caminho principal: pedidos listados no external_reference
    if (orderIds.length > 0) {
      for (const orderId of orderIds) {
        await markOrderAsPaid(sb, orderId, tenantId, paymentId, detectedMethod, detectedInstallments);
      }
      return;
    }

    // Fallback: preference_id
    const preferenceId = payment.preference_id;
    if (preferenceId) {
      console.log(`[mp-webhook] No orderIds from external_ref, trying preference_id: ${preferenceId}`);
      const { data: orders } = await sb
        .from("orders")
        .select("id, is_paid, tenant_id")
        .ilike("payment_link", `%${preferenceId}%`);

      if (orders && orders.length > 0) {
        for (const order of orders) {
          await markOrderAsPaid(sb, order.id, order.tenant_id || tenantId, paymentId, detectedMethod, detectedInstallments);
        }
      } else {
        console.log(`[mp-webhook] No orders found for preference_id: ${preferenceId}`);
        await sb.from("webhook_logs").insert({
          webhook_type: "mercadopago_payment_no_order",
          status_code: 200,
          tenant_id: tenantId,
          payload: { payment_id: paymentId, preference_id: preferenceId, external_reference: externalRef },
        });
      }
    } else {
      console.log(`[mp-webhook] Payment ${paymentId} approved but no way to find matching order`);
    }
  // Qualquer erro vira registro no webhook_logs (não derruba o webhook)
  } catch (error) {
    console.error(`[mp-webhook] Error processing payment ${paymentId}:`, error);
    await sb.from("webhook_logs").insert({
      webhook_type: "mercadopago_payment_process_error",
      status_code: 500,
      tenant_id: tenantIdHint,
      error_message: error instanceof Error ? error.message : String(error),
      payload: { payment_id: paymentId },
    });
  }
}

// ──────────────────────────────────────────────────────────────────
// Handle cancelled / refunded payment
//
// KEY FIX: Before cancelling an order, check if there is ANOTHER
// approved payment for the same external_reference. If yes, the
// cancelled payment is just an expired secondary attempt (e.g. PIX
// QR code that was regenerated) and should be ignored.
// ──────────────────────────────────────────────────────────────────

/**
 * Trata pagamento cancelado/estornado: pula pedido nunca pago e pedido com outro pagamento aprovado;
 * nos demais chama a função de "cancelamento" (que hoje só registra alerta).
 * ATENÇÃO: esta função não é chamada em lugar nenhum do arquivo (código morto, a política atual ignora cancelamentos).
 */
async function handleCancelledPayment(
  sb: any,
  payment: any,
  paymentId: string,
  mpAccessToken: string,
  tenantIdHint: string | null,
) {
  const externalRef = payment.external_reference || "";
  const orderIds = parseOrderIds(externalRef);
  const tenantId = parseTenantId(externalRef) || tenantIdHint;

  // Monta a lista de pedidos a conferir (pelo external_reference ou, se vazio, pelo preference_id)
  let ordersToCheck: any[] = [];

  if (orderIds.length > 0) {
    const { data } = await sb.from("orders").select("id, is_paid, is_cancelled, tenant_id").in("id", orderIds);
    if (data) ordersToCheck = data;
  }

  // Fallback by preference_id
  if (ordersToCheck.length === 0 && payment.preference_id) {
    const { data } = await sb.from("orders").select("id, is_paid, is_cancelled, tenant_id")
      .ilike("payment_link", `%${payment.preference_id}%`);
    if (data && data.length > 0) ordersToCheck = data;
  }

  for (const order of ordersToCheck) {
    if (order.is_cancelled) continue;

    // Skip orders that were never paid (e.g. expired PIX QR code)
    if (!order.is_paid) {
      console.log(`[mp-webhook] Order ${order.id} was never paid (is_paid=false), skipping cancellation for ${payment.status}. Likely an expired PIX.`);
      await sb.from("webhook_logs").insert({
        webhook_type: "mercadopago_skip_cancel_unpaid",
        status_code: 200,
        tenant_id: order.tenant_id || tenantId,
        payload: { order_id: order.id, payment_id: paymentId, payment_status: payment.status },
        response: `Skipped: order ${order.id} was never paid`,
      });
      continue;
    }

    // ★ CRITICAL CHECK: Search MP for another approved payment with the same external_reference.
    // If one exists, this cancellation is just a secondary attempt expiring — DO NOT cancel the order.
    const hasOtherApproved = await hasAnotherApprovedPayment(externalRef, paymentId, mpAccessToken);

    if (hasOtherApproved) {
      console.log(`[mp-webhook] ⚠️ Order ${order.id}: ignoring ${payment.status} for payment ${paymentId} because another approved payment exists for the same external_reference.`);
      await sb.from("webhook_logs").insert({
        webhook_type: "mercadopago_skip_cancel_other_approved",
        status_code: 200,
        tenant_id: order.tenant_id || tenantId,
        payload: { order_id: order.id, payment_id: paymentId, payment_status: payment.status, external_reference: externalRef },
        response: `Skipped cancellation: another approved payment exists`,
      });
      continue;
    }

    // No other approved payment → proceed with cancellation
    await markOrderAsCancelled(sb, order.id, order.tenant_id || tenantId, paymentId, payment.status);
  }
}

// ──────────────────────────────────────────────────────────────────
// Check if another APPROVED payment exists for the same external_reference
// ──────────────────────────────────────────────────────────────────

/**
 * Pergunta ao MP se existe OUTRO pagamento aprovado com o mesmo external_reference.
 * Em erro da API devolve true (conservador: na dúvida, não cancela).
 */
async function hasAnotherApprovedPayment(
  externalReference: string,
  excludePaymentId: string,
  mpAccessToken: string,
): Promise<boolean> {
  if (!externalReference) return false;

  try {
    const searchUrl = `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(externalReference)}&status=approved&limit=5`;
    const res = await fetch(searchUrl, {
      headers: { Authorization: `Bearer ${mpAccessToken}` },
    });

    if (!res.ok) {
      console.error(`[mp-webhook] Failed to search payments by external_reference: ${res.status}`);
      // On API error, be conservative and DON'T cancel
      return true;
    }

    const data = await res.json();
    const results = data.results || [];

    // Check if any approved payment is different from the one being cancelled
    const otherApproved = results.some((p: any) => String(p.id) !== excludePaymentId && p.status === "approved");

    console.log(`[mp-webhook] Search for approved payments with ref="${externalReference}": found ${results.length} results, otherApproved=${otherApproved}`);
    return otherApproved;
  } catch (error) {
    console.error(`[mp-webhook] Error searching payments:`, error);
    // On error, be conservative and DON'T cancel
    return true;
  }
}

// ──────────────────────────────────────────────────────────────────
// Fetch payment details from MP
// ──────────────────────────────────────────────────────────────────

/** Busca os detalhes de um pagamento na API do MP. Devolve o JSON ou null se a API falhar. */
async function fetchPaymentFromMP(paymentId: string, mpAccessToken: string): Promise<any | null> {
  const paymentRes = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
    headers: { Authorization: `Bearer ${mpAccessToken}` },
  });

  if (!paymentRes.ok) {
    const errText = await paymentRes.text();
    console.error(`[mp-webhook] Failed to fetch payment ${paymentId}: ${paymentRes.status} - ${errText.substring(0, 200)}`);
    return null;
  }

  return await paymentRes.json();
}

// ──────────────────────────────────────────────────────────────────
// Merchant order processing
// ──────────────────────────────────────────────────────────────────

/**
 * Processa aviso de merchant_order: baixa a ordem na URL recebida e processa
 * cada pagamento aprovado dela como um pagamento normal.
 */
async function processMerchantOrder(sb: any, resourceUrl: string, mpAccessToken: string, tenantIdHint: string | null) {
  try {
    const orderRes = await fetch(resourceUrl, {
      headers: { Authorization: `Bearer ${mpAccessToken}` },
    });

    if (!orderRes.ok) {
      const errText = await orderRes.text();
      console.error(`[mp-webhook] Failed to fetch merchant order: ${orderRes.status} - ${errText.substring(0, 200)}`);
      return;
    }

    const merchantOrder = await orderRes.json();
    console.log(`[mp-webhook] Merchant order: status=${merchantOrder.order_status}, payments=${merchantOrder.payments?.length || 0}`);

    if (merchantOrder.payments && merchantOrder.payments.length > 0) {
      for (const payment of merchantOrder.payments) {
        console.log(`[mp-webhook] Merchant order payment: id=${payment.id}, status=${payment.status}, amount=${payment.transaction_amount}`);
        if (payment.status === "approved") {
          await processPayment(sb, String(payment.id), mpAccessToken, tenantIdHint);
        }
      }
    } else {
      console.log(`[mp-webhook] Merchant order has no payments yet (status: ${merchantOrder.order_status})`);
    }
  } catch (error) {
    console.error("[mp-webhook] Error processing merchant order:", error);
  }
}

// ──────────────────────────────────────────────────────────────────
// Mark order as paid
// ──────────────────────────────────────────────────────────────────

/**
 * Marca um pedido como pago (is_paid, forma de pagamento e parcelas), registra no webhook_logs
 * e dispara a sincronização com o Bling. Não faz nada se o pedido não existe ou já está pago.
 */
async function markOrderAsPaid(
  sb: any,
  orderId: number,
  tenantId: string | null,
  paymentId: string,
  paymentMethod?: string | null,
  installments?: number | null,
) {
  console.log(`[mp-webhook] Marking order ${orderId} as paid (payment: ${paymentId}, method: ${paymentMethod}, x${installments})`);

  // Busca o pedido para checar se existe e se já foi pago (evita processar duas vezes)
  const { data: existingOrder } = await sb
    .from("orders")
    .select("id, is_paid, tenant_id, customer_phone, total_amount, payment_method")
    .eq("id", orderId)
    .single();

  if (!existingOrder) {
    console.log(`[mp-webhook] Order ${orderId} not found`);
    return;
  }

  if (existingOrder.is_paid) {
    console.log(`[mp-webhook] Order ${orderId} already marked as paid, skipping`);
    return;
  }

  const orderTenantId = existingOrder.tenant_id || tenantId;

  // Monta o que será gravado no pedido
  const updatePayload: Record<string, unknown> = { is_paid: true };
  if (paymentMethod) updatePayload.payment_method = paymentMethod;
  if (installments && installments > 0) updatePayload.payment_installments = installments;

  const { error: updateError } = await sb
    .from("orders")
    .update(updatePayload)
    .eq("id", orderId);

  if (updateError) {
    console.error(`[mp-webhook] Error updating order ${orderId}:`, updateError);
    await sb.from("webhook_logs").insert({
      webhook_type: "mercadopago_update_error",
      status_code: 500,
      tenant_id: orderTenantId,
      error_message: updateError.message,
      payload: { order_id: orderId, payment_id: paymentId },
    });
    return;
  }

  console.log(`[mp-webhook] ✅ Order ${orderId} marked as paid successfully`);

  await sb.from("webhook_logs").insert({
    webhook_type: "mercadopago_payment_success",
    status_code: 200,
    tenant_id: orderTenantId,
    payload: { order_id: orderId, payment_id: paymentId },
    response: `Order ${orderId} marked as paid`,
  });

  await syncOrderWithBling(sb, orderId, orderTenantId);
}

// ──────────────────────────────────────────────────────────────────
// Bling ERP sync
// ──────────────────────────────────────────────────────────────────

/**
 * Se a loja tem Bling ativo com sincronização de pedidos, chama a função bling-sync-orders
 * para enviar o pedido pago ao ERP. Erros só vão para o console.
 */
async function syncOrderWithBling(sb: any, orderId: number, tenantId: string | null) {
  if (!tenantId) return;

  try {
    const { data: blingIntegration } = await sb
      .from("integration_bling")
      .select("is_active, sync_orders, access_token")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (!blingIntegration?.is_active || !blingIntegration?.sync_orders || !blingIntegration?.access_token) {
      return;
    }

    console.log(`[mp-webhook] Syncing order ${orderId} with Bling ERP...`);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    const response = await fetch(`${supabaseUrl}/functions/v1/bling-sync-orders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        action: "send_order",
        order_id: orderId,
        tenant_id: tenantId,
      }),
    });

    const result = await response.json();

    if (response.ok && result.success) {
      console.log(`[mp-webhook] ✅ Order ${orderId} synced with Bling`);
    } else {
      console.error(`[mp-webhook] Bling sync failed for order ${orderId}:`, result);
    }
  } catch (error) {
    console.error(`[mp-webhook] Error syncing order ${orderId} with Bling:`, error);
  }
}

// ──────────────────────────────────────────────────────────────────
// Mark order as cancelled
// ──────────────────────────────────────────────────────────────────

/**
 * "Cancela" um pedido — na prática NÃO altera o pedido: só grava um alerta em audit_logs e webhook_logs
 * para o admin decidir manualmente. Recebe pedido, loja, id do pagamento e o motivo (status do MP).
 */
async function markOrderAsCancelled(sb: any, orderId: number, tenantId: string | null, paymentId: string, reason: string) {
  // NOVA REGRA: webhooks de estorno/cancelamento NÃO alteram o pedido.
  // Apenas registram um alerta para o admin decidir manualmente.
  // Motivo: pedidos pagos manualmente (PIX direto na empresa) estavam sendo
  // revertidos quando o MP enviava cancelamento da preferência original.
  console.log(`[mp-webhook] ⚠️ ALERTA de cancelamento recebido para pedido ${orderId} (reason: ${reason}) — NÃO será cancelado automaticamente`);

  const { data: existingOrder } = await sb
    .from("orders")
    .select("id, is_paid, is_cancelled, tenant_id")
    .eq("id", orderId)
    .single();

  if (!existingOrder) {
    console.log(`[mp-webhook] Order ${orderId} not found`);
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
      payment_id: paymentId,
      current_is_paid: existingOrder.is_paid,
      current_is_cancelled: existingOrder.is_cancelled,
      note: "Webhook de cancelamento recebido — nenhuma ação automática tomada. Cancelar manualmente se necessário.",
    },
  });

  await sb.from("webhook_logs").insert({
    webhook_type: "mercadopago_payment_cancelled_alert",
    status_code: 200,
    tenant_id: orderTenantId,
    payload: { order_id: orderId, payment_id: paymentId, reason },
    response: `Alert logged for order ${orderId} — no auto-cancel`,
  });
}


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

/** Extrai os números de pedido do texto "orders:1,2,3" do external_reference. */
function parseOrderIds(externalRef: string): number[] {
  const match = externalRef.match(/orders:([0-9,]+)/);
  if (!match) return [];
  return match[1].split(",").map((id) => parseInt(id, 10)).filter((id) => !isNaN(id));
}

/** Extrai o id da loja do texto "tenant:uuid" do external_reference (ou null). */
function parseTenantId(externalRef: string): string | null {
  const match = externalRef.match(/tenant:([a-f0-9-]+)/i);
  return match ? match[1] : null;
}
