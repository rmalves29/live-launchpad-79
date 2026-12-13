/**
 * zapi-send-item-added — manda à cliente o WhatsApp de "item adicionado ao pedido" (com link/botão para pagar).
 *
 * Quem chama: o gatilho do banco send_whatsapp_on_item_added (quando entra item no carrinho, inclusive
 *   pedidos vindos da live do Instagram/TikTok) e o tique item_added_flush_tick, que manda o acumulado da pausa.
 *
 * Caminho de uma chamada:
 *   1. Confere quem chama (checkInternalCall; hoje em modo observação, só registra).
 *   2. Valida o corpo e responde NA HORA 202 "aceito"; todo o resto roda em segundo plano.
 *   3. Em segundo plano: confere a loja → credenciais (integration_whatsapp) → limite por minuto da loja
 *      → acerta o telefone (na Z-API consulta se o número existe, com e sem o 9º dígito).
 *   4. PAUSA ANTI-BLOQUEIO de 30 min por cliente (função do banco item_added_claim):
 *      "send" = manda agora; "deferred" = guarda o item para sair junto depois. Se o banco não responder,
 *      só manda se a cliente não recebeu "item adicionado" nos últimos 30 min.
 *   5. Monta o resumo do pedido, confere consentimento V2, escolhe o template (Loja da Live, ITEM_ADDED, ou padrão),
 *      põe link de checkout e saudação aleatória.
 *   6. Push primeiro (se mandou push, não manda WhatsApp) → espaçamento mínimo entre mensagens (reserve_send_slot)
 *      → envia pela uazapi ou Z-API (com botão "Pagar Agora" quando ligado) → registra em whatsapp_messages
 *      → marca item_added_message_sent no pedido. Se falhar, libera a pausa (item_added_release).
 *
 * Tabelas: tenants, integration_whatsapp, orders, cart_items, whatsapp_templates, whatsapp_messages, app_settings.
 * Funções do banco: item_added_claim, item_added_release, reserve_send_slot.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { liveTemplateOverride } from "../_shared/live-whatsapp.ts";
import { checkInternalCall, isEnforced } from "../_shared/internal-auth.ts";
import {
  antiBlockDelayLive,
  logAntiBlockDelay,
  addMessageVariation,
  getThrottleDelay,
  checkTenantRateLimit,
  simulateTyping,
} from "../_shared/anti-block-delay.ts";
import {
  sendText as uazSendText,
  sendButton as uazSendButton,
  sendPresenceAvailable,
  runTypingSegments,
  type UazapiConfig,
} from "../_shared/uazapi-api.ts";
import { tryPushBeforeWhatsApp } from "../_shared/push-fallback.ts";
import {
  checkConsent,
  isConsentProtectionEnabled,
  markWaitingReply,
  logSkipped,
} from "../_shared/consent-v2.ts";


// Cabeçalhos CORS (aceita também o cabeçalho x-webhook-secret).
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-webhook-secret",
};

// Endereço base da API da Z-API.
const ZAPI_BASE_URL = "https://api.z-api.io";

// Formato do corpo recebido. source_instance_id / source_connected_phone indicam de qual instância
// Z-API veio o comentário (só são aceitos em chamadas com a chave de serviço).
interface ItemAddedRequest {
  tenant_id: string;
  customer_phone: string;
  product_name: string;
  product_code: string;
  quantity: number;
  unit_price: number;
  original_price?: number;
  order_id?: number;
  cart_id?: number;
  source_instance_id?: string;
  source_connected_phone?: string;
  // Envio acumulado da pausa anti-bloqueio (vem do item_added_flush_tick no banco)
  flush?: boolean;
  consolidated_items?: Array<{ product_name: string; product_code: string; quantity: number; unit_price: number }>;
}

// Pausa anti-bloqueio: depois de uma mensagem de "item adicionado", a cliente fica 30 min sem receber outra;
// o que ela pedir nesse tempo sai junto numa mensagem só quando a pausa acaba (ver migração 20261112180000).
const ITEM_ADDED_COOLDOWN_MINUTES = 30;

/** Chave da cliente para a pausa: DDD + 8 últimos dígitos (não muda com 55 nem com o 9º dígito). */
function phoneKey(value?: string | null): string {
  let d = String(value || "").replace(/\D/g, "");
  if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : d;
}

/** Junta os produtos acumulados na pausa num item só para o template (produto, código, quantidade e valor somados). */
function consolidateItems(items: Array<{ product_name: string; product_code: string; quantity: number; unit_price: number }>) {
  const merged = new Map<string, { product_name: string; product_code: string; quantity: number; unit_price: number }>();
  for (const it of items || []) {
    const key = (it.product_code || "") + "|" + (it.product_name || "");
    const cur = merged.get(key);
    if (cur) cur.quantity += Number(it.quantity) || 0;
    else merged.set(key, { product_name: it.product_name || "Produto", product_code: it.product_code || "", quantity: Number(it.quantity) || 0, unit_price: Number(it.unit_price) || 0 });
  }
  const list = [...merged.values()];
  const totalQty = list.reduce((a, it) => a + it.quantity, 0);
  const totalValue = list.reduce((a, it) => a + it.quantity * it.unit_price, 0);
  return {
    list,
    names: list.map((it) => it.product_name + (it.product_code ? " (" + it.product_code + ")" : "")).join("\n"),
    codes: list.map((it) => it.product_code).filter(Boolean).join(", "),
    totalQty,
    totalValue,
  };
}

