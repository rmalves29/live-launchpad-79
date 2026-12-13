/**
 * Edge Function create-payment — gera o link de pagamento do checkout (Pix, cartão, boleto) para um ou vários pedidos.
 * Quem chama: checkout público (pages/pedidos/PublicCheckout.tsx), Loja da Live (pages/live/LiveShop.tsx) e a função live-shop.
 * O que faz: valida os dados, salva cliente e endereço, recalcula no servidor cupom/promoção/desconto Pix e frete
 * (_shared/cobranca-pedidos.ts), grava o total em cada pedido e cria o link no gateway da PRÓPRIA loja.
 * Gateway usado (o primeiro ativo): InfinitePay (repassa para create-infinitepay-payment) > Pagar.me > Mercado Pago.
 * Nunca usa o token global da plataforma (_shared/tenant-mp-token.ts). Também trata "Pagar na retirada" (sem link).
 * Usa: tabelas orders, customers, tenants, integration_infinitepay, integration_mp, integration_pagarme;
 * APIs do Pagar.me (paymentlinks) e do Mercado Pago (preferences). O aviso de pago volta por mp-webhook / pagarme-webhook.
 * Limite anti-abuso: 60 chamadas a cada 60 segundos.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { paymentReturnUrl } from "../_shared/payment-return.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { applyPaymentMethodLock } from "../_shared/payment-method-lock.ts";
import { resolvePixDiscount } from "../_shared/pix-discount.ts";
import { getActiveTenantMpToken, missingPaymentProviderResponse } from "../_shared/tenant-mp-token.ts";
import { carregarPedidosParaCobranca, calcularDescontoDoServidor, repartirCobranca, itensDaCobranca } from "../_shared/cobranca-pedidos.ts";

// ===== Seção: Configuração e utilitários =====
/** Cabeçalhos CORS: liberam a chamada vinda do navegador. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Normaliza nome de estado brasileiro para UF de 2 letras (exigido por Pagar.me, etc.)
const BR_STATE_MAP: Record<string, string> = {
  "acre":"AC","alagoas":"AL","amapa":"AP","amapá":"AP","amazonas":"AM","bahia":"BA",
  "ceara":"CE","ceará":"CE","distrito federal":"DF","espirito santo":"ES","espírito santo":"ES",
  "goias":"GO","goiás":"GO","maranhao":"MA","maranhão":"MA","mato grosso":"MT",
  "mato grosso do sul":"MS","minas gerais":"MG","para":"PA","pará":"PA","paraiba":"PB","paraíba":"PB",
  "parana":"PR","paraná":"PR","pernambuco":"PE","piaui":"PI","piauí":"PI","rio de janeiro":"RJ",
  "rio grande do norte":"RN","rio grande do sul":"RS","rondonia":"RO","rondônia":"RO","roraima":"RR",
  "santa catarina":"SC","sao paulo":"SP","são paulo":"SP","sergipe":"SE","tocantins":"TO",
};
/** Converte o nome do estado (ex.: "Minas Gerais") na sigla de 2 letras (ex.: "MG"). */
function normalizeBrState(state: string | null | undefined): string {
  const raw = String(state || "").trim();
  if (!raw) return "";
  if (raw.length === 2) return raw.toUpperCase();
  const key = raw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return BR_STATE_MAP[key] || raw.toUpperCase().slice(0, 2);
}


// ===== Seção: Tipos do corpo da chamada =====
/** Um item do carrinho como a tela envia (nome, código, quantidade e preço unitário). */
type CartItem = {
  product_name: string;
  product_code: string;
  qty: number;
  unit_price: number;
};

/** Endereço de entrega da cliente. */
type AddressData = {
  cep: string;
  street: string;
  number: string;
  complement?: string;
  neighborhood: string;
  city: string;
  state: string;
};

/** Frete escolhido no checkout (null = retirada). */
type ShippingData = {
  service_id: string;
  service_name: string;
  company_name: string;
  price: number;
  delivery_time: string;
} | null;

/** Corpo da chamada: loja, um ou mais pedidos, itens, dados da cliente, endereço, frete, cupom e forma de pagamento. */
type CreatePaymentRequest = {
  tenant_id: string;
  tenant_slug?: string;
  order_id: number;
  order_ids?: number[];
  cartItems: CartItem[];
  customerData: {
    name: string;
    phone: string;
    cpf?: string;
    email?: string;
  };
  addressData: AddressData;
  shippingCost: number;
  shippingData: ShippingData;
  total: string;
  coupon_discount?: number;
  coupon_code?: string | null;
  merge_observation?: string | null;
  payment_method?: string | null;
  pix_discount?: number;
};

