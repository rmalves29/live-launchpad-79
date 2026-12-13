/**
 * pagarme-create-subscription-v2 — cria a assinatura MENSAL recorrente no cartão de um plano do Cartzy para uma empresa.
 * Quem chama: a tela de planos/assinatura, com plano, cartão (ou token do cartão), titular e endereço, e o login do usuário.
 * Usa a conta Pagar.me do Cartzy (PAGARME_ORDERZAP_API_KEY e PAGARME_ORDERZAP_PUBLIC_KEY para tokenizar o cartão).
 * Tabelas: profiles (permissão), subscription_recurrences (registro da assinatura), tenants (validade, plano e módulos liberados).
 * Planos por módulo (live, grupos_vip, completo) têm preço do servidor (_shared/plan-modules.ts); planos antigos usam o preço enviado.
 * A confirmação das próximas cobranças chega por pagarme-subscription-webhook.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { getModulePlan } from "../_shared/plan-modules.ts";

/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Endereço base da API v5 da Pagar.me. */
const PAGARME_API = "https://api.pagar.me/core/v5";

/** Dados que a tela envia para criar a assinatura. */
interface Body {
  tenant_id: string;
  plan_id: string; // basic | pro | enterprise (legados) ou live | grupos_vip | completo (por módulo)
  plan_name?: string; // nome de exibição do plano (aparece na descrição da fatura)
  plan_price: number; // BRL — valor MENSAL
  interval_months?: number; // intervalo da cobrança (default 1 = mensal)
  total_cycles?: number; // número total de cobranças (ex.: 6 ou 12)
  card_token?: string;
  card?: {
    number: string;
    holder_name: string;
    exp_month: number;
    exp_year: number;
    cvv: string;
  };
  holder_name: string;
  holder_document: string;
  holder_email: string;
  holder_phone?: string;
  billing_address: {
    line_1: string;
    line_2?: string;
    zip_code: string;
    city: string;
    state: string;
    country?: string;
  };
}

/** Monta resposta JSON com CORS (esta função sempre responde 200, com success true/false). */
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Monta o cabeçalho de autenticação Basic da Pagar.me a partir da chave secreta. */
function pagarmeAuthHeader(secret: string) {
  return "Basic " + btoa(`${secret}:`);
}