// Diz se a chamada veio com a chave de serviço do Supabase (chamada interna confiável).
function hasServiceRoleAuthorization(req: Request): boolean {
  const authHeader = req.headers.get("authorization") || "";
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  return Boolean(supabaseServiceKey && authHeader.includes(supabaseServiceKey.substring(0, 50)));
}

// Deixa só os dígitos.
function normalizeDigits(value?: string | null): string {
  return (value || "").replace(/\D/g, "");
}

// Ajusta o telefone para envio: DDI 55 + DDD válido + 10 ou 11 dígitos. Se for inválido, devolve vazio.
function normalizeBrazilianPhoneForSending(value?: string | null): string {
  let digits = normalizeDigits(value).replace(/^0+/, "");
  if (!digits) return "";
  if (digits.startsWith("55") && digits.length >= 12 && digits.length <= 13) {
    digits = digits.slice(2);
  } else if (digits.length > 11) {
    return "";
  }
  if (digits.length < 10 || digits.length > 11) return "";
  const ddd = Number(digits.slice(0, 2));
  if (Number.isNaN(ddd) || ddd < 11 || ddd > 99) return "";
  return "55" + digits;
}

// Compara dois telefones aceitando com ou sem o 55 na frente.
function phoneMatches(a?: string | null, b?: string | null): boolean {
  const buildVariants = (value?: string | null) => {
    const digits = normalizeDigits(value);
    const variants = new Set<string>();
    if (!digits) return variants;
    variants.add(digits);
    if (digits.startsWith("55") && digits.length > 11) {
      variants.add(digits.slice(2));
    } else if (digits.length <= 11) {
      variants.add("55" + digits);
    }
    return variants;
  };
  const aVariants = buildVariants(a);
  const bVariants = buildVariants(b);
  return [...aVariants].some((variant) => bVariants.has(variant));
}

// Lê a integração WhatsApp ativa da loja e devolve as credenciais + configurações da mensagem
// (template, botão "Pagar Agora", tempo de confirmação). Devolve null se faltar credencial
// ou um marcador "desligado" se a loja desativou esta mensagem.
async function getCredentials(supabase: any, tenantId: string, sourceInstanceId?: string, sourceConnectedPhone?: string) {
  const { data: integration, error } = await supabase
    .from("integration_whatsapp")
    .select("zapi_instance_id, zapi_token, zapi_client_token, uazapi_url, uazapi_token, connected_phone, is_active, provider, send_item_added_msg, confirmation_timeout_minutes, template_item_added, item_added_button_enabled, item_added_button_label, item_added_button_url")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .maybeSingle();

  if (error || !integration) return null;
  if (integration.send_item_added_msg === false) return { disabled: true };

  const provider = integration.provider || "zapi";
  const commonFields = {
    disabled: false,
    confirmationTimeoutMinutes: integration.confirmation_timeout_minutes || 30,
    templateItemAdded: integration.template_item_added || null,
    buttonEnabled: integration.item_added_button_enabled !== false,
    buttonLabel: (integration.item_added_button_label || "Pagar Agora").toString().slice(0, 20),
    buttonUrl: integration.item_added_button_url || null,
  };

  // uazapi: usa as credenciais da própria loja.
  if (provider === "uazapi") {
    if (!integration.uazapi_url || !integration.uazapi_token) return null;
    return { provider: "uazapi" as const, uaz: { url: integration.uazapi_url, token: integration.uazapi_token } as UazapiConfig, ...commonFields };
  }

  if (!integration.zapi_instance_id || !integration.zapi_token) return null;

  // Z-API: se o comentário chegou por outra instância ativa cujo número é o mesmo da loja, envia por ela.
  let selectedIntegration = integration;
  if (sourceInstanceId && sourceInstanceId !== integration.zapi_instance_id) {
    const { data: sourceIntegration, error: sourceError } = await supabase
      .from("integration_whatsapp")
      .select("zapi_instance_id, zapi_token, zapi_client_token, connected_phone, is_active, provider")
      .eq("provider", "zapi")
      .eq("is_active", true)
      .eq("zapi_instance_id", sourceInstanceId)
      .maybeSingle();

    const sourcePhoneMatchesTenant = phoneMatches(sourceConnectedPhone, integration.connected_phone);
    if (!sourceError && sourceIntegration?.zapi_instance_id && sourceIntegration?.zapi_token && sourcePhoneMatchesTenant) {
      selectedIntegration = { ...integration, zapi_instance_id: sourceIntegration.zapi_instance_id, zapi_token: sourceIntegration.zapi_token, zapi_client_token: sourceIntegration.zapi_client_token };
    }
  }

  return {
    provider: "zapi" as const,
    instanceId: selectedIntegration.zapi_instance_id,
    token: selectedIntegration.zapi_token,
    clientToken: selectedIntegration.zapi_client_token || "",
    ...commonFields,
  };
}

