/**
 * pagarme-subscription-webhook — recebe os avisos da Pagar.me sobre as ASSINATURAS do plano do Cartzy (conta do Cartzy).
 * Quem chama: a Pagar.me (eventos subscription.*, charge.* e invoice.*).
 * Segurança: se não houver assinatura HMAC válida, cada evento é conferido direto na API da Pagar.me antes de usar.
 * O que faz: charge.paid estende a validade da empresa (31 dias no mensal), libera os módulos do plano, registra comissão
 * de afiliado e avisa os admins do Cartzy; falha marca a assinatura como atrasada; cancelamento marca como cancelada.
 * Pagamentos de links compartilhados (sem empresa) vão para a função do banco platform_pagarme_payment.
 * Tabelas: subscription_recurrences, tenants, webhook_logs. Banco: platform_affiliate_cancel_commission,
 * platform_affiliate_record_commission, platform_pagarme_payment. Também chama a função self-signup (boas-vindas).
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { createHmac } from "node:crypto";
import { notifyCartzyAdmins } from "../_shared/admin-push-notify.ts";
import { getModulePlan, planKeyForSubscription } from "../_shared/plan-modules.ts";

// Regra de 16/11/2026: cada mensalidade paga credita 31 dias (mesma regra do pagamento por link compartilhado).
const DIAS_CREDITO_MENSAL = 31;

/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Monta resposta JSON com CORS. */
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Data e hora atual em texto ISO. */
const now0 = () => new Date().toISOString();

/** Lê empresa e plano do código antigo da assinatura (formato legado com o uuid da empresa e basic/pro/enterprise). */
function parseCodeForTenant(code?: string | null): { tenant_id?: string; plan_id?: string } {
  if (!code) return {};
  // orderzap-sub-<TENANT_UUID>-<PLAN> (formato legado)
  const m = code.match(/^orderzap-sub-([0-9a-f-]{36})-(basic|pro|enterprise)$/i);
  if (!m) return {};
  return { tenant_id: m[1], plan_id: m[2] };
}