// ===== Seção: Entrada e permissões =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ success: false, error: "Não autenticado" }, 200);

    // Client com JWT do usuário (apenas para validar identidade)
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    // Client admin com service role (bypassa RLS para gravar)
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: userRes } = await userClient.auth.getUser();
    const user = userRes.user;
    if (!user) return json({ success: false, error: "Usuário inválido" }, 200);

    const body = (await req.json()) as Body;
    if (!body.tenant_id || !body.plan_id || !body.holder_document || (!body.card_token && !body.card)) {
      return json({ success: false, error: "Dados incompletos" }, 200);
    }

    // valida que o usuário pertence ao tenant
    const { data: profile } = await supabase
      .from("profiles")
      .select("tenant_id, role")
      .eq("id", user.id)
      .maybeSingle();

    const isSuper = profile?.role === "super_admin";
    if (!isSuper && profile?.tenant_id !== body.tenant_id) {
      return json({ success: false, error: "Sem permissão para este tenant" }, 200);
    }

    // ===== Seção: Preço, intervalo e número de cobranças =====
    // Planos por módulo: sempre mensal, sem fim, e o preço vem do servidor (não do navegador).
    const modulePlan = getModulePlan(body.plan_id);
    const interval_months = modulePlan ? 1 : (Number(body.interval_months) > 0 ? Number(body.interval_months) : 1);
    const requestedCycles = modulePlan ? 0 : Number(body.total_cycles);
    const total_cycles = requestedCycles > 0
      ? requestedCycles
      : (modulePlan ? 0 : (body.plan_id === "enterprise" ? 12 : 6));
    const planPriceBrl = modulePlan ? modulePlan.price : Number(body.plan_price);
    const priceCents = Math.round(planPriceBrl * 100);
    if (!Number.isFinite(priceCents) || priceCents <= 0) {
      return json({ success: false, error: "Preço inválido" }, 200);
    }

    // ===== Seção: Preparação da assinatura =====
    const apiKey = Deno.env.get("PAGARME_ORDERZAP_API_KEY");
    if (!apiKey) return json({ success: false, error: "PAGARME_ORDERZAP_API_KEY não configurada" }, 200);

    const auth = pagarmeAuthHeader(apiKey);

    // Idempotência: se já existe assinatura ativa, retorna
    const { data: existing } = await supabase
      .from("subscription_recurrences")
      .select("*")
      .eq("tenant_id", body.tenant_id)
      .eq("plan_id", body.plan_id)
      .in("status", ["active", "pending"])
      .maybeSingle();

    if (existing && existing.pagarme_subscription_id) {
      return json({ success: false, error: "Já existe assinatura ativa para este plano" }, 200);
    }

    const document = body.holder_document.replace(/\D/g, "");
    const phoneDigits = (body.holder_phone || "").replace(/\D/g, "");
    // ATENÇÃO: o comentário abaixo fala em 8 letras, mas o código usa as 12 primeiras letras do tenant_id.
    // code tem limite de 52 chars na Pagar.me — usa primeiros 8 chars do tenant_id
    const tenantShort = body.tenant_id.replace(/-/g, "").slice(0, 12);
    const code = `oz-${body.plan_id}-${tenantShort}-${Date.now().toString(36)}`;

    // Tokeniza cartão server-side se necessário usando a public key
    let cardToken = body.card_token;
    if (!cardToken && body.card) {
      const publicKey = Deno.env.get("PAGARME_ORDERZAP_PUBLIC_KEY");
      if (!publicKey) return json({ success: false, error: "PAGARME_ORDERZAP_PUBLIC_KEY não configurada" }, 200);
      const tokResp = await fetch(`${PAGARME_API}/tokens?appId=${encodeURIComponent(publicKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "card",
          card: {
            number: body.card.number.replace(/\D/g, ""),
            holder_name: body.card.holder_name,
            exp_month: Number(body.card.exp_month),
            exp_year: Number(body.card.exp_year) < 100 ? 2000 + Number(body.card.exp_year) : Number(body.card.exp_year),
            cvv: String(body.card.cvv).replace(/\D/g, ""),
          },
        }),
      });
      const tokOut = await tokResp.json().catch(() => ({}));
      if (!tokResp.ok || !tokOut?.id) {
        console.error("[pagarme-create-subscription] tokenização falhou:", tokOut);
        return json({ success: false, error: tokOut?.message || tokOut?.errors?.[0]?.message || "Cartão inválido" }, 200);
      }
      cardToken = tokOut.id;
    }



    // ===== Seção: Cria a assinatura na Pagar.me =====
    const subscriptionPayload: Record<string, unknown> = {
      code,
      payment_method: "credit_card",
      interval: "month",
      interval_count: interval_months,
      billing_type: "prepaid",
      currency: "BRL",
      installments: 1,
      pricing_scheme: { scheme_type: "unit", price: priceCents },
      items: [
        {
          description: modulePlan
            ? `Cartzy ${modulePlan.name}`
            : body.plan_name
            ? `Cartzy ${body.plan_name}`
            : `Cartzy ${body.plan_id === "enterprise" ? "Enterprise (anual)" : "Pro (semestral)"}`,
          quantity: 1,
          // Só limita quando o cliente pediu um número de cobranças; sem isso a assinatura segue mensal sem fim.
          ...(requestedCycles > 0 ? { cycles: requestedCycles } : {}),
          pricing_scheme: { scheme_type: "unit", price: priceCents },
        },
      ],
      customer: {
        name: body.holder_name,
        email: body.holder_email,
        type: "individual",
        document,
        document_type: "CPF",
        ...(phoneDigits.length >= 10
          ? {
              phones: {
                mobile_phone: {
                  country_code: "55",
                  area_code: phoneDigits.slice(0, 2),
                  number: phoneDigits.slice(2),
                },
              },
            }
          : {}),
      },
      card: {
        token: cardToken,
        billing_address: {
          line_1: body.billing_address.line_1,
          line_2: body.billing_address.line_2 || "",
          zip_code: body.billing_address.zip_code.replace(/\D/g, ""),
          city: body.billing_address.city,
          state: body.billing_address.state,
          country: body.billing_address.country || "BR",
        },
      },
      metadata: {
        tenant_id: body.tenant_id,
        plan_id: body.plan_id,
        interval_months: String(interval_months),
        total_cycles: String(total_cycles),
      },
    };

    console.log("[pagarme-create-subscription] criando assinatura", { code, tenant_id: body.tenant_id });

    const resp = await fetch(`${PAGARME_API}/subscriptions`, {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/json" },
      body: JSON.stringify(subscriptionPayload),
    });

    const result = await resp.json().catch(() => ({}));

    if (!resp.ok) {
      console.error("[pagarme-create-subscription] erro Pagar.me:", resp.status, result);
      return json(
        {
          success: false,
          error: result?.message || result?.errors?.[0]?.message || "Erro ao criar assinatura na Pagar.me",
          details: result,
        },
        200,
      );
    }

    // ===== Seção: Grava a assinatura e libera o acesso =====
    // Dados úteis da resposta: ids, cartão (bandeira e final), próxima cobrança e situação
    const subscriptionId = result.id;
    const customerId = result?.customer?.id;
    const cardObj = result?.card || result?.cards?.[0];
    const cardId = cardObj?.id;
    const cardBrand = cardObj?.brand;
    const cardLast4 = cardObj?.last_four_digits;
    const nextBilling = result?.next_billing_at || result?.current_cycle?.end_at || null;
    const status = result?.status || "active";

    // Grava localmente
    const { error: insertErr } = await supabase.from("subscription_recurrences").insert({
      tenant_id: body.tenant_id,
      plan_id: body.plan_id,
      interval_months,
      price: planPriceBrl,
      pagarme_subscription_id: subscriptionId,
      pagarme_customer_id: customerId,
      pagarme_card_id: cardId,
      pagarme_code: code,
      status,
      current_period_end: nextBilling,
      card_brand: cardBrand,
      card_last4: cardLast4,
      metadata: { created_via: "pagarme-create-subscription", total_cycles },
    });

    if (insertErr) {
      // CRÍTICO: a assinatura já foi criada (e o cartão pode já ter sido cobrado)
      // na Pagar.me, mas não temos registro local dela. Nunca liberar acesso nem
      // deixar essa cobrança recorrente "órfã" (sem controle e sem botão de
      // cancelamento no painel) — cancela na Pagar.me e retorna erro.
      console.error("[pagarme-create-subscription] erro insert (revertendo assinatura na Pagar.me):", insertErr);
      try {
        await fetch(`${PAGARME_API}/subscriptions/${subscriptionId}`, {
          method: "DELETE",
          headers: { Authorization: auth, "Content-Type": "application/json" },
        });
      } catch (cancelErr) {
        console.error("[pagarme-create-subscription] falha ao cancelar assinatura órfã na Pagar.me:", subscriptionId, cancelErr);
      }
      return json({
        success: false,
        error: "Erro ao salvar a assinatura. Nenhuma cobrança recorrente foi mantida — tente novamente ou contate o suporte.",
      }, 200);
    }

    // ATENÇÃO: com situação "active" a validade é estendida mesmo se a primeira cobrança ainda não aparece como paga.
    // Se a Pagar.me já retornou cobrança aprovada, estende tenant agora
    const firstCharge = result?.current_cycle?.charge || result?.charges?.[0];
    const chargeStatus = firstCharge?.status;
    if (chargeStatus === "paid" || status === "active") {
      try {
        const { data: tenant } = await supabase
          .from("tenants")
          .select("subscription_ends_at")
          .eq("id", body.tenant_id)
          .maybeSingle();

        const now = new Date();
        const base = tenant?.subscription_ends_at && new Date(tenant.subscription_ends_at) > now
          ? new Date(tenant.subscription_ends_at)
          : now;
        const extended = new Date(base);
        extended.setMonth(extended.getMonth() + interval_months);

        await supabase
          .from("tenants")
          .update({
            subscription_ends_at: extended.toISOString(),
            plan_type: body.plan_id,
            ...(modulePlan ? modulePlan.flags : {}), // libera só os módulos do plano contratado
          })
          .eq("id", body.tenant_id);

        await supabase
          .from("subscription_recurrences")
          .update({
            last_charge_at: now.toISOString(),
            last_charge_status: chargeStatus || "pending",
            last_charge_id: firstCharge?.id || null,
          })
          .eq("pagarme_subscription_id", subscriptionId);
      } catch (e) {
        console.error("[pagarme-create-subscription] erro estendendo tenant:", e);
      }
    }

    return json({
      success: true,
      subscription_id: subscriptionId,
      status,
      next_billing_at: nextBilling,
    });
  } catch (err) {
    console.error("[pagarme-create-subscription] erro:", err);
    return json({ success: false, error: String(err?.message || err) }, 200);
  }
});