// Formata número como dinheiro brasileiro (R$ 10,00).
function formatBRL(value: number): string {
  return "R$ " + value.toFixed(2).replace(".", ",");
}

// Saudações sorteadas no começo da mensagem, para os textos não ficarem todos iguais (anti-bloqueio).
const RANDOM_GREETINGS = [
  "Olá, tudo bem?",
  "Oi, tudo bem?",
  "Oi! Como você está?",
  "Olá! Como você está?",
  "Oi! Tudo certo por aí?",
  "Olá! Tudo certo?",
  "Oi! Espero que esteja bem.",
  "Olá! Espero que esteja tudo bem.",
  "Oi! Passando rapidinho...",
  "Olá! Passando para te avisar uma novidade.",
  "Oi! Tenho uma informação que pode te interessar.",
];

// Sorteia uma das saudações.
function pickRandomGreeting(): string {
  return RANDOM_GREETINGS[Math.floor(Math.random() * RANDOM_GREETINGS.length)];
}

// Coloca a saudação sorteada antes do texto.
function prependGreeting(message: string): string {
  return pickRandomGreeting() + "\n\n" + message;
}

// Monta o resumo do pedido para o template: lista de itens do carrinho (cart_items), total e número do pedido.
// Acha o pedido pelo id ou pelo carrinho; se não houver carrinho, usa só o item atual.
async function loadOrderContext(
  supabase: any,
  tenantId: string,
  orderId?: number | null,
  cartId?: number | null,
  currentItem?: Pick<ItemAddedRequest, "product_name" | "product_code" | "quantity" | "unit_price">,
): Promise<{ itensPedido: string; totalPedido: string; numeroPedido: string }> {
  if (!orderId && !cartId && !currentItem) return { itensPedido: "", totalPedido: "", numeroPedido: "" };

  let order: { id: number; cart_id: number | null } | null = null;
  if (orderId) {
    const { data } = await supabase.from("orders").select("id, cart_id").eq("id", orderId).eq("tenant_id", tenantId).maybeSingle();
    order = data;
  }

  const resolvedCartId = cartId || order?.cart_id || null;
  if (!order && resolvedCartId) {
    const { data } = await supabase.from("orders").select("id, cart_id").eq("cart_id", resolvedCartId).eq("tenant_id", tenantId).order("id", { ascending: false }).limit(1).maybeSingle();
    order = data;
  }

  const finalCartId = resolvedCartId || order?.cart_id || null;
  let itensPedido = "";
  let totalPedido = "";

  if (finalCartId) {
    const { data: items } = await supabase.from("cart_items").select("qty, unit_price, product_name, product_code, products:product_id(name, code)").eq("cart_id", finalCartId);
    const visibleItems = Array.isArray(items) ? items : [];
    const merged = new Map<string, { name: string; code: string; qty: number; price: number }>();
    for (const it of visibleItems) {
      const name = it.product_name || it.products?.name || "Produto";
      const code = it.product_code || it.products?.code || "";
      const key = code || name;
      merged.set(key, { name, code, qty: Number(it.qty) || 0, price: Number(it.unit_price) || 0 });
    }
    if (currentItem) {
      const code = currentItem.product_code || "";
      const name = currentItem.product_name || "Produto";
      const key = code || name;
      if (!merged.has(key)) merged.set(key, { name, code, qty: Number(currentItem.quantity) || 0, price: Number(currentItem.unit_price) || 0 });
    }
    if (merged.size > 0) {
      let total = 0;
      const lines: string[] = [];
      for (const it of merged.values()) {
        total += it.qty * it.price;
        const codeStr = it.code ? " (" + it.code + ")" : "";
        lines.push("* " + it.name + codeStr + " -- " + it.qty + "x " + formatBRL(it.price));
      }
      itensPedido = lines.join("\n");
      totalPedido = formatBRL(total);
    }
  } else if (currentItem) {
    const codeStr = currentItem.product_code ? " (" + currentItem.product_code + ")" : "";
    itensPedido = "* " + currentItem.product_name + codeStr + " -- " + currentItem.quantity + "x " + formatBRL(Number(currentItem.unit_price) || 0);
    totalPedido = formatBRL((Number(currentItem.quantity) || 0) * (Number(currentItem.unit_price) || 0));
  }

  return { itensPedido, totalPedido, numeroPedido: String(order?.id || orderId || "") };
}

// Texto padrão de "item adicionado" quando a loja não tem template próprio.
function getDefaultTemplateItemAdded(): string {
  return "Item adicionado ao pedido\n\n{{produto}}\nQtd: *{{quantidade}}*\nValor: *R$ {{valor}}*\n\nFinalize seu pedido: {{link_checkout}}\n\nQualquer duvida, estou a disposicao!";
}