/** Confere se o texto tem formato de UUID (id da loja). */
function isUuid(v: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

/** Converte texto ou número em número; se não der, devolve o valor reserva. */
function toNumber(n: unknown, fallback = 0) {
  const v = typeof n === "string" ? Number(n) : typeof n === "number" ? n : NaN;
  return Number.isFinite(v) ? v : fallback;
}

/** Monta a anotação de frete que vai na observação do pedido (ex.: "[FRETE] Correios - PAC | R$ 20.00 | Prazo: ..."). */
function buildFreightNote(shipping: ShippingData, shippingCost: number) {
  if (!shipping || !shipping.service_name) return "[FRETE] Retirada";
  const price = toNumber(shipping.price, shippingCost);
  const prazo = shipping.delivery_time ? ` | Prazo: ${shipping.delivery_time}` : "";
  return `[FRETE] ${shipping.company_name || "Transportadora"} - ${shipping.service_name} | R$ ${price.toFixed(2)}${prazo}`;
}

// Devolve a lista de parcelas permitidas: sempre 1x; depois até o teto da loja (máx. 12), parando quando a parcela
// fica abaixo de R$ 5 ou do valor mínimo configurado.
// Monta configuração de parcelamento para Pagar.me
function buildInstallmentsConfig(
  totalAmountCents: number,
  minInstallmentValue: number | null,
  maxInstallmentsWithoutInterest: number | null,
  maxInstallments: number | null
): { number: number; total: number }[] {
  const totalAmountReais = totalAmountCents / 100;
  const minValue = minInstallmentValue || 0;
  const maxFreeInstallments = maxInstallmentsWithoutInterest || 1;
  const hardCap = Math.min(12, Math.max(1, maxInstallments || 12));

  const installments: { number: number; total: number }[] = [];

  // Sempre permitir pagamento à vista
  installments.push({ number: 1, total: totalAmountCents });

  // Se o valor total é menor que o mínimo para parcelar, só permite à vista
  if (minValue > 0 && totalAmountReais < minValue) {
    return installments;
  }

  // Calcular parcelas disponíveis (limitadas pelo teto configurado pelo lojista)
  for (let i = 2; i <= hardCap; i++) {
    const installmentValue = totalAmountReais / i;

    if (installmentValue < 5) break;
    if (minValue > 0 && installmentValue < minValue) break;

    // Até maxFreeInstallments → sem juros; acima → o Pagar.me aplica os juros
    // da conta automaticamente. Para a UI, basta listar a parcela.
    installments.push({ number: i, total: totalAmountCents });
    void maxFreeInstallments; // mantido apenas para clareza semântica
  }

  return installments;
}


// ===== Seção: Validação dos dados recebidos =====
/** Confere e limpa o corpo da chamada (tamanhos máximos, números, endereço completo). Devolve os dados ou o erro. */
// ATENÇÃO: o @ do Instagram enviado pela cliente não é copiado aqui, então a gravação do Instagram mais abaixo nunca acontece.
function validate(body: any): { ok: true; data: CreatePaymentRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Body inválido" };
  if (!body.tenant_id || typeof body.tenant_id !== "string" || !isUuid(body.tenant_id)) {
    return { ok: false, error: "tenant_id inválido" };
  }
  const orderId = typeof body.order_id === "string" ? Number(body.order_id) : body.order_id;
  if (!Number.isFinite(orderId)) return { ok: false, error: "order_id inválido" };

  if (!Array.isArray(body.cartItems) || body.cartItems.length === 0) {
    return { ok: false, error: "cartItems obrigatório" };
  }

  const cd = body.customerData;
  if (!cd || typeof cd !== "object" || typeof cd.name !== "string" || cd.name.trim().length < 2) {
    return { ok: false, error: "customerData.name inválido" };
  }
  if (typeof cd.phone !== "string" || cd.phone.replace(/\D/g, "").length < 10) {
    return { ok: false, error: "customerData.phone inválido" };
  }

  const ad = body.addressData;
  if (!ad || typeof ad !== "object") return { ok: false, error: "addressData inválido" };
  const required = ["cep", "street", "number", "neighborhood", "city", "state"] as const;
  for (const k of required) {
    if (typeof ad[k] !== "string" || ad[k].trim().length === 0) {
      return { ok: false, error: `addressData.${k} obrigatório` };
    }
  }

  return {
    ok: true,
    data: {
      tenant_id: body.tenant_id,
      tenant_slug: body.tenant_slug ? String(body.tenant_slug).slice(0, 100) : undefined,
      order_id: orderId,
      order_ids: Array.isArray(body.order_ids) ? body.order_ids.map((x: any) => Number(x)).filter((x: number) => Number.isFinite(x)) : undefined,
      cartItems: body.cartItems.map((it: any) => ({
        product_name: String(it.product_name ?? "").slice(0, 200),
        product_code: String(it.product_code ?? "").slice(0, 50),
        qty: Math.max(1, Math.floor(toNumber(it.qty, 1))),
        unit_price: Math.max(0, toNumber(it.unit_price, 0)),
      })),
      customerData: {
        name: cd.name.trim().slice(0, 150),
        phone: cd.phone.replace(/\D/g, "").slice(0, 20),
        cpf: cd.cpf ? String(cd.cpf).replace(/\D/g, "").slice(0, 11) : undefined,
        email: cd.email ? String(cd.email).trim().slice(0, 255) : undefined,
      },
      addressData: {
        cep: String(ad.cep).trim().slice(0, 20),
        street: String(ad.street).trim().slice(0, 255),
        number: String(ad.number).trim().slice(0, 30),
        complement: ad.complement ? String(ad.complement).trim().slice(0, 255) : undefined,
        neighborhood: String(ad.neighborhood).trim().slice(0, 255),
        city: String(ad.city).trim().slice(0, 255),
        state: String(ad.state).trim().slice(0, 50),
      },
      shippingCost: toNumber(body.shippingCost, 0),
      shippingData: body.shippingData ?? null,
      total: String(body.total ?? "0").slice(0, 50),
      coupon_discount: toNumber(body.coupon_discount, 0),
      coupon_code: body.coupon_code ? String(body.coupon_code).slice(0, 50) : null,
      merge_observation: body.merge_observation ? String(body.merge_observation).slice(0, 255) : null,
      payment_method: body.payment_method ? String(body.payment_method).slice(0, 20) : null,
      pix_discount: toNumber(body.pix_discount, 0),
      // de onde veio o pedido: "live" = Loja da Live (a volta do pagamento leva de novo à vitrine da live)
      return_to: body.return_to === "live" ? "live" : undefined,
    },
  };
}

// ===== Seção: Rota principal =====
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  // Detect origin dynamically from request headers
  // Endereço do app para onde a cliente volta depois de pagar
  const requestOrigin = req.headers.get("origin") || req.headers.get("referer")?.replace(/\/[^/]*$/, "") || "";
  const appBaseUrl = (Deno.env.get("PUBLIC_APP_URL") || requestOrigin || "https://app.cartzy.com.br").trim().replace(/\/+$/, "");

  try {
    const parsed = validate(await req.json());
    if (!parsed.ok) {
      return new Response(JSON.stringify({ error: parsed.error }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const payload = parsed.data;
    // "Pagar na retirada": não gera link de pagamento; o pedido fica aguardando pagamento até o dono marcar como pago
    const isPickupPay = String(payload.payment_method || "").toLowerCase() === "pay_on_pickup";

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) {
      return new Response(JSON.stringify({ error: "Configuração do servidor ausente" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const sb = createClient(supabaseUrl, serviceKey);

    // Medidor de tempo (para os logs) e ajudante que deixa tarefas rodando depois da resposta
    const t0 = Date.now();
    const lap = (label: string) => console.log(`[create-payment][timing] ${label}: ${Date.now() - t0}ms`);
    // Tarefa que não precisa bloquear a resposta: segue rodando depois que o cliente já recebeu o link.
    const bg = (p: PromiseLike<unknown>) => {
      const safe = Promise.resolve(p).catch((e) => console.log("[create-payment] bg error", e));
      try { (globalThis as any).EdgeRuntime?.waitUntil?.(safe); } catch { /* sem waitUntil: segue solto */ }
    };

    const orderIds = (payload.order_ids && payload.order_ids.length > 0 ? payload.order_ids : [payload.order_id]).filter(Boolean);
    const productsSubtotalForDiscount = payload.cartItems.reduce(
      (s, it) => s + Number(it.unit_price) * Number(it.qty),
      0,
    );

    // Tudo que só lê o banco roda junto: limite de requisições, desconto PIX, pedidos e as 3 integrações.
    const [rlBlocked, resolved, ordersRes, infinitepayInteg, mpInteg, pagarmeInteg] = await Promise.all([
      enforceRateLimit(req, sb, "create-payment", 60, 60),
      resolvePixDiscount(sb, payload.tenant_id, payload.payment_method, productsSubtotalForDiscount),
      carregarPedidosParaCobranca(sb, orderIds),
      sb.from("integration_infinitepay")
        .select("is_active, handle, enable_pix, enable_credit_card")
        .eq("tenant_id", payload.tenant_id)
        .maybeSingle(),
      sb.from("integration_mp")
        .select("access_token, environment, is_active, enable_pix, enable_credit_card")
        .eq("tenant_id", payload.tenant_id)
        .maybeSingle(),
      sb.from("integration_pagarme")
        .select("api_key, public_key, environment, is_active, min_installment_value, max_installments_without_interest, max_installments, enable_pix, enable_credit_card")
        .eq("tenant_id", payload.tenant_id)
        .maybeSingle(),
    ]);
    if (rlBlocked) return rlBlocked;
    const infinitepayIntegration = infinitepayInteg.data;
    const mpIntegration = mpInteg.data;
    const pagarmeIntegration = pagarmeInteg.data;
    lap("leituras iniciais");

    const effectiveMpAccessToken = getActiveTenantMpToken(mpIntegration);
    if (!isPickupPay && !(infinitepayIntegration?.is_active && infinitepayIntegration?.handle) &&
        !(pagarmeIntegration?.is_active && pagarmeIntegration?.api_key) &&
        !effectiveMpAccessToken) {
      return missingPaymentProviderResponse({ ...corsHeaders, "Content-Type": "application/json" });
    }

    // ===== Seção: Desconto Pix, cliente e total dos pedidos =====
    // === BLINDAGEM SERVIDOR: recalcular desconto PIX a partir das integrações ativas ===
    // Ignoramos qualquer valor enviado pelo frontend — fonte de verdade é o backend.
    let pixDiscountPercent = 0;
    {
      const incoming = toNumber(payload.pix_discount, 0);
      if (Math.abs(incoming - resolved.value) > 0.01) {
        console.log(
          `[create-payment] PIX discount override: incoming=${incoming.toFixed(2)} → server=${resolved.value.toFixed(2)} (source=${resolved.source}, percent=${resolved.percent})`,
        );
      }
      payload.pix_discount = resolved.value;
      pixDiscountPercent = resolved.percent;
    }


    // 1) Persistir endereço no cliente (service role)
    // (em segundo plano: a resposta não depende dele)
    bg(sb
      .from("customers")
      .upsert(
        {
          tenant_id: payload.tenant_id,
          phone: payload.customerData.phone,
          name: payload.customerData.name,
          cpf: payload.customerData.cpf ?? null,
          email: payload.customerData.email ?? null,
          // @ do Instagram opcional, informado no checkout aberto pelo @
          ...(typeof payload.customerData.instagram === "string" &&
            /^[A-Za-z0-9._]{1,60}$/.test(payload.customerData.instagram.trim().replace(/^@+/, ""))
            ? { instagram: payload.customerData.instagram.trim().replace(/^@+/, "") }
            : {}),
          cep: payload.addressData.cep,
          street: payload.addressData.street,
          number: payload.addressData.number,
          complement: payload.addressData.complement ?? null,
          neighborhood: payload.addressData.neighborhood,
          city: payload.addressData.city,
          state: payload.addressData.state,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "tenant_id,phone" },
      ));

    // ATENÇÃO: os pedidos são atualizados só pelo id, sem conferir se são da loja informada nem se estão em aberto.
    // 2) Persistir endereço + frete no(s) pedido(s)
    const freightNote = buildFreightNote(payload.shippingData, payload.shippingCost);
    // Fase 1 (21/11/2026): pedidos, itens, cupom e promoção vêm do banco e a conta é do servidor (_shared/cobranca-pedidos.ts).
    // O desconto enviado pelo navegador não entra na conta (antes dava para mandar qualquer valor).
    const orderCtxs = ordersRes;
    const fallbackPayloadSubtotal = payload.cartItems.reduce((s, it) => s + it.unit_price * it.qty, 0);
    const shippingValue = toNumber(payload.shippingCost, 0);
    const desconto = await calcularDescontoDoServidor(sb, { tenantId: payload.tenant_id, pedidos: orderCtxs, codigoEnviado: payload.coupon_code });
    const enviado = toNumber(payload.coupon_discount, 0);
    if (Math.abs(enviado - desconto.valor) > 0.01) {
      console.log(`[create-payment] desconto enviado pela tela=${enviado.toFixed(2)} ignorado; servidor=${desconto.valor.toFixed(2)} (${desconto.origem}, cupom=${desconto.cupom.toFixed(2)}, promoção=${desconto.promocao.toFixed(2)}, código=${desconto.codigo ?? "-"})`);
    }
    payload.coupon_discount = desconto.valor;
    payload.coupon_code = desconto.codigo;
    const parcelas = repartirCobranca({
      pedidos: orderCtxs, desconto: desconto.valor, elegiveis: desconto.elegiveis,
      pixPercent: pixDiscountPercent, frete: shippingValue, subtotalReserva: fallbackPayloadSubtotal,
    });
    const cobranca = itensDaCobranca(orderCtxs, parcelas, payload.cartItems);

    // Monta a atualização de cada pedido: tira as anotações antigas e grava as novas (frete, Pix, cupom, junção, retirada)
    const orderUpdates: PromiseLike<unknown>[] = [];
    for (let i = 0; i < orderCtxs.length; i++) {
      const ctx = orderCtxs[i];
      const orderId = ctx.id;
      const obs = (ctx.observation ?? "").toString();
      const cleaned = obs
        .replace(/\n?\[FRETE\][^\n]*/g, "")
        .replace(/\n?\[PIX_DISCOUNT\][^\n]*/g, "")
        .replace(/\n?\[COUPON_DISCOUNT\][^\n]*/g, "")
        .replace(/\n?\[MERGE\][^\n]*/g, "")
        .replace(/\n?\[PAGAMENTO\][^\n]*/g, "")
        .trim();

      const isFirst = i === 0;
      const mergeNote = payload.merge_observation ? `[MERGE] ${payload.merge_observation}` : "";
      const parcela = parcelas[i];
      const pixShare = parcela.pix;
      const couponShare = parcela.cupom;
      // Frete inteiro só no primeiro pedido (mais antigo); demais ficam sem frete
      const freightForThisOrder = parcela.frete;
      const freightNoteForThisOrder = isFirst ? freightNote : "";
      const pixNote = pixShare > 0 ? `[PIX_DISCOUNT] R$ ${pixShare.toFixed(2)}` : "";
      const couponNote = couponShare > 0
        ? `[COUPON_DISCOUNT] R$ ${couponShare.toFixed(2)}${payload.coupon_code ? ` (${payload.coupon_code})` : ""}`
        : "";

      const pickupNote = isPickupPay ? "[PAGAMENTO] Pagar na retirada" : "";
      const nextObs = [cleaned, freightNoteForThisOrder, pixNote, couponNote, mergeNote, pickupNote].filter(Boolean).join("\n");

      const productsTotal = parcela.produtos;
      const newTotal = parcela.total;

      console.log(`[create-payment] Order ${orderId} (${isFirst ? "FIRST" : "merged"}): products=${productsTotal.toFixed(2)}, pixShare=${pixShare.toFixed(2)} (percent=${pixDiscountPercent}), couponShare=${couponShare.toFixed(2)}, freight=${freightForThisOrder.toFixed(2)}, total=${newTotal.toFixed(2)}`);

      const shippingServiceId = payload.shippingData?.service_id ? Number(payload.shippingData.service_id) : null;
      const shippingProvider = typeof payload.shippingData?.provider === "string" && payload.shippingData.provider ? payload.shippingData.provider : null;

      orderUpdates.push(sb
        .from("orders")
        .update({
          customer_name: payload.customerData.name,
          customer_cep: payload.addressData.cep,
          customer_street: payload.addressData.street,
          customer_number: payload.addressData.number,
          customer_complement: payload.addressData.complement ?? null,
          customer_neighborhood: payload.addressData.neighborhood ?? null,
          customer_city: payload.addressData.city,
          customer_state: payload.addressData.state,
          observation: nextObs,
          total_amount: newTotal,
          // Grava a PARCELA rateada do cupom neste pedido (evita divergência com o total)
          coupon_discount: couponShare,
          coupon_code: couponShare > 0 ? (payload.coupon_code ?? null) : null,
          shipping_service_id: shippingServiceId,
          shipping_provider: shippingProvider,
          ...(isPickupPay ? { payment_method: "pay_on_pickup" } : {}),
        })
        .eq("id", orderId)
        .then(({ error: updateError }: any) => {
          if (updateError) console.log(`[create-payment] Error updating order ${orderId}:`, updateError);
        }));
    }
    // Todos os pedidos são gravados ao mesmo tempo (o InfinitePay lê o total do banco, então espera terminar).
    await Promise.all(orderUpdates);
    lap("pedidos gravados");

    // ===== Seção: Pagar na retirada =====
    // Só vale se a loja ligou a opção e o frete escolhido é Retirada; senão desfaz a marca e avisa a cliente
    if (isPickupPay) {
      // A chave é do dono da loja (Configurações > Fretes) e só vale para frete Retirada.
      const { data: tn } = await sb.from("tenants").select("pay_on_pickup_enabled, pay_on_pickup_available").eq("id", payload.tenant_id).maybeSingle();
      const entrega = payload.shippingData;
      const pareceRetirada = /retir/.test(String(entrega?.service_name || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
      const ehRetirada = !entrega || String(entrega.company_name || "").trim() === "Retirada" || pareceRetirada;
      if (!tn?.pay_on_pickup_available || !tn?.pay_on_pickup_enabled || !ehRetirada) {
        // desfaz a marca nos pedidos (a gravação acima já aconteceu)
        await sb.from("orders").update({ payment_method: null }).in("id", orderIds).eq("payment_method", "pay_on_pickup");
        return new Response(
          JSON.stringify({ success: false, error: !(tn?.pay_on_pickup_available && tn?.pay_on_pickup_enabled) ? "Esta loja não aceita pagamento na retirada." : "Pagamento na retirada só vale para o frete Retirada." }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ success: true, pay_on_pickup: true }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ===== Seção: Escolha do gateway e forma de pagamento =====
    // ATENÇÃO: a ordem abaixo cita "App Max", mas esse gateway não existe neste código.
    // 3) Determinar qual integração de pagamento usar (dados já lidos no início)
    // Prioridade: InfinitePay > App Max > Pagar.me > Mercado Pago

    // Helper: força payment_method conforme flags do gateway ativo (defesa em profundidade)
    const enforcePaymentMethod = (
      enablePix: boolean | null | undefined,
      enableCard: boolean | null | undefined,
      providerName: string,
    ): { ok: true } | { ok: false; error: string } => {
      const pixOn = enablePix !== false;
      const cardOn = enableCard !== false;
      if (!pixOn && !cardOn) {
        return { ok: false, error: "Nenhum método de pagamento está habilitado para este lojista." };
      }
      const choice = String(payload.payment_method || "").toLowerCase();
      const isPix = choice === "pix";
      const isCard = !isPix && choice.length > 0;
      if (!pixOn && isPix) {
        console.log(`[create-payment] ${providerName}: PIX desabilitado, forçando cartão`);
        payload.payment_method = "credit_card";
      } else if (!cardOn && isCard) {
        console.log(`[create-payment] ${providerName}: Cartão desabilitado, forçando PIX`);
        payload.payment_method = "pix";
      } else if (!choice) {
        if (pixOn && !cardOn) payload.payment_method = "pix";
        else if (cardOn && !pixOn) payload.payment_method = "credit_card";
      }
      return { ok: true };
    };

    // InfinitePay ativa: repassa tudo para a função create-infinitepay-payment e devolve a resposta dela
    if (infinitepayIntegration?.is_active && infinitepayIntegration?.handle) {
      const enforced = enforcePaymentMethod(
        infinitepayIntegration.enable_pix,
        infinitepayIntegration.enable_credit_card,
        "infinitepay",
      );
      if (!enforced.ok) {
        return new Response(JSON.stringify({ success: false, error: enforced.error }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      console.log("[create-payment] Delegating to create-infinitepay-payment for tenant:", payload.tenant_id);
      const ipPayload = {
        ...payload,
        order_id: orderIds[0],
        order_ids: orderIds,
      };
      const { data: ipData, error: ipError } = await sb.functions.invoke("create-infinitepay-payment", {
        body: ipPayload,
      });
      if (ipError) {
        return new Response(JSON.stringify({ error: ipError.message || "Erro ao gerar pagamento InfinitePay" }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(ipData), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Determinar qual provedor usar (ordem: Pagar.me > Mercado Pago; InfinitePay já foi delegada acima)
    const usePagarme = pagarmeIntegration?.is_active && pagarmeIntegration?.api_key;
    const useMercadoPago = !usePagarme && effectiveMpAccessToken;

    // Defesa em profundidade: aplica restrição de método conforme flags do gateway escolhido
    if (usePagarme) {
      const e = enforcePaymentMethod(pagarmeIntegration!.enable_pix, pagarmeIntegration!.enable_credit_card, "pagarme");
      if (!e.ok) return new Response(JSON.stringify({ success: false, error: e.error }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    } else if (useMercadoPago) {
      const e = enforcePaymentMethod(mpIntegration!.enable_pix, mpIntegration!.enable_credit_card, "mercado_pago");
      if (!e.ok) return new Response(JSON.stringify({ success: false, error: e.error }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    if (!usePagarme && !useMercadoPago) {
      return missingPaymentProviderResponse({ ...corsHeaders, "Content-Type": "application/json" });
    }

    // Referência que vai para o Mercado Pago (o aviso de pagamento usa para achar loja e pedidos)
    // Reutilizar orderIds já declarado na linha 185
    const externalReference = `tenant:${payload.tenant_id};orders:${orderIds.join(",")}`;

    // ===== Seção: Pagar.me =====
    // ==== PAGAR.ME ====
    if (usePagarme) {
      console.log("[create-payment] Using Pagar.me for tenant:", payload.tenant_id);
      
      // Pagar.me não aceita itens com valor 0 — filtrar brindes/gratuitos
      // Itens com o desconto já repartido pelo servidor; a soma bate no centavo com o total dos pedidos (fase 1).
      const items = cobranca.produtos.map((l) => ({
        code: l.codigo || `PROD-${Date.now()}`,
        description: l.nome,
        quantity: l.qtd,
        amount: l.centavos, // Pagar.me usa centavos
      }));
      if (cobranca.freteCentavos > 0) {
        items.push({ code: "FRETE", description: "Frete", quantity: 1, amount: cobranca.freteCentavos });
      }

      const totalAmount = items.reduce((sum, item) => sum + (item.amount * item.quantity), 0);

      const now = new Date();
      const boletoDueAt = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString();

      // Confere o CPF (todos os números iguais ou dígitos verificadores errados = inválido)
      // Validar CPF antes de enviar ao Pagar.me
      const cpfDigits = (payload.customerData.cpf || "").replace(/\D/g, "");
      if (cpfDigits && cpfDigits.length === 11) {
        // Validação algorítmica do CPF
        const allSame = cpfDigits.split("").every((d: string) => d === cpfDigits[0]);
        if (allSame) {
          return new Response(JSON.stringify({ error: "CPF inválido. Verifique o número informado." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        let sum = 0;
        for (let i = 0; i < 9; i++) sum += parseInt(cpfDigits[i]) * (10 - i);
        let d1 = 11 - (sum % 11);
        if (d1 >= 10) d1 = 0;
        if (d1 !== parseInt(cpfDigits[9])) {
          return new Response(JSON.stringify({ error: "CPF inválido. Verifique o número informado." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        sum = 0;
        for (let i = 0; i < 10; i++) sum += parseInt(cpfDigits[i]) * (11 - i);
        let d2 = 11 - (sum % 11);
        if (d2 >= 10) d2 = 0;
        if (d2 !== parseInt(cpfDigits[10])) {
          return new Response(JSON.stringify({ error: "CPF inválido. Verifique o número informado." }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      } else if (cpfDigits && cpfDigits.length !== 11) {
        return new Response(JSON.stringify({ error: "CPF deve ter 11 dígitos." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const validCpf = (cpfDigits && cpfDigits.length === 11) ? cpfDigits : "";

      // API de Checkout (payment_method: "checkout" dentro de /orders) foi
      // descontinuada pela Pagar.me em 11/09/2026 — não cria mais links novos.
      // Migrado para o endpoint oficial de substituição: POST /paymentlinks
      // (docs.pagar.me/reference/criar-link). customer_settings.customer permite
      // pré-preencher os dados do comprador, preservando a UX anterior.
      const cartLinkItems = items.map((it) => ({
        name: it.description,
        amount: it.amount,
        default_quantity: it.quantity,
      }));

      // order_code tem limite de 52 caracteres na Pagar.me. O externalReference
      // completo ("tenant:UUID;orders:...") estourava esse limite e truncava o
      // order_id no meio (ex: "orders:13458" virava "orders:1") — o webhook de
      // confirmação de pagamento então tentava marcar o pedido #1 como pago em
      // vez do pedido real, e o pedido nunca era marcado como pago de fato.
      // O tenant_id não precisa ir aqui: pagarme-webhook já resolve o tenant via
      // query string (?tenant_id=...) configurada na URL do webhook na Pagar.me.
      const pagarmeOrderCode = `orders:${orderIds.join(",")}`.slice(0, 52);

      // Corpo do link: tipo pedido, expira em 2 horas, 1 pagamento, cartão/boleto/Pix, dados da cliente e itens
      const pagarmeBody: Record<string, any> = {
        type: "order",
        order_code: pagarmeOrderCode,
        expires_in: 120, // minutos (equivalente aos 7200s/2h usados no link antigo)
        max_paid_sessions: 1,
        payment_settings: {
          accepted_payment_methods: ["credit_card", "boleto", "pix"],
          credit_card_settings: {
            operation_type: "auth_and_capture",
            installments: buildInstallmentsConfig(
              totalAmount,
              pagarmeIntegration.min_installment_value,
              pagarmeIntegration.max_installments_without_interest,
              (pagarmeIntegration as any).max_installments
            ),
          },
          // Pagar.me exige estes objetos quando boleto/pix estão em accepted_payment_methods.
          // due_in (dias), não due_at (data) — a API rejeita due_at combinado com o
          // expires_in do link (erro real: "due_at must not be defined with expires_in").
          boleto_settings: {
            due_in: 3,
            instructions: "Pague até o vencimento para evitar cancelamento automático.",
          },
          pix_settings: {
            expires_in: 3600,
          },
        },
        customer_settings: {
          customer: {
            type: "individual",
            name: payload.customerData.name,
            email: payload.customerData.email || `${payload.customerData.phone}@checkout.local`,
            document: validCpf || undefined,
            document_type: validCpf ? "CPF" : undefined,
            address: {
              country: "BR",
              state: normalizeBrState(payload.addressData.state),
              city: payload.addressData.city,
              zip_code: payload.addressData.cep.replace(/\D/g, ""),
              line_1: `${payload.addressData.number}, ${payload.addressData.street}, ${payload.addressData.neighborhood}`,
              line_2: payload.addressData.complement || undefined,
            },
            phones: {
              mobile_phone: {
                country_code: "55",
                area_code: payload.customerData.phone.slice(0, 2),
                number: payload.customerData.phone.slice(2),
              },
            },
          },
        },
        cart_settings: {
          items: cartLinkItems,
        },
        flow_settings: {
          success_url: paymentReturnUrl(appBaseUrl, { status: "success", tenantSlug: payload.tenant_slug, live: payload.return_to === "live", orderId: orderIds[0] }),
        },
      };

      // Trava método de pagamento (PIX-only ou Cartão-only) conforme escolha do cliente
      applyPaymentMethodLock("pagarme", pagarmeBody, payload.payment_method);

      // Cria o link na Pagar.me (sandbox ou produção) e trata erro de credencial
      const baseUrl = pagarmeIntegration.environment === 'sandbox'
        ? "https://sdx-api.pagar.me/core/v5"
        : "https://api.pagar.me/core/v5";

      const pagarmeRes = await fetch(`${baseUrl}/paymentlinks`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${btoa(pagarmeIntegration.api_key + ":")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(pagarmeBody),
      });

      const pagarmeJson = await pagarmeRes.json();

      if (!pagarmeRes.ok) {
        console.log("[create-payment] Pagar.me error", pagarmeJson);
        const rawMsg = (pagarmeJson?.message || pagarmeJson?.error || "").toString();
        const friendly = rawMsg.includes("Authorization has been denied")
          ? "Credenciais do Pagar.me inválidas (API Key sem permissão). Atualize a chave e tente novamente."
          : "Erro ao criar pagamento Pagar.me";

        return new Response(JSON.stringify({ error: friendly, details: pagarmeJson }), {
          status: pagarmeRes.status || 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Salva o link nos pedidos em segundo plano e devolve o link para a tela
      // Pegar URL do link de pagamento
      const checkoutUrl = pagarmeJson?.url;

      if (checkoutUrl) {
        bg(sb
          .from("orders")
          .update({ payment_link: checkoutUrl })
          .in("id", orderIds));
      }
      lap("pagarme pronto");

      return new Response(
        JSON.stringify({ init_point: checkoutUrl, provider: "pagarme" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // ===== Seção: Mercado Pago =====
    // ==== MERCADO PAGO ====
    console.log("[create-payment] Using Mercado Pago for tenant:", payload.tenant_id);
    
    // Itens com o desconto já repartido pelo servidor; a soma bate no centavo com o total dos pedidos (fase 1).
    // (Antes: preço × proporção arredondado item a item — sobravam centavos; com cupom de 100% + Pix ia valor negativo.)
    const items = cobranca.produtos.map((l) => ({
      title: l.nome,
      quantity: l.qtd,
      unit_price: l.centavos / 100,
      currency_id: "BRL",
    }));
    if (cobranca.freteCentavos > 0) {
      items.push({ title: "Frete", quantity: 1, unit_price: cobranca.freteCentavos / 100, currency_id: "BRL" });
    }

    // Webhook URL for payment notifications (inclui tenant_id para resolver token correto)
    const webhookUrl = `${supabaseUrl}/functions/v1/mp-webhook?tenant_id=${payload.tenant_id}`;

    // Preferência do Mercado Pago: itens, referência, cliente, aviso de pagamento e páginas de volta
    const preferenceBody: Record<string, any> = {
      items,
      external_reference: externalReference,
      payer: {
        name: payload.customerData.name,
        phone: {
          number: payload.customerData.phone,
        },
      },
      notification_url: webhookUrl,
      back_urls: {
        success: paymentReturnUrl(appBaseUrl, { status: "success", tenantSlug: payload.tenant_slug, live: payload.return_to === "live", orderId: orderIds[0] }),
        failure: paymentReturnUrl(appBaseUrl, { status: "failure", tenantSlug: payload.tenant_slug, live: payload.return_to === "live", orderId: orderIds[0] }),
        pending: paymentReturnUrl(appBaseUrl, { status: "pending", tenantSlug: payload.tenant_slug, live: payload.return_to === "live", orderId: orderIds[0] }),
      },
      auto_return: "approved",
    };

    // Se cliente escolheu PIX, validar antes que a conta MP da loja tem PIX habilitado.
    // Sem isso, o MP ignora as exclusões e mostra cartão — cliente paga com desconto PIX
    // indevido. Ver mp-diagnose para inspecionar métodos ativos da conta.
    const normalizedChoice = String(payload.payment_method || "").toLowerCase().trim();
    if (normalizedChoice === "pix") {
      try {
        const pmRes = await fetch("https://api.mercadopago.com/v1/payment_methods", {
          headers: { Authorization: `Bearer ${effectiveMpAccessToken}` },
        });
        if (pmRes.ok) {
          const methods = await pmRes.json();
          const hasPixActive = Array.isArray(methods) && methods.some(
            (m: any) => (m?.id === "pix" || m?.payment_type_id === "bank_transfer") && m?.status === "active",
          );
          if (!hasPixActive) {
            console.log("[create-payment] MP account has no active PIX for tenant:", payload.tenant_id);
            return new Response(
              JSON.stringify({
                success: false,
                error: "PIX não está habilitado na conta Mercado Pago desta loja. Escolha pagar com cartão ou peça à loja para ativar o PIX no painel do Mercado Pago (Configurações → Meios de cobrança).",
              }),
              { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
            );
          }
        } else {
          console.log("[create-payment] Could not verify MP payment_methods, status:", pmRes.status);
        }
      } catch (e) {
        console.log("[create-payment] Error verifying MP payment_methods:", e);
        // Em caso de falha na verificação, segue o fluxo normal (não bloqueia checkout).
      }
    }

    // Trava método de pagamento (PIX-only ou Cartão-only) conforme escolha do cliente
    applyPaymentMethodLock("mercado_pago", preferenceBody, payload.payment_method);


    // Cria a preferência no Mercado Pago com o token da loja
    const mpRes = await fetch("https://api.mercadopago.com/checkout/preferences", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${effectiveMpAccessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(preferenceBody),
    });

    const mpJson = await mpRes.json();
    if (!mpRes.ok) {
      console.log("[create-payment] MP error", mpJson);
      return new Response(JSON.stringify({ error: "Erro ao criar pagamento", details: mpJson }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const initPoint = mpJson?.init_point;
    const sandboxInitPoint = mpJson?.sandbox_init_point;

    // 4) Salvar link de pagamento no(s) pedido(s)
    const paymentLink = initPoint || sandboxInitPoint || null;
    if (paymentLink) {
      bg(sb
        .from("orders")
        .update({ payment_link: paymentLink })
        .in("id", orderIds));
    }
    lap("mercado pago pronto");

    return new Response(
      JSON.stringify({ init_point: initPoint, sandbox_init_point: sandboxInitPoint, provider: "mercado_pago" }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  // Erro inesperado: responde 500
  } catch (e) {
    console.log("[create-payment] Unexpected error", e);
    return new Response(JSON.stringify({ error: "Erro interno" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