// ===== Seção: Entrada e conferência do aviso =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const raw = await req.text();
  const secret = Deno.env.get("PAGARME_WEBHOOK_SECRET_ORDERZAP");
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // O Pagar.me v5 NÃO envia X-Hub-Signature (só Basic auth do endpoint), então a assinatura HMAC
  // nunca chegava e todos os avisos eram rejeitados. Agora: HMAC válido (se vier) confia no
  // corpo; senão, cada evento é CONFIRMADO direto na API do Pagar.me com a nossa chave.
  const sig = req.headers.get("x-hub-signature") || "";
  const provided = sig.replace(/^sha\d+=/, "").trim();
  const hmacOk = !!(secret && provided && provided === createHmac("sha256", secret).update(raw).digest("hex"));

  let event: any;
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: "invalid json" }, 400);
  }

  // Sem HMAC: confirma o evento na API da Pagar.me e usa os dados verdadeiros de lá
  if (!hmacOk) {
    const apiKey = Deno.env.get("PAGARME_ORDERZAP_API_KEY");
    const t: string = event?.type || "";
    const d = event?.data || {};
    /** Registra no log e recusa o aviso (401) quando não dá para confirmar na Pagar.me. */
    const reject = async (why: string) => {
      console.warn("[pagarme-sub-webhook] não confirmado no Pagar.me:", why);
      await supabase.from("webhook_logs").insert({
        webhook_type: "pagarme_subscription:unverified",
        status_code: 401,
        payload: { type: t, id: d?.id, why },
      } as any);
      return json({ error: "not verified" }, 401);
    };
    if (!apiKey) return await reject("sem api key");
    /** GET na API da Pagar.me com a chave do Cartzy; devolve o JSON ou null. */
    const get = async (path: string) => {
      const r = await fetch(`https://api.pagar.me/core/v5${path}`, {
        headers: { Authorization: "Basic " + btoa(`${apiKey}:`) },
      });
      return r.ok ? await r.json().catch(() => null) : null;
    };
    /** Acha o id da assinatura dentro de uma cobrança/fatura (os campos variam). */
    const subIdOf = (o: any) =>
      o?.subscription_id || o?.subscriptionId || o?.subscription?.id || o?.invoice?.subscription_id ||
      o?.invoice?.subscriptionId || o?.invoice?.subscription?.id || null;
    if (t === "subscription.charged") {
      return json({ ok: true, ignored: t }); // a renovação é tratada pelo charge.paid, que é verificável
    } else if (t.startsWith("subscription.")) {
      const real = d?.id ? await get(`/subscriptions/${d.id}`) : null;
      if (!real || real.id !== d.id) return await reject("assinatura não existe");
      event.data = real; // usa o dado autêntico, não o do corpo
    } else if (t.startsWith("charge.") || t.startsWith("invoice.")) {
      const path = t.startsWith("charge.") ? `/charges/${d?.id}` : `/invoices/${d?.id}`;
      const real = d?.id ? await get(path) : null;
      if (!real || real.id !== d.id) return await reject("cobrança não existe");
      const claimedSub = subIdOf(d);
      const realSub = subIdOf(real) || claimedSub;
      if (!realSub || (claimedSub && subIdOf(real) && claimedSub !== subIdOf(real))) return await reject("assinatura divergente");
      if (!JSON.stringify(real).includes(realSub)) return await reject("sem vínculo com a assinatura");
      const okStatus = t.endsWith(".paid") ? real.status === "paid" : t.endsWith("failed") ? real.status === "failed"
        : ["charge.refunded", "charge.chargedback", "charge.canceled", "charge.partial_canceled"].includes(t)
          ? ["refunded", "chargedback", "canceled", "partial_canceled"].includes(real.status) : true;
      if (!okStatus) return await reject(`status real=${real.status}`);
      event.data = { ...d, ...real, subscription_id: realSub };
    } else {
      return json({ ok: true, ignored: t });
    }
  }

  // ===== Seção: Tratamento do evento =====
  const type: string = event?.type || "";
  const data = event?.data || {};
  console.log("[pagarme-sub-webhook] event:", type);

  // Programa de afiliados: estorno/chargeback cancela a comissão ainda não paga
  if (["charge.refunded", "charge.chargedback", "charge.canceled", "charge.partial_canceled"].includes(type) && data?.id) {
    const { data: n, error: cErr } = await supabase.rpc("platform_affiliate_cancel_commission", { _payment_ref: String(data.id) });
    if (cErr) console.error("[pagarme-sub-webhook] cancelar comissão falhou:", cErr.message);
    else if (n) console.log("[pagarme-sub-webhook] comissões canceladas:", n);
  }

  // ===== Seção: Descobre a assinatura, a empresa, o plano e o intervalo =====
  try {
    // Resolver subscription_id e tenant_id
    let subscriptionId: string | undefined;
    let charge: any = null;
    let subscription: any = null;

    if (type.startsWith("subscription.")) {
      subscription = data;
      subscriptionId = data?.id;
    } else if (type.startsWith("charge.") || type.startsWith("invoice.")) {
      charge = data;
      subscription = data?.subscription || null;
      subscriptionId = data?.subscription_id || data?.subscription?.id;
    }

    const code = subscription?.code || charge?.subscription?.code;
    const metadata = subscription?.metadata || charge?.metadata || {};
    const parsedCode = parseCodeForTenant(code);
    let tenantId: string | undefined = metadata?.tenant_id || parsedCode.tenant_id;
    let planId: string | undefined = metadata?.plan_id || parsedCode.plan_id;
    let intervalMonths = Number(metadata?.interval_months) || 0;

    // Buscar registro local
    let local: any = null;
    if (subscriptionId) {
      const { data: row } = await supabase
        .from("subscription_recurrences")
        .select("*")
        .eq("pagarme_subscription_id", subscriptionId)
        .maybeSingle();
      local = row;
      if (local) {
        tenantId = tenantId || local.tenant_id;
        planId = planId || local.plan_id;
        intervalMonths = intervalMonths || local.interval_months || 0;
      }
    }
    // Só cai no fallback fixo (planos legados do Cartzy) quando nem metadata nem
    // registro local trouxeram o intervalo real — evita assumir 6 meses para o
    // plano "basic" (Fluxo de Envio), que é mensal.
    if (!intervalMonths) {
      intervalMonths = planId === "enterprise" ? 12 : planId === "pro" ? 6 : 1;
    }

    // ===== Seção: Pagamento sem empresa conhecida (links compartilhados) =====
    if (!tenantId) {
      // Links recorrentes compartilhados (pagarme_recurring_links) chegam sem tenant: atribui ao tenant pelo pagador
      // (mapeamento salvo, documento, e-mail ou telefone) só para comissão de afiliado; sem casar, fica "sem empresa vinculada".
      if (type === "charge.paid" && charge?.id) {
        const c = charge?.customer || {};
        const mp = c?.phones?.mobile_phone || c?.phones?.home_phone || null;
        // Plano do link (Sistema Live / Grupos VIP / Pacote Completo): sem ele, só atribui comissão e NÃO credita dias.
        const planKey = await planKeyForSubscription(supabase, Deno.env.get("PAGARME_ORDERZAP_API_KEY"), subscriptionId);
        const { data: att, error: attErr } = await supabase.rpc("platform_pagarme_payment", {
          _plan_key: planKey,
          _payment_ref: String(charge.id),
          _amount: Number(charge?.paid_amount ?? charge?.amount ?? 0) / 100,
          _paid_at: charge?.paid_at || now0(),
          _customer_id: c?.id || charge?.customer_id || null,
          _subscription_id: subscriptionId || null,
          _email: c?.email || null,
          _phone: mp ? `${mp.country_code || ""}${mp.area_code || ""}${mp.number || ""}` : null,
          _document: c?.document || null,
          _name: c?.name || null,
        });
        if (attErr) console.error("[pagarme-sub-webhook] atribuição link recorrente falhou:", attErr.message);
        else console.log("[pagarme-sub-webhook] atribuição link recorrente:", JSON.stringify(att));
        // Contratação direta: o pagamento ativou a empresa → boas-vindas (sem senha) com o link de agendamento
        if (!attErr && (att as any)?.activated && (att as any)?.tenant_id) {
          const { error: wErr } = await supabase.functions.invoke("self-signup", { body: { action: "welcome", tenant_id: (att as any).tenant_id } });
          if (wErr) console.error("[pagarme-sub-webhook] boas-vindas contratação direta:", wErr.message);
        }
      }
      await supabase.from("webhook_logs").insert({
        webhook_type: `pagarme_subscription:unmatched:${type}`,
        status_code: 200,
        payload: event,
        error_message: "tenant not resolved",
      } as any);
      return json({ ok: true, warning: "tenant not resolved" });
    }

    // ===== Seção: Ações por tipo de evento =====
    const now = new Date();

    // O Pagar.me manda invoice.paid E charge.paid para a MESMA mensalidade (com ids diferentes). Estender nos dois somava
    // 2 meses por pagamento (Biquíni da Thay, 19/10). Só o charge.paid estende; os outros só ficam no log.
    if (type === "invoice.paid" || type === "subscription.charged") {
      await supabase.from("webhook_logs").insert({ webhook_type: `pagarme_subscription:${type}:sem_acao`, status_code: 200, tenant_id: tenantId, payload: { id: data?.id } } as any);
      return json({ ok: true, ignored: type });
    }

    if (type === "charge.paid") {
      // idempotência por charge id
      if (charge?.id && local?.last_charge_id === charge.id) {
        return json({ ok: true, idempotent: true });
      }

      // estende subscription_ends_at
      const { data: tenant } = await supabase
        .from("tenants")
        .select("subscription_ends_at, plan_type, name")
        .eq("id", tenantId)
        .maybeSingle();

      const previousPlan = (tenant as any)?.plan_type as string | undefined;

      const base = tenant?.subscription_ends_at && new Date(tenant.subscription_ends_at) > now
        ? new Date(tenant.subscription_ends_at)
        : now;
      const extended = new Date(base);
      if (intervalMonths === 1) extended.setTime(extended.getTime() + DIAS_CREDITO_MENSAL * 864e5);
      else extended.setMonth(extended.getMonth() + intervalMonths);

      await supabase
        .from("tenants")
        .update({
          subscription_ends_at: extended.toISOString(),
          plan_type: planId,
          // Plano por módulo: cada pagamento reafirma só os módulos contratados
          ...(getModulePlan(planId)?.flags ?? {}),
        })
        .eq("id", tenantId);

      // Programa de afiliados: comissão da mensalidade (idempotente por payment_ref; regras no banco)
      if (charge?.id) {
        const cents = Number(charge?.paid_amount ?? charge?.amount ?? 0);
        const { data: affRes, error: affErr } = await supabase.rpc("platform_affiliate_record_commission", {
          _tenant_id: tenantId, _payment_ref: String(charge.id), _amount: cents / 100,
          _paid_at: charge?.paid_at || now.toISOString(),
        });
        if (affErr) console.error("[pagarme-sub-webhook] comissão afiliado falhou:", affErr.message);
        else if (affRes !== "sem_afiliado") console.log("[pagarme-sub-webhook] comissão afiliado:", affRes);
      }

      // Alerta admins Cartzy quando sai do trial ou muda de plano
      const planLabel = getModulePlan(planId)?.name
        ?? (planId === "enterprise" ? "Alto Volume" : planId === "pro" ? "Profissional" : "Essencial");
      if (previousPlan === "trial" || !previousPlan) {
        notifyCartzyAdmins({
          title: '💸 Contratação Fluxo de Envio',
          body: `${(tenant as any)?.name || 'Empresa'} saiu do trial e contratou o plano ${planLabel}.`,
          url: '/empresas',
          tag: `fluxo-upgrade-${tenantId}`,
        }).catch((err) => console.error('[pagarme-webhook] notify admin failed:', err));
      } else if (previousPlan !== planId) {
        notifyCartzyAdmins({
          title: '🔄 Mudança de plano',
          body: `${(tenant as any)?.name || 'Empresa'} mudou para o plano ${planLabel}.`,
          url: '/empresas',
          tag: `fluxo-planchange-${tenantId}`,
        }).catch((err) => console.error('[pagarme-webhook] notify admin failed:', err));
      }

      const nextBilling = subscription?.next_billing_at || subscription?.current_cycle?.end_at || null;

      await supabase
        .from("subscription_recurrences")
        .update({
          status: "active",
          last_charge_at: now.toISOString(),
          last_charge_status: "paid",
          last_charge_id: charge?.id || null,
          current_period_end: nextBilling || extended.toISOString(),
        })
        .eq("pagarme_subscription_id", subscriptionId!);
    // Cobrança falhou: assinatura fica "atrasada"
    } else if (type === "charge.payment_failed" || type === "subscription.charge_failed") {
      await supabase
        .from("subscription_recurrences")
        .update({
          status: "past_due",
          last_charge_at: now.toISOString(),
          last_charge_status: "failed",
          last_charge_id: charge?.id || null,
        })
        .eq("pagarme_subscription_id", subscriptionId!);
    // Assinatura cancelada/apagada
    } else if (type === "subscription.canceled" || type === "subscription.deleted") {
      await supabase
        .from("subscription_recurrences")
        .update({
          status: "canceled",
          canceled_at: now.toISOString(),
        })
        .eq("pagarme_subscription_id", subscriptionId!);
    // Assinatura criada/atualizada: guarda a situação e o fim do período
    } else if (type === "subscription.created" || type === "subscription.updated") {
      const nextBilling = subscription?.next_billing_at || subscription?.current_cycle?.end_at || null;
      await supabase
        .from("subscription_recurrences")
        .update({
          status: subscription?.status || "active",
          current_period_end: nextBilling,
        })
        .eq("pagarme_subscription_id", subscriptionId!);
    }

    // Registra o evento processado
    await supabase.from("webhook_logs").insert({
      webhook_type: `pagarme_subscription:${type}`,
      status_code: 200,
      tenant_id: tenantId,
      payload: event,
    } as any);

    return json({ ok: true });
  } catch (err) {
    console.error("[pagarme-sub-webhook] erro:", err);
    await supabase.from("webhook_logs").insert({
      webhook_type: `pagarme_subscription:error:${type}`,
      status_code: 500,
      payload: event,
      error_message: String(err),
    } as any);
    return json({ ok: false, error: String(err) });
  }
});