// Escolhe o template: primeiro o da Loja da Live (pedido de live), depois o ITEM_ADDED da loja.
// Devolve conteúdo vazio quando não houver nenhum (aí entra o template da integração ou o padrão).
async function getTemplate(supabase: any, tenantId: string, orderId?: number | null) {
  // Pedido da Loja da Live: o lojista pode desligar a mensagem ou trocar o texto (Loja da Live > WhatsApp).
  const live = await liveTemplateOverride(supabase, tenantId, orderId, "ITEM_ADDED");
  if (live.isLive) {
    if (live.disabled) return { disabled: true, content: null };
    if (live.content) return { disabled: false, content: live.content };
  }
  const { data: template } = await supabase.from("whatsapp_templates").select("content, is_active").eq("tenant_id", tenantId).eq("type", "ITEM_ADDED").maybeSingle();
  if (template && template.is_active === false) return { disabled: true, content: null };
  if (template?.content) return { disabled: false, content: template.content };
  return { disabled: false, content: null };
}

// Gera as formas possíveis do telefone (com e sem o 9º dígito) para testar qual existe no WhatsApp.
function buildPhoneCandidates(phone: string): string[] {
  let cleaned = phone.replace(/\D/g, "").replace(/^0+/, "");
  if (cleaned.startsWith("55") && cleaned.length > 11) cleaned = cleaned.slice(2);
  const candidates = new Set<string>();
  if (cleaned.length === 10) {
    const withNinthDigit = cleaned.slice(0, 2) + "9" + cleaned.slice(2);
    candidates.add("55" + withNinthDigit);
    candidates.add("55" + cleaned);
  } else if (cleaned.length === 11 && cleaned[2] === "9") {
    candidates.add("55" + cleaned);
    candidates.add("55" + cleaned.slice(0, 2) + cleaned.slice(3));
  } else {
    candidates.add(cleaned.startsWith("55") ? cleaned : "55" + cleaned);
  }
  return Array.from(candidates);
}

// Pergunta à Z-API qual das formas do telefone existe no WhatsApp e devolve a correta.
// Se nenhuma responder, usa a primeira forma.
async function resolveWhatsAppPhone(baseUrl: string, clientToken: string, phone: string): Promise<string> {
  const candidates = buildPhoneCandidates(phone);
  const headers: Record<string, string> = {};
  if (clientToken) headers["Client-Token"] = clientToken;
  for (const candidate of candidates) {
    try {
      const response = await fetch(baseUrl + "/phone-exists/" + candidate, { headers });
      const text = await response.text();
      if (!response.ok) continue;
      const data = JSON.parse(text);
      const canonicalPhone = (data?.phone || "").replace(/\D/g, "");
      // Se a Z-API "tirar" o 9º dígito de um celular, mantém o número com o 9 (o que a cliente cadastrou).
      if (data?.exists === true) {
        const isBRMobileCandidate = candidate.length === 13 && candidate.startsWith("55") && candidate[4] === "9";
        const canonicalStripsTheNine = isBRMobileCandidate && canonicalPhone.length === 12 && canonicalPhone[4] !== "9";
        if (canonicalStripsTheNine) return candidate;
        return canonicalPhone || candidate;
      }
    } catch (error: any) {
      console.warn("[zapi-send-item-added] phone-exists error for " + candidate + ": " + error?.message);
    }
  }
  return candidates[0];
}

// Troca as variáveis do template pelos dados do item (ou do conjunto de itens acumulados na pausa)
// e apaga as linhas cujas variáveis ficaram vazias (ex.: preço original sem promoção).
// Aceita a variável com chaves duplas ou simples.
function formatMessage(template: string, data: ItemAddedRequest, extras?: { itensPedido?: string; totalPedido?: string; numeroPedido?: string; consolidated?: ReturnType<typeof consolidateItems> | null }): string {
  const cons = extras?.consolidated && extras.consolidated.list.length > 1 ? extras.consolidated : null;
  const unitPrice = cons ? cons.totalValue.toFixed(2) : data.unit_price.toFixed(2);
  const total = cons ? cons.totalValue.toFixed(2) : (data.quantity * data.unit_price).toFixed(2);
  const originalPrice = !cons && data.original_price ? data.original_price.toFixed(2) : "";
  const promoPrice = !cons && data.original_price && data.original_price > data.unit_price ? data.unit_price.toFixed(2) : "";
  const itensPedido = extras?.itensPedido || "";
  const totalPedido = extras?.totalPedido || "";
  const numeroPedido = extras?.numeroPedido || "";
  const v = (name: string) => new RegExp("\\{\\{\\s*" + name + "\\s*\\}\\}|\\{\\s*" + name + "\\s*\\}", "g");
  let result = template
    .replace(v("produto"), cons ? cons.names : data.product_name + (data.product_code ? " (" + data.product_code + ")" : ""))
    .replace(v("quantidade"), String(cons ? cons.totalQty : data.quantity))
    .replace(v("valor"), unitPrice)
    .replace(v("preco"), unitPrice)
    .replace(v("total"), total)
    .replace(v("subtotal"), total)
    .replace(v("codigo"), cons ? cons.codes : data.product_code)
    .replace(v("valor_original"), originalPrice)
    .replace(v("valor_promo"), promoPrice)
    .replace(v("itens_pedido"), itensPedido)
    .replace(v("total_pedido"), totalPedido)
    .replace(v("numero_pedido"), numeroPedido);
  // Remove linhas de variáveis opcionais que ficaram sem valor.
  const hasVar = (line: string, name: string) => new RegExp("\\{\\{\\s*" + name + "\\s*\\}\\}|\\{\\s*" + name + "\\s*\\}").test(line);
  result = result
    .split("\n")
    .filter((line) => {
      if (!originalPrice && hasVar(line, "valor_original")) return false;
      if (!promoPrice && hasVar(line, "valor_promo")) return false;
      if (!numeroPedido && hasVar(line, "numero_pedido")) return false;
      if (!itensPedido && hasVar(line, "itens_pedido")) return false;
      if (!totalPedido && hasVar(line, "total_pedido")) return false;
      return true;
    })
    .join("\n");
  return result;
}

// Monta o link do checkout da loja: endereço público (app_settings) + slug da loja.
async function getCheckoutUrl(supabase: any, tenantId: string, phone: string): Promise<string> {
  const { data: tenant } = await supabase.from("tenants").select("slug").eq("id", tenantId).maybeSingle();
  const { data: settings } = await supabase.from("app_settings").select("public_base_url").limit(1).maybeSingle();
  const baseUrl = settings?.public_base_url || "https://live-launchpad-79.lovable.app";
  const slug = tenant?.slug || tenantId;
  return baseUrl + "/t/" + slug + "/checkout";
}

// Valida o corpo: loja, telefone, nome do produto (até 2000 caracteres) e telefone brasileiro válido.
function validateRequest(body: any): body is ItemAddedRequest {
  if (!body || typeof body !== "object") return false;
  if (!body.tenant_id || typeof body.tenant_id !== "string") return false;
  if (!body.customer_phone || typeof body.customer_phone !== "string") return false;
  if (!body.product_name || typeof body.product_name !== "string") return false;
  if (body.product_name.length > 2000) return false;
  if (!normalizeBrazilianPhoneForSending(body.customer_phone)) return false;
  return true;
}

// ===== Seção: Entrada da requisição =====
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const timestamp = new Date().toISOString();

  try {
    // P-03 (etapa 4.1): só o sistema deveria chamar esta função. Hoje em MODO OBSERVAÇÃO: registra quem chama
    // (service_role / internal_key / sem_chave) em internal_call_audit e aceita tudo. A trava liga com o secret
    // ITEM_ADDED_ENFORCE_AUTH=true — só depois de o registro mostrar 100% das chamadas identificadas.
    const authClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const gate = await checkInternalCall(req, authClient, {
      fn: "zapi-send-item-added",
      keyName: "item_added",
      serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
      enforce: isEnforced(Deno.env.get("ITEM_ADDED_ENFORCE_AUTH")),
    });
    if (!gate.allowed) {
      return new Response(JSON.stringify({ error: "Nao autorizado" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Lê e valida o corpo.
    const body = await req.json();
    if (!validateRequest(body)) {
      return new Response(JSON.stringify({ error: "Dados invalidos ou incompletos" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ===== Seção: Processamento em segundo plano =====
    // Tudo daqui até o fim roda depois de já ter respondido 202 para quem chamou.
    const processInBackground = async () => {
      const { tenant_id, customer_phone, product_name, product_code, quantity, unit_price, original_price, order_id, cart_id } = body;
      // Instância de origem só vale em chamada com a chave de serviço (evita alguém forçar outra instância).
      const source_instance_id = hasServiceRoleAuthorization(req) ? body.source_instance_id : undefined;
      const source_connected_phone = hasServiceRoleAuthorization(req) ? body.source_connected_phone : undefined;

      const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
      const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
      const supabase = createClient(supabaseUrl, supabaseKey);

      // Confere a loja, as credenciais e o limite de mensagens por minuto.
      const { data: tenant, error: tenantError } = await supabase.from("tenants").select("id").eq("id", tenant_id).maybeSingle();
      if (tenantError || !tenant) return;

      const credentials = await getCredentials(supabase, tenant_id, source_instance_id, source_connected_phone);
      if (!credentials) return;
      if (credentials.disabled) return;

      if (!checkTenantRateLimit(tenant_id)) return;

      // Telefone final: na Z-API confere qual forma existe no WhatsApp; na uazapi só ajusta o formato.
      // Telefone inválido na uazapi grava uma falha no histórico e para.
      const provider = credentials.provider;
      let formattedPhone: string;

      if (provider === "zapi") {
        const baseUrl = ZAPI_BASE_URL + "/instances/" + (credentials as any).instanceId + "/token/" + (credentials as any).token;
        formattedPhone = await resolveWhatsAppPhone(baseUrl, (credentials as any).clientToken, customer_phone);
      } else {
        formattedPhone = normalizeBrazilianPhoneForSending(customer_phone);
        if (!formattedPhone) {
          console.error("[zapi-send-item-added] Telefone inválido para uazapi:", customer_phone);
          await supabase.from("whatsapp_messages").insert({ tenant_id, phone: normalizeDigits(customer_phone), message: "[FALHA - telefone inválido] " + product_name + " (" + product_code + ")", type: "item_added", product_name: product_name.substring(0, 100), sent_at: new Date().toISOString(), order_id: order_id || null, delivery_status: "FAILED" });
          return;
        }
      }

      // ===== PAUSA ANTI-BLOQUEIO (30 min por cliente) =====
      // Envio acumulado (flush): monta um item só com tudo que foi pedido durante a pausa.
      const isFlush = body.flush === true && Array.isArray(body.consolidated_items) && body.consolidated_items.length > 0;
      const pKey = phoneKey(customer_phone);
      let consolidated: ReturnType<typeof consolidateItems> | null = null;
      if (isFlush) {
        // Pedido pago ou cancelado durante a pausa: não manda "item adicionado" atrasado.
        if (order_id) {
          const { data: ord } = await supabase.from("orders").select("is_paid, is_cancelled").eq("id", order_id).eq("tenant_id", tenant_id).maybeSingle();
          if (ord?.is_paid || ord?.is_cancelled) {
            await supabase.from("whatsapp_messages").insert({ tenant_id, phone: formattedPhone, message: "[PAUSA] Mensagem acumulada descartada: pedido já " + (ord.is_paid ? "pago" : "cancelado"), type: "system_log", sent_at: new Date().toISOString(), order_id, delivery_status: "SKIPPED" });
            return;
          }
        }
        consolidated = consolidateItems(body.consolidated_items!);
      } else if (pKey) {
        // A pausa é a proteção do chip: tenta o banco até 3 vezes antes de decidir.
        let decision: string | null = null;
        let claimError = "";
        for (let attempt = 1; attempt <= 3 && !decision; attempt++) {
          try {
            const { data, error } = await supabase.rpc("item_added_claim", {
              p_tenant_id: tenant_id,
              p_phone_key: pKey,
              p_cooldown_minutes: ITEM_ADDED_COOLDOWN_MINUTES,
              p_item: { product_name, product_code, quantity: Number(quantity) || 1, unit_price: Number(unit_price) || 0 },
              p_body: { tenant_id, customer_phone, product_name, product_code, quantity, unit_price, order_id: order_id || null, cart_id: cart_id || null },
            });
            if (!error && (data === "send" || data === "deferred")) decision = data;
            else claimError = error?.message || "resposta inesperada: " + JSON.stringify(data);
          } catch (e: any) {
            claimError = e?.message || String(e);
          }
          if (!decision && attempt < 3) await new Promise((r) => setTimeout(r, attempt * 400));
        }
        if (decision === "deferred") {
          console.log("[zapi-send-item-added] PAUSA: acumulado para", formattedPhone, "|", product_code);
          await supabase.from("whatsapp_messages").insert({ tenant_id, phone: formattedPhone, message: "[PAUSA 30min] Item acumulado para a próxima mensagem: " + product_name + (product_code ? " (" + product_code + ")" : ""), type: "system_log", product_name: product_name.substring(0, 100), sent_at: new Date().toISOString(), order_id: order_id || null, delivery_status: "DEFERRED" });
          return;
        }
        if (!decision) {
          // Banco não respondeu a pausa: só manda se a cliente não recebeu "item adicionado" nos últimos 30 min.
          // Sem conseguir conferir nem isso, não manda (protege o chip; o item continua no pedido).
          console.warn("[zapi-send-item-added] item_added_claim falhou 3x:", claimError);
          const since = new Date(Date.now() - ITEM_ADDED_COOLDOWN_MINUTES * 60_000).toISOString();
          const { data: recent, error: recentError } = await supabase.from("whatsapp_messages")
            .select("id").eq("tenant_id", tenant_id).eq("phone", formattedPhone).eq("type", "item_added")
            .in("delivery_status", ["SENT", "PUSH_SENT"]).gte("sent_at", since).limit(1);
          if (recentError || (recent && recent.length > 0)) {
            const why = recentError ? "sem resposta do banco" : "cliente já recebeu mensagem nos últimos 30 min";
            console.warn("[zapi-send-item-added] PAUSA sem banco: não enviado (" + why + ") |", formattedPhone, "|", product_code);
            await supabase.from("whatsapp_messages").insert({ tenant_id, phone: formattedPhone, message: "[PAUSA] Banco não respondeu a pausa; não enviado (" + why + "): " + product_name + (product_code ? " (" + product_code + ")" : ""), type: "system_log", product_name: product_name.substring(0, 100), sent_at: new Date().toISOString(), order_id: order_id || null, delivery_status: "SKIPPED" });
            return;
          }
        }
      }
      // Libera a pausa da cliente quando a mensagem acabou não saindo (para não segurar a próxima à toa).
      const releasePause = async () => {
        if (!isFlush && pKey) { try { await supabase.rpc("item_added_release", { p_tenant_id: tenant_id, p_phone_key: pKey }); } catch (_) { /* ignora */ } }
      };

      // ===== Seção: Montagem da mensagem =====
      const orderCtx = await loadOrderContext(supabase, tenant_id, order_id, cart_id, { product_name, product_code, quantity, unit_price });

      // CONSENT V2: template único; se protegido, bloqueia em waiting_reply/blocked
      // e marca waiting_reply (20min) após enviar quando o cliente não está ativo.
      const consentEnabled = await isConsentProtectionEnabled(supabase, tenant_id);
      let markWaitingAfterSend = false;

      if (consentEnabled) {
        const consent = await checkConsent(supabase, tenant_id, formattedPhone);
        if (!consent.allow) {
          await logSkipped(supabase, tenant_id, formattedPhone, "item_added", consent.reason, product_name + " (" + product_code + ")");
          console.log("[zapi-send-item-added] SKIPPED por consentimento (" + consent.reason + "):", formattedPhone);
          await releasePause();
          return;
        }
        markWaitingAfterSend = consent.state !== "active";
      }

      // Template desligado: não envia e libera a pausa.
      const templateResult = await getTemplate(supabase, tenant_id, order_id);
      if (templateResult.disabled) {
        console.log("[zapi-send-item-added] SKIPPED: template ITEM_ADDED está desativado para o tenant", tenant_id);
        await releasePause();
        return;
      }

      // Texto final: template + variáveis + link de checkout + pequena variação + saudação no começo.
      const checkoutUrl = await getCheckoutUrl(supabase, tenant_id, formattedPhone);
      const template = templateResult.content || (credentials as any).templateItemAdded || getDefaultTemplateItemAdded();
      const baseMessage = formatMessage(template, body, { ...orderCtx, consolidated }).replace(/\{\{\s*link_checkout\s*\}\}|\{\s*link_checkout\s*\}/g, checkoutUrl).replace(/\{\{\s*checkout_url\s*\}\}|\{\s*checkout_url\s*\}/g, checkoutUrl);
      const message = prependGreeting(addMessageVariation(baseMessage, false));
      // Botão "Pagar Agora": usa o link configurado ou, se não houver, o do checkout.
      let useButton = false;
      let resolvedButtonUrl: string | null = null;
      if ((credentials as any).buttonEnabled) {
        useButton = true;
        resolvedButtonUrl = ((credentials as any).buttonUrl && (credentials as any).buttonUrl.trim()) ? (credentials as any).buttonUrl.trim() : checkoutUrl;
      }

      // Push-first: se cliente tiver assinatura ativa e template habilitado, envia push e SUPRIME o WhatsApp
      const pushSent = await tryPushBeforeWhatsApp({
        tenantId: tenant_id,
        templateType: "cart_item_added",
        customerPhone: customer_phone,
        vars: {
          produto: consolidated && consolidated.list.length > 1 ? consolidated.names : product_name + (product_code ? " (" + product_code + ")" : ""),
          codigo: consolidated && consolidated.list.length > 1 ? consolidated.codes : product_code || "",
          quantidade: String(consolidated && consolidated.list.length > 1 ? consolidated.totalQty : quantity ?? ""),
          preco: "R$ " + (consolidated && consolidated.list.length > 1 ? consolidated.totalValue : Number(unit_price) || 0).toFixed(2).replace(".", ","),
          numero_pedido: orderCtx?.numeroPedido || String(order_id || ""),
          itens_pedido: orderCtx?.itensPedido || "",
          total_pedido: orderCtx?.totalPedido || "",
          link_checkout: checkoutUrl,
        },
      });
      if (pushSent) {
        if (order_id) await supabase.from("orders").update({ item_added_message_sent: true }).eq("id", order_id);
        await supabase.from("whatsapp_messages").insert({ tenant_id, phone: formattedPhone, message: "[PUSH] " + message.substring(0, 480), type: "item_added", product_name: product_name.substring(0, 100), sent_at: new Date().toISOString(), order_id: order_id || null, delivery_status: "PUSH_SENT" });
        return;
      }

      // ===== Seção: Esperas anti-bloqueio =====
      // Se o mesmo telefone recebeu mensagem há pouco, espera alguns segundos.
      const throttleDelay = await getThrottleDelay(formattedPhone);
      if (throttleDelay > 0) console.log("[zapi-send-item-added] Throttle delay: " + (throttleDelay / 1000).toFixed(1) + "s");

      // Espaçamento mínimo entre mensagens do MESMO template (item_added), reservado
      // atomicamente no banco — evita rajadas quase simultâneas quando o cliente
      // adiciona vários itens seguidos, sem atrasar outros templates (ex: pedido pago).
      try {
        const { data: slotAt } = await supabase.rpc("reserve_send_slot", {
          p_tenant_id: tenant_id,
          p_template_type: "item_added",
          p_min_gap_seconds: 6,
        });
        if (slotAt) {
          const waitMs = Math.max(0, new Date(slotAt).getTime() - Date.now());
          if (waitMs > 0) {
            console.log("[zapi-send-item-added] Fila item_added do tenant: aguardando " + (waitMs / 1000).toFixed(1) + "s");
            await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, 30000)));
          }
        }
      } catch (slotError: any) {
        console.warn("[zapi-send-item-added] reserve_send_slot falhou (enviando sem espaçamento):", slotError?.message);
      }

      // ===== Seção: Envio pelo WhatsApp =====
      let sendOk = false;
      let zapiMessageId: string | null = null;

      if (provider === "uazapi") {
        // uazapi: mostra "online" e "digitando", envia com botão; se o botão falhar, manda texto com o link.
        const uaz = (credentials as any).uaz as UazapiConfig;
        await sendPresenceAvailable(uaz, formattedPhone);
        await runTypingSegments(uaz, formattedPhone, message.length);

        const shouldUseButton = useButton && resolvedButtonUrl;
        let result = shouldUseButton
          ? await uazSendButton(uaz, formattedPhone, message, (credentials as any).buttonLabel || "Pagar Agora", resolvedButtonUrl!)
          : await uazSendText(uaz, formattedPhone, message);
        if (shouldUseButton && !result.success) {
          console.warn("[zapi-send-item-added] uazapi sendButton falhou; tentando fallback texto+link:", result.error);
          const fallbackMessage = message.includes(resolvedButtonUrl!) ? message : `${message}\n\n🔗 ${resolvedButtonUrl}`;
          result = await uazSendText(uaz, formattedPhone, fallbackMessage);
        }
        sendOk = result.success;
        zapiMessageId = result.messageId || null;
        if (!sendOk) {
          console.error(`[zapi-send-item-added] uazapi ${shouldUseButton ? "sendButton" : "sendText"} falhou:`, result.error);
        } else {
          console.log(`[zapi-send-item-added] uazapi ${shouldUseButton ? "sendButton" : "sendText"} OK | phone:`, formattedPhone, "| msgId:", zapiMessageId);
        }
      } else {


        // Z-API: simula digitação, aplica a pausa anti-bloqueio e envia com botão (send-button-actions) ou texto.
        const { instanceId, token, clientToken } = credentials as any;
        const baseUrl = ZAPI_BASE_URL + "/instances/" + instanceId + "/token/" + token;

        await simulateTyping(instanceId, token, clientToken, formattedPhone, message.length, true);
        const delayMs = await antiBlockDelayLive();
        logAntiBlockDelay("zapi-send-item-added", delayMs);

        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (clientToken) headers["Client-Token"] = clientToken;

        const shouldUseButton = useButton && resolvedButtonUrl;
        const targetUrl = shouldUseButton ? baseUrl + "/send-button-actions" : baseUrl + "/send-text";
        const requestBody: Record<string, unknown> = shouldUseButton
          ? { phone: formattedPhone, message, buttonActions: [{ id: "1", type: "URL", url: resolvedButtonUrl, label: (credentials as any).buttonLabel || "Pagar Agora" }] }
          : { phone: formattedPhone, message };

        const response = await fetch(targetUrl, { method: "POST", headers, body: JSON.stringify(requestBody) });
        const responseText = await response.text();
        sendOk = response.ok;
        try {
          const responseJson = JSON.parse(responseText);
          zapiMessageId = responseJson.messageId || responseJson.id || null;
        } catch (e) { console.warn("[zapi-send-item-added] erro ignorado:", (e as any)?.message ?? e); }
      }

      // ===== Seção: Depois do envio =====
      // Consentimento: se a cliente não estava "ativa", fica marcada aguardando resposta (20 min).
      if (sendOk && markWaitingAfterSend) {
        await markWaitingReply(supabase, tenant_id, formattedPhone);
        console.log("[zapi-send-item-added] Consent: waiting_reply (20min) marcado para", formattedPhone);
      }

      // Registra no histórico, marca o pedido como avisado e, se falhou, libera a pausa.
      await supabase.from("whatsapp_messages").insert({ tenant_id, phone: formattedPhone, message: message.substring(0, 500), type: "item_added", product_name: product_name.substring(0, 100), sent_at: new Date().toISOString(), order_id: order_id || null, zapi_message_id: zapiMessageId, delivery_status: sendOk ? "SENT" : "FAILED" });

      if (order_id && sendOk) {
        await supabase.from("orders").update({ item_added_message_sent: true }).eq("id", order_id);
      }
      if (!sendOk) await releasePause();
    };

    // Mantém a função viva até terminar o segundo plano e já responde 202 (aceito) para quem chamou.
    const edgeRuntime = (globalThis as any).EdgeRuntime;
    const bgTask = processInBackground().catch((err: any) => {
      console.error("[zapi-send-item-added] Background task error:", err?.message || err);
    });
    if (edgeRuntime?.waitUntil) edgeRuntime.waitUntil(bgTask);

    return new Response(JSON.stringify({ accepted: true, background: true }), { status: 202, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (error: any) {
    console.error("[zapi-send-item-added] Error:", error.message);
    return new Response(JSON.stringify({ error: error.message, sent: false }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
