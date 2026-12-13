// Olist ERP (API v3): envia pedidos pagos do Cartzy para a Olist, emite a nota fiscal e traz o rastreio de volta.
// Ações:
//   settings        lê as chaves de envio da empresa (usuário da empresa ou super admin).
//   save_settings   grava as chaves (send_orders, auto_send, issue_invoice, invoice_model, sync_tracking, order_situacao).
//   send_order      envia UM pedido (order_id). Reenvio só se ainda não tiver olist_order_id.
//   send_pending    envia os pedidos pagos pendentes da empresa (até 15 por chamada).
//   invoice         gera e emite a nota de UM pedido já enviado.
//   sync_tracking   confere o rastreio dos pedidos enviados da empresa.
//   auto_sweep      (só service role / agendamento) faz o envio automático, a nota e o rastreio de todas as empresas que ligaram.
// Segurança: nada vai à Olist se send_orders estiver desligado; o automático ainda exige auto_send. Pedido nunca é enviado duas vezes:
// reserva (processing) antes de enviar e confere na Olist pelo número do pedido do e-commerce.
//   Outras ações: shipping_options (formas de envio do Tiny + fretes já usados), payment_options (formas de recebimento),
//   status (contadores de pendentes/enviados/erros) e resend_order (cancela o pedido antigo na Olist e envia de novo).
// Quem chama: a tela Integrações > Olist ERP (com tenant_id) e o agendamento (cron) na ação auto_sweep.
// Tabelas: integration_olist (configuração), orders (status do envio/nota/rastreio), cart_items, customers, products,
// custom_shipping_options. API da Olist sempre pela função compartilhada olistRequest (_shared/olist.ts).
// deno-lint-ignore-file no-explicit-any
import { createClient } from "npm:@supabase/supabase-js@2";
import { authorizeTenantCaller, guardResponse } from "../_shared/auth-guard.ts";
import { erpCanConfirmPostage } from "../_shared/postage-confirmation.ts";
import { olistRequest, olistErrorMessage } from "../_shared/olist.ts";
import {
  addressDiffers, buildParcelas, cleanPayMap, cleanShipMap, formaRecebimentoFor, freightKey, parseFreightNote, pickCorreiosPacSedex, pickTransportador, serviceName, totalsAdjust,
} from "../_shared/olist-map.ts";
import { linkOrCreateOlistProduct, loadTinyShipping } from "../_shared/olist-push.ts";

/** Cabeçalhos CORS liberados para qualquer origem. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
/** Monta resposta JSON com CORS. */
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// Pequenos ajudantes: número seguro, texto limpo, só dígitos e pausa (ms)
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const norm = (v: unknown) => String(v ?? "").trim();
const digits = (v: unknown) => norm(v).replace(/\D/g, "");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Máximo de tentativas de envio automático por pedido antes de desistir. */
const MAX_ATTEMPTS = 5;
/** Texto do marcador aplicado em todo pedido enviado à Olist. */
export const OLIST_ORDER_TAG = "Pedido Cartzy";
// Lojas em que a transportadora vai sempre como Correios PAC/SEDEX (pedido do Rafael, 03/12/2026): Francisca Joias.
const PAC_SEDEX_TENANTS = new Set(["9a5e66ab-bf83-4ef8-ba8b-cc21109755f6"]);
/** Colunas de configuração lidas de integration_olist. */
const SETTINGS_COLS = "is_active, status, deposit_id, send_orders, auto_send, order_situacao, issue_invoice, invoice_model, sync_tracking, send_from, shipping_map, shipping_default, shipping_catalog, payment_map, update_contacts, auto_create_products";

/** Devolve o e-mail em minúsculas se tiver formato válido; senão texto vazio. */
function validEmail(v: unknown): string {
  const e = norm(v).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : "";
}
/** Devolve a sigla do estado (2 letras maiúsculas) ou texto vazio. */
function uf(v: unknown): string {
  const s = norm(v).toUpperCase();
  return /^[A-Z]{2}$/.test(s) ? s : "";
}
/** Monta a mensagem de erro da Olist (com os detalhes por campo), limitada a 400 letras. */
const errText = (r: { status: number; data: any }, what: string) => {
  const det = Array.isArray(r.data?.detalhes) ? r.data.detalhes.map((d: any) => d?.mensagem || d?.campo).filter(Boolean).join("; ") : "";
  const msg = olistErrorMessage(r.status, r.data, what);
  return (det ? `${msg} (${det})` : msg).slice(0, 400);
};

/** Lê a configuração da integração Olist da loja. */
async function loadSettings(supabase: any, tenantId: string) {
  const { data } = await supabase.from("integration_olist").select(SETTINGS_COLS).eq("tenant_id", tenantId).maybeSingle();
  return data as any;
}

// ===== Seção: Cliente (contato) na Olist =====
// ---- contato (cliente) na Olist: acha pelo CPF/CNPJ, senão cria ----
/** Monta o endereço do contato a partir do pedido (ou, na falta, do cadastro do cliente). */
function contactAddress(order: any, customer: any) {
  return {
    endereco: norm(order.customer_street || customer?.street),
    numero: norm(order.customer_number || customer?.number) || "S/N",
    complemento: norm(order.customer_complement || customer?.complement),
    bairro: norm(order.customer_neighborhood || customer?.neighborhood),
    municipio: norm(order.customer_city || customer?.city),
    cep: digits(order.customer_cep || customer?.cep),
    uf: uf(order.customer_state || customer?.state),
  };
}

// Cliente que já existe no Tiny: com "atualizar endereço" ligado, confere e corrige o endereço (igual ao Bling).
// Falha aqui não trava o pedido: o endereço de entrega do pedido já vai certo.
async function maybeUpdateContact(supabase: any, tenantId: string, contactId: number, order: any, customer: any, cfg: any) {
  if (!cfg?.update_contacts) return;
  try {
    const want = contactAddress(order, customer);
    const cur = await olistRequest(supabase, tenantId, "GET", `/contatos/${contactId}`);
    if (!cur.ok || !addressDiffers(cur.data, want)) return;
    const r = await olistRequest(supabase, tenantId, "PUT", `/contatos/${contactId}`, { endereco: { ...(cur.data?.endereco || {}), ...want } });
    if (!r.ok) console.warn("[olist-orders] endereço do contato não atualizado:", contactId, r.status);
  } catch (e) {
    console.warn("[olist-orders] endereço do contato:", (e as Error).message);
  }
}

/**
 * Garante que o cliente exista como contato na Olist e devolve o id dele.
 * Ordem: id já salvo no cliente; busca pelo CPF/CNPJ; ou cria um contato novo. Salva o id em customers.
 */
async function ensureContact(supabase: any, tenantId: string, order: any, customer: any, cfg?: any): Promise<{ id?: number; error?: string }> {
  if (customer?.olist_contact_id) {
    await maybeUpdateContact(supabase, tenantId, Number(customer.olist_contact_id), order, customer, cfg);
    return { id: Number(customer.olist_contact_id) };
  }
  const doc = digits(customer?.cpf);
  const validDoc = doc.length === 11 || doc.length === 14 ? doc : "";
  if (validDoc) {
    const f = await olistRequest(supabase, tenantId, "GET", `/contatos?cpfCnpj=${validDoc}&limit=1`);
    const found = f.ok ? (f.data?.itens || [])[0] : null;
    if (found?.id) {
      if (customer?.id) await supabase.from("customers").update({ olist_contact_id: found.id }).eq("id", customer.id);
      await maybeUpdateContact(supabase, tenantId, Number(found.id), order, customer, cfg);
      return { id: Number(found.id) };
    }
  }
  // Não achou: cria o contato com nome, documento, telefone, e-mail e endereço
  const phone = digits(order.customer_phone || customer?.phone);
  const body: any = {
    nome: norm(order.customer_name || customer?.name) || "Cliente",
    situacao: "A",
    tipoPessoa: validDoc.length === 14 ? "J" : "F",
    ...(validDoc ? { cpfCnpj: validDoc } : {}),
    ...(phone ? { celular: phone, telefone: phone } : {}),
    ...(validEmail(customer?.email) ? { email: validEmail(customer?.email) } : {}),
    endereco: contactAddress(order, customer),
  };
  const c = await olistRequest(supabase, tenantId, "POST", "/contatos", body);
  if (!c.ok || !c.data?.id) return { error: errText(c, "o cadastro do cliente") };
  if (customer?.id) await supabase.from("customers").update({ olist_contact_id: c.data.id }).eq("id", customer.id);
  return { id: Number(c.data.id) };
}

// ===== Seção: Produtos =====
// ---- id do produto na Olist: vínculo salvo, senão procura pelo código ERP ----
/** Devolve o id do produto na Olist (vínculo salvo ou busca pelo código ERP, salvando o vínculo). 0 se não achar. */
async function resolveProductId(supabase: any, tenantId: string, item: any): Promise<number> {
  const linked = num(item.products?.olist_product_id);
  if (linked) return linked;
  const code = norm(item.products?.sku_erp || item.products?.code || item.product_code);
  if (!code) return 0;
  const r = await olistRequest(supabase, tenantId, "GET", `/produtos?codigo=${encodeURIComponent(code)}&limit=1`);
  const id = num((r.data?.itens || [])[0]?.id);
  if (id && item.product_id) await supabase.from("products").update({ olist_product_id: id }).eq("id", item.product_id).eq("tenant_id", tenantId);
  return id;
}

/** Marca o pedido com erro de envio à Olist (mensagem, número de tentativas e horário). */
async function markError(supabase: any, tenantId: string, orderId: number, message: string, attempts: number) {
  await supabase.from("orders").update({
    olist_sync_status: "error",
    olist_sync_error: message.slice(0, 500),
    olist_attempts: attempts,
    olist_last_attempt_at: new Date().toISOString(),
  }).eq("id", orderId).eq("tenant_id", tenantId);
}

// ===== Seção: Envio do pedido =====
/** Resultado do envio de um pedido. */
type SendResult = { ok: boolean; skipped?: boolean; reason?: string; olist_order_id?: number; error?: string };

/**
 * Envia UM pedido pago à Olist: reserva o pedido, junta itens, produtos e cliente, calcula totais,
 * transportadora e pagamento, cria o pedido na Olist e aplica o marcador. Grava o resultado em orders.
 */
async function sendOrder(supabase: any, tenantId: string, orderId: number, cfg: any): Promise<SendResult> {
  // Confere se o pedido existe, ainda não foi enviado, está pago e não cancelado
  const { data: order } = await supabase.from("orders").select("*").eq("id", orderId).eq("tenant_id", tenantId).maybeSingle();
  if (!order) return { ok: false, error: "Pedido não encontrado" };
  if (order.olist_order_id) return { ok: true, skipped: true, reason: "ja_enviado", olist_order_id: Number(order.olist_order_id) };
  if (!order.is_paid) return { ok: false, skipped: true, reason: "nao_pago", error: "O pedido ainda não está pago" };
  if (order.is_cancelled) return { ok: false, skipped: true, reason: "cancelado", error: "O pedido está cancelado" };

  // reserva: só um envio por vez por pedido
  const { data: lock } = await supabase.from("orders")
    .update({ olist_sync_status: "processing", olist_last_attempt_at: new Date().toISOString() })
    .eq("id", orderId).eq("tenant_id", tenantId).is("olist_order_id", null)
    .or(`olist_sync_status.is.null,olist_sync_status.eq.error,olist_sync_status.eq.skipped,and(olist_sync_status.eq.processing,olist_last_attempt_at.lt.${new Date(Date.now() - 10 * 60_000).toISOString()})`)
    .select("id");
  if (!lock?.length) return { ok: true, skipped: true, reason: "em_processamento" };
  const attempts = num(order.olist_attempts) + 1;

  try {
    // itens do pedido
    let items: any[] = [];
    if (order.cart_id) {
      const { data } = await supabase.from("cart_items")
        .select("*, products:product_id(code, sku_erp, name, olist_product_id)").eq("cart_id", order.cart_id);
      items = data || [];
    }
    if (!items.length) {
      await supabase.from("orders").update({ olist_sync_status: "skipped", olist_sync_error: "Pedido sem itens", olist_attempts: attempts }).eq("id", orderId);
      return { ok: false, skipped: true, reason: "sem_itens", error: "Pedido sem itens" };
    }

    // já existe na Olist? (evita duplicar se uma tentativa anterior caiu depois de criar)
    const ecom = `${order.unique_order_id || order.id}${num(order.olist_resend_count) > 0 ? `-R${num(order.olist_resend_count)}` : ""}`;
    const dup = await olistRequest(supabase, tenantId, "GET", `/pedidos?numeroPedidoEcommerce=${encodeURIComponent(ecom)}&limit=1`);
    const existing = dup.ok ? (dup.data?.itens || [])[0] : null;
    if (existing?.id) {
      await supabase.from("orders").update({
        olist_order_id: existing.id, olist_order_number: norm(existing.numeroPedido), olist_sync_status: "synced", olist_sync_error: null, olist_attempts: attempts,
      }).eq("id", orderId);
      return { ok: true, olist_order_id: Number(existing.id), reason: "ja_existia_na_olist" };
    }

    // produtos
    const itens: any[] = [];
    const semVinculo: string[] = [];
    const criados: string[] = [];
    for (const it of items) {
      let pid = await resolveProductId(supabase, tenantId, it);
      // sem vínculo: com "cadastrar produto que não existir" ligado, cria no Tiny (produto simples, sem estoque inicial)
      if (!pid && cfg.auto_create_products && it.product_id) {
        const c = await linkOrCreateOlistProduct(supabase, tenantId, Number(it.product_id), true);
        if (c.id) { pid = c.id; if (c.created) criados.push(norm(it.products?.sku_erp || it.products?.code || it.product_code)); }
      }
      if (!pid) { semVinculo.push(norm(it.products?.sku_erp || it.products?.code || it.product_code || it.product_name)); continue; }
      itens.push({ produto: { id: pid, tipo: "P" }, quantidade: num(it.qty) || 1, valorUnitario: num(it.unit_price) });
    }
    if (semVinculo.length) {
      const msg = `Produto(s) sem vínculo com a Olist: ${semVinculo.join(", ")}. ${cfg.auto_create_products ? "Não foi possível cadastrar no Olist." : "Importe, vincule pelo código ERP ou ligue \"cadastrar produto que não existir\"."}`;
      await markError(supabase, tenantId, orderId, msg, attempts);
      return { ok: false, error: msg };
    }

    // cliente
    const phone = digits(order.customer_phone);
    let customer: any = null;
    if (phone) {
      const { data } = await supabase.from("customers").select("*").eq("tenant_id", tenantId)
        .or(`phone.eq.${phone},phone.like.%${phone.slice(-9)}%`).limit(1).maybeSingle();
      customer = data;
    }
    const contact = await ensureContact(supabase, tenantId, order, customer, cfg);
    if (!contact.id) { await markError(supabase, tenantId, orderId, contact.error || "Não foi possível cadastrar o cliente na Olist", attempts); return { ok: false, error: contact.error }; }

    // Frete do pedido (lido da observação com a marcação de frete)
    const frete = parseFreightNote(order.observation);
    // total igual ao pago: desconto (cupom + Pix + acertos) ou outras despesas fecham a diferença
    const itemsTotal = itens.reduce((s, i) => s + num(i.valorUnitario) * num(i.quantidade), 0);
    const paid = num(order.total_amount) > 0 ? num(order.total_amount) : itemsTotal + frete.valor - num(order.coupon_discount);
    const adj = totalsAdjust(itemsTotal, frete.valor, paid);
    // transportador: ligação do painel > mesmo nome do serviço > padrão; frete grátis vai com a modalidade e valor 0
    // Regra (03/12/2026), só nas lojas de PAC_SEDEX_TENANTS: transportadora sempre Correios PAC ou SEDEX.
    // Lista de formas da Olist carregada na hora se ainda não tiver.
    const pacSedex = PAC_SEDEX_TENANTS.has(tenantId);
    let formasOlist: any[] = Array.isArray(cfg.shipping_catalog) ? cfg.shipping_catalog : [];
    if (pacSedex && frete.nome && !formasOlist.length) {
      const t = await loadTinyShipping(supabase, tenantId);
      if (t.formas.length) { formasOlist = t.formas; cfg.shipping_catalog = t.formas; await supabase.from("integration_olist").update({ shipping_catalog: t.formas }).eq("tenant_id", tenantId); }
    }
    const transportador = (pacSedex ? pickCorreiosPacSedex(frete.nome, formasOlist) : null)
      || pickTransportador(order, cleanShipMap(cfg.shipping_map), formasOlist,
        cfg.shipping_default && num(cfg.shipping_default.forma_envio_id) ? { forma_envio_id: num(cfg.shipping_default.forma_envio_id), forma_frete_id: num(cfg.shipping_default.forma_frete_id) || null } : null);
    // pagamento: forma de recebimento escolhida para o meio do pedido, com as parcelas
    const formaId = formaRecebimentoFor(order.payment_method, cleanPayMap(cfg.payment_map));
    const dataPedido = new Date(order.paid_at || order.created_at || Date.now()).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    // Corpo do pedido na Olist
    const payload: any = {
      idContato: contact.id,
      // data no horário de Brasília (em UTC um pedido pago às 22h já caía no dia seguinte)
      data: dataPedido,
      situacao: [0, 3, 4, 1, 7].includes(num(cfg.order_situacao)) ? num(cfg.order_situacao) : 3,
      itens,
      valorFrete: frete.valor,
      ...(adj.desconto > 0 ? { valorDesconto: adj.desconto } : {}),
      ...(adj.outras > 0 ? { valorOutrasDespesas: adj.outras } : {}),
      ...(transportador ? { transportador: { fretePorConta: transportador.fretePorConta, formaEnvio: transportador.formaEnvio, ...(transportador.formaFrete ? { formaFrete: transportador.formaFrete } : {}) } } : {}),
      ...(formaId ? { pagamento: { formaRecebimento: { id: formaId }, parcelas: buildParcelas(paid, order.payment_installments, dataPedido, formaId) } } : {}),
      observacoes: `Pedido Cartzy #${order.id}${order.event_type ? ` (${order.event_type})` : ""}${frete.nome ? ` | Frete: ${frete.nome}` : ""}`,
      ...(criados.length ? { observacoesInternas: `Produto(s) cadastrado(s) pelo Cartzy neste envio: ${criados.join(", ")}` } : {}),
      ecommerce: { numeroPedidoEcommerce: ecom },
      ...(cfg.deposit_id ? { deposito: { id: Number(cfg.deposit_id) } } : {}),
      enderecoEntrega: {
        endereco: norm(order.customer_street || customer?.street),
        enderecoNro: norm(order.customer_number || customer?.number) || "S/N",
        complemento: norm(order.customer_complement || customer?.complement),
        bairro: norm(order.customer_neighborhood || customer?.neighborhood),
        municipio: norm(order.customer_city || customer?.city),
        cep: digits(order.customer_cep || customer?.cep),
        uf: uf(order.customer_state || customer?.state),
        fone: phone,
        nomeDestinatario: norm(order.customer_name || customer?.name),
      },
    };
    // Cria o pedido na Olist e grava o número devolvido
    const r = await olistRequest(supabase, tenantId, "POST", "/pedidos", payload);
    if (!r.ok || !r.data?.id) {
      const msg = errText(r, "o envio do pedido");
      await markError(supabase, tenantId, orderId, msg, attempts);
      return { ok: false, error: msg };
    }
    await supabase.from("orders").update({
      olist_order_id: r.data.id, olist_order_number: norm(r.data.numeroPedido), olist_sync_status: "synced", olist_sync_error: null,
      olist_attempts: attempts, olist_last_attempt_at: new Date().toISOString(),
    }).eq("id", orderId);
    // Marcador "Pedido Cartzy" em todo pedido enviado (todas as lojas). Se a Olist recusar, o pedido segue enviado.
    const tag = await olistRequest(supabase, tenantId, "POST", `/pedidos/${r.data.id}/marcadores`, [{ descricao: OLIST_ORDER_TAG }], 1);
    if (!tag.ok) console.warn(`[olist-orders] marcador não aplicado no pedido ${orderId}:`, JSON.stringify(tag.data).slice(0, 200));
    return { ok: true, olist_order_id: Number(r.data.id) };
  } catch (e) {
    const msg = (e as Error).message || "Erro inesperado";
    await markError(supabase, tenantId, orderId, msg, attempts);
    return { ok: false, error: msg };
  }
}

// ---- nota fiscal: gera a partir do pedido e emite ----
/**
 * Gera (se ainda não tiver) e emite a nota fiscal do pedido na Olist (modelo 55 ou 65).
 * Grava o id e a situação da nota em orders. Devolve ok, id da nota e situação.
 */
async function issueInvoice(supabase: any, tenantId: string, orderId: number, cfg: any): Promise<{ ok: boolean; invoice_id?: number; status?: string; error?: string }> {
  const { data: order } = await supabase.from("orders").select("id, olist_order_id, olist_invoice_id, olist_invoice_status").eq("id", orderId).eq("tenant_id", tenantId).maybeSingle();
  if (!order?.olist_order_id) return { ok: false, error: "O pedido ainda não foi enviado à Olist" };
  if (order.olist_invoice_status === "issued") return { ok: true, invoice_id: Number(order.olist_invoice_id), status: "issued" };
  let invoiceId = num(order.olist_invoice_id);
  if (!invoiceId) {
    const model = num(cfg.invoice_model) === 65 ? 65 : 55;
    const g = await olistRequest(supabase, tenantId, "POST", `/pedidos/${order.olist_order_id}/gerar-nota-fiscal`, { modelo: model });
    if (!g.ok || !g.data?.id) {
      const msg = errText(g, "a geração da nota fiscal");
      await supabase.from("orders").update({ olist_invoice_status: "error", olist_invoice_error: msg }).eq("id", orderId);
      return { ok: false, error: msg };
    }
    invoiceId = Number(g.data.id);
    await supabase.from("orders").update({ olist_invoice_id: invoiceId, olist_invoice_status: "generated", olist_invoice_error: null }).eq("id", orderId);
  }
  const e = await olistRequest(supabase, tenantId, "POST", `/notas/${invoiceId}/emitir`, { enviarEmail: false });
  if (!e.ok) {
    const msg = errText(e, "a emissão da nota fiscal");
    await supabase.from("orders").update({ olist_invoice_status: "error", olist_invoice_error: msg }).eq("id", orderId);
    return { ok: false, invoice_id: invoiceId, error: msg };
  }
  await supabase.from("orders").update({ olist_invoice_status: "issued", olist_invoice_error: null }).eq("id", orderId);
  return { ok: true, invoice_id: invoiceId, status: "issued" };
}

// ===== Seção: Rastreio e pendentes =====
// ---- rastreio de volta ----
/**
 * Busca na Olist o código de rastreio dos pedidos enviados que ainda não têm código e grava em orders.
 * Marca como postado quando a Olist diz Enviada/Entregue e a loja não tem transportadora com API própria.
 */
async function syncTrackingFor(supabase: any, tenantId: string, limit = 30): Promise<{ checked: number; updated: number }> {
  const { data: orders } = await supabase.from("orders")
    .select("id, olist_order_id, melhor_envio_tracking_code")
    .eq("tenant_id", tenantId).not("olist_order_id", "is", null).is("melhor_envio_tracking_code", null)
    .or("is_cancelled.is.null,is_cancelled.eq.false").order("id", { ascending: true }).limit(limit);
  let updated = 0;
  const confirmsPostage = await erpCanConfirmPostage(supabase, tenantId);
  for (const o of orders || []) {
    const r = await olistRequest(supabase, tenantId, "GET", `/pedidos/${o.olist_order_id}`);
    await sleep(250);
    if (!r.ok) continue;
    const code = norm(r.data?.transportador?.codigoRastreamento);
    if (!code) continue;
    const situacao = num(r.data?.situacao);
    // 5 Enviada e 6 Entregue: a Olist confirma a postagem (só vale quando não há transportadora com API própria)
    const posted = confirmsPostage && (situacao === 5 || situacao === 6);
    const { error } = await supabase.from("orders").update({ melhor_envio_tracking_code: code, ...(posted ? { tracking_posted: true } : {}) }).eq("id", o.id);
    if (!error) updated++;
  }
  return { checked: orders?.length || 0, updated };
}

/** Lista os ids dos pedidos pagos ainda não enviados à Olist (respeitando tentativas, reserva vencida e data inicial). */
async function pendingOrderIds(supabase: any, tenantId: string, cfg: any, limit: number): Promise<number[]> {
  let q = supabase.from("orders").select("id")
    .eq("tenant_id", tenantId).eq("is_paid", true).is("olist_order_id", null)
    .or("is_cancelled.is.null,is_cancelled.eq.false")
    .or(`olist_sync_status.is.null,olist_sync_status.eq.error,and(olist_sync_status.eq.processing,olist_last_attempt_at.lt.${new Date(Date.now() - 10 * 60_000).toISOString()})`)
    .lt("olist_attempts", MAX_ATTEMPTS)
    .order("paid_at", { ascending: true, nullsFirst: false }).limit(limit);
  if (cfg.send_from) q = q.gte("paid_at", cfg.send_from);
  const { data } = await q;
  return (data || []).map((o: any) => Number(o.id));
}

// ===== Seção: Entrada da função (ações) =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const action = norm(body.action);

    // ---------- varredura automática (só service role) ----------
    // Aceita a chave service role ou o segredo do cron conferido no banco
    if (action === "auto_sweep") {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
      const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      let authorized = Boolean(serviceKey && token && token === serviceKey);
      if (!authorized) {
        const cronSecret = req.headers.get("x-olist-cron-secret") || "";
        if (/^[a-f0-9]{64}$/.test(cronSecret)) {
          const { data, error } = await supabase.rpc("olist_cron_authorized", { p_secret: cronSecret });
          authorized = !error && data === true;
        }
      }
      if (!authorized) return json({ success: false, error: "Nao autorizado" }, 403);
      // Checks the deployed identity without sending orders, invoices or tracking updates.
      if (body.dry_run === true) return json({ success: true, dry_run: true, authorized: true });
      const started = Date.now();
      // Lojas com Olist ativa e algo automático ligado, começando pelas varridas há mais tempo
      const { data: tenants, error: tenantsError } = await supabase.from("integration_olist")
        .select("tenant_id").eq("is_active", true).eq("send_orders", true).or("auto_send.eq.true,sync_tracking.eq.true,issue_invoice.eq.true")
        .order("orders_last_sweep_at", { ascending: true, nullsFirst: true }).order("tenant_id", { ascending: true }).limit(50);
      if (tenantsError) throw new Error("Falha ao consultar lojas Olist");
      const out: any[] = [];
      // Para cada loja: envia pendentes, emite notas e busca rastreio, respeitando ~100s de tempo total
      for (const t of tenants || []) {
        if (Date.now() - started > 100_000) break;
        const cfg = await loadSettings(supabase, t.tenant_id);
        if (!cfg?.is_active || !cfg.send_orders) continue;
        // Rotate attempted stores so the 50-store/time budget never becomes a permanent allowlist.
        const { error: checkpointError } = await supabase.from("integration_olist")
          .update({ orders_last_sweep_at: new Date().toISOString() }).eq("tenant_id", t.tenant_id);
        if (checkpointError) throw new Error("Falha ao registrar a rodada Olist");
        const r: any = { tenant_id: t.tenant_id, sent: 0, failed: 0, invoices: 0, tracking: 0 };
        if (cfg.auto_send) {
          for (const id of await pendingOrderIds(supabase, t.tenant_id, cfg, 10)) {
            if (Date.now() - started > 100_000) break;
            const s = await sendOrder(supabase, t.tenant_id, id, cfg);
            if (s.ok && !s.skipped) r.sent++; else if (!s.ok && !s.skipped) r.failed++;
            await sleep(400);
          }
        }
        if (cfg.issue_invoice) {
          const { data: need } = await supabase.from("orders").select("id").eq("tenant_id", t.tenant_id)
            .not("olist_order_id", "is", null).or("olist_invoice_status.is.null,olist_invoice_status.eq.generated").limit(5);
          for (const o of need || []) {
            const i = await issueInvoice(supabase, t.tenant_id, o.id, cfg);
            if (i.ok) r.invoices++;
            await sleep(400);
          }
        }
        if (cfg.sync_tracking) r.tracking = (await syncTrackingFor(supabase, t.tenant_id, 20)).updated;
        out.push(r);
      }
      console.log("[olist-orders] auto_sweep", JSON.stringify(out));
      return json({ success: true, tenants: out });
    }

    // Daqui para baixo: ações chamadas pela tela, exigem usuário da própria loja
    const tenantId = norm(body.tenant_id);
    if (!tenantId) return json({ success: false, error: "tenant_id é obrigatório" }, 400);
    const guard = await authorizeTenantCaller(req, supabase, tenantId);
    if (!guard.ok) return guardResponse(guard, corsHeaders);

    const cfg = await loadSettings(supabase, tenantId);
    if (!cfg?.is_active) return json({ success: false, error: "A Olist não está conectada para esta empresa. Autorize em Integrações > Olist ERP." });

    if (action === "settings") return json({ success: true, settings: cfg });

    // Salva as chaves da integração (só os campos enviados)
    if (action === "save_settings") {
      const s = body.settings || {};
      const patch: any = {};
      for (const k of ["send_orders", "auto_send", "issue_invoice", "sync_tracking"]) if (typeof s[k] === "boolean") patch[k] = s[k];
      if (s.invoice_model !== undefined) patch.invoice_model = num(s.invoice_model) === 65 ? 65 : 55;
      if (s.order_situacao !== undefined) patch.order_situacao = [0, 3, 4, 1, 7].includes(num(s.order_situacao)) ? num(s.order_situacao) : 3;
      // ao ligar o envio automático pela primeira vez, só pedidos pagos daqui para frente (não sobe o histórico sem querer)
      if (patch.auto_send === true && !cfg.auto_send && !cfg.send_from) patch.send_from = new Date().toISOString();
      if (body.send_history === true) patch.send_from = null;
      if (patch.send_orders === false) patch.auto_send = false;
      if (patch.auto_send === true && !(patch.send_orders ?? cfg.send_orders)) patch.send_orders = true;
      for (const k of ["update_contacts", "auto_create_products"]) if (typeof s[k] === "boolean") patch[k] = s[k];
      if (s.shipping_map !== undefined) patch.shipping_map = cleanShipMap(s.shipping_map);
      if (s.payment_map !== undefined) patch.payment_map = cleanPayMap(s.payment_map);
      if (s.shipping_default !== undefined) {
        const e = Math.floor(num(s.shipping_default?.forma_envio_id));
        const f = Math.floor(num(s.shipping_default?.forma_frete_id));
        patch.shipping_default = e > 0 ? { forma_envio_id: e, ...(f > 0 ? { forma_frete_id: f } : {}) } : null;
      }
      const { error } = await supabase.from("integration_olist").update(patch).eq("tenant_id", tenantId);
      if (error) return json({ success: false, error: "Não foi possível salvar" });
      return json({ success: true, settings: await loadSettings(supabase, tenantId) });
    }

    // Formas de envio do Tiny (guardadas para o envio automático achar pelo nome) + fretes que o Cartzy já usou.
    if (action === "shipping_options") {
      const t = await loadTinyShipping(supabase, tenantId);
      if (t.error && !t.formas.length) return json({ success: false, error: t.error });
      await supabase.from("integration_olist").update({ shipping_catalog: t.formas }).eq("tenant_id", tenantId);
      const since = new Date(Date.now() - 90 * 86400000).toISOString();
      const { data: rows } = await supabase.from("orders").select("shipping_provider, observation")
        .eq("tenant_id", tenantId).gte("created_at", since).like("observation", "%[FRETE]%").order("id", { ascending: false }).limit(1000);
      const seen = new Map<string, { key: string; label: string; provider: string; count: number }>();
      for (const r of rows || []) {
        const fr = parseFreightNote(r.observation);
        if (!fr.nome) continue;
        const key = freightKey(r.shipping_provider, fr.nome);
        const cur = seen.get(key);
        if (cur) cur.count++;
        else seen.set(key, { key, label: `${norm(r.shipping_provider) || "Frete da loja"} · ${serviceName(fr.nome)}`, provider: norm(r.shipping_provider), count: 1 });
      }
      const { data: custom } = await supabase.from("custom_shipping_options").select("name").eq("tenant_id", tenantId).eq("is_active", true).limit(100);
      for (const c of custom || []) {
        const key = freightKey(null, c.name);
        if (!seen.has(key)) seen.set(key, { key, label: `Frete da loja · ${norm(c.name)}`, provider: "", count: 0 });
      }
      return json({ success: true, formas: t.formas, cartzy: Array.from(seen.values()).sort((a, b) => b.count - a.count), warning: t.error || null });
    }

    // Lista as formas de recebimento ativas da Olist
    if (action === "payment_options") {
      const r = await olistRequest(supabase, tenantId, "GET", "/formas-recebimento?limit=100");
      if (!r.ok) return json({ success: false, error: errText(r, "a leitura das formas de recebimento") });
      const formas = (r.data?.itens || []).filter((f: any) => String(f?.situacao ?? "1") !== "2").map((f: any) => ({ id: num(f.id), nome: norm(f.nome) }));
      return json({ success: true, formas });
    }

    // Contadores para o painel: pendentes, enviados, com erro e os 5 últimos erros
    if (action === "status") {
      const base = () => supabase.from("orders").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
      const [pend, sent, err] = await Promise.all([
        base().eq("is_paid", true).is("olist_order_id", null).or("is_cancelled.is.null,is_cancelled.eq.false"),
        base().not("olist_order_id", "is", null),
        base().eq("olist_sync_status", "error"),
      ]);
      const { data: errors } = await supabase.from("orders").select("id, olist_sync_error").eq("tenant_id", tenantId)
        .eq("olist_sync_status", "error").order("olist_last_attempt_at", { ascending: false }).limit(5);
      return json({ success: true, pending: pend.count || 0, sent: sent.count || 0, errors_count: err.count || 0, errors: errors || [] });
    }

    // As ações abaixo exigem o envio de pedidos ligado
    if (!cfg.send_orders) return json({ success: false, error: "O envio de pedidos à Olist está desligado. Ligue em Integrações > Olist ERP > Pedidos." });

    // Envia um pedido (e emite a nota se a loja ligou)
    if (action === "send_order") {
      const id = num(body.order_id);
      if (!id) return json({ success: false, error: "order_id é obrigatório" }, 400);
      const r = await sendOrder(supabase, tenantId, id, cfg);
      let invoice: any = null;
      if (r.ok && !r.skipped && cfg.issue_invoice) invoice = await issueInvoice(supabase, tenantId, id, cfg);
      return json({ success: r.ok, ...r, invoice });
    }

    // Envia até 15 pedidos pendentes de uma vez
    if (action === "send_pending") {
      const ids = await pendingOrderIds(supabase, tenantId, { ...cfg, send_from: body.include_history ? null : cfg.send_from }, 15);
      let sent = 0, failed = 0; const errors: string[] = [];
      for (const id of ids) {
        const r = await sendOrder(supabase, tenantId, id, cfg);
        if (r.ok && !r.skipped) { sent++; if (cfg.issue_invoice) await issueInvoice(supabase, tenantId, id, cfg); }
        else if (!r.ok && !r.skipped) { failed++; if (r.error) errors.push(`#${id}: ${r.error}`); }
        await sleep(400);
      }
      return json({ success: true, found: ids.length, sent, failed, errors: errors.slice(0, 5) });
    }

    // Reenvio: cancela o pedido antigo no Tiny e cria de novo (número do e-commerce com "-R1", "-R2"...). Com nota emitida, não.
    if (action === "resend_order") {
      const id = num(body.order_id);
      if (!id) return json({ success: false, error: "order_id é obrigatório" }, 400);
      const { data: o } = await supabase.from("orders").select("id, olist_order_id, olist_invoice_status, olist_resend_count, is_paid, is_cancelled")
        .eq("id", id).eq("tenant_id", tenantId).maybeSingle();
      if (!o) return json({ success: false, error: "Pedido não encontrado" });
      if (!o.is_paid || o.is_cancelled) return json({ success: false, error: "Só dá para reenviar pedido pago e não cancelado" });
      if (o.olist_invoice_status === "issued") return json({ success: false, error: "Este pedido já tem nota fiscal emitida no Olist: cancele a nota lá antes de reenviar" });
      if (o.olist_order_id) {
        const c = await olistRequest(supabase, tenantId, "PUT", `/pedidos/${o.olist_order_id}/situacao`, { situacao: 2 });
        if (!c.ok && c.status !== 404) return json({ success: false, error: errText(c, "o cancelamento do pedido antigo no Olist") });
      }
      await supabase.from("orders").update({
        olist_order_id: null, olist_order_number: null, olist_sync_status: null, olist_sync_error: null, olist_attempts: 0,
        olist_invoice_id: null, olist_invoice_status: null, olist_invoice_error: null, olist_resend_count: num(o.olist_resend_count) + 1,
      }).eq("id", id).eq("tenant_id", tenantId);
      const r = await sendOrder(supabase, tenantId, id, cfg);
      let invoice: any = null;
      if (r.ok && !r.skipped && cfg.issue_invoice) invoice = await issueInvoice(supabase, tenantId, id, cfg);
      return json({ success: r.ok, ...r, invoice, resent: true });
    }

    // Emite a nota de um pedido já enviado
    if (action === "invoice") {
      const id = num(body.order_id);
      if (!id) return json({ success: false, error: "order_id é obrigatório" }, 400);
      const r = await issueInvoice(supabase, tenantId, id, cfg);
      return json({ success: r.ok, ...r });
    }

    // Busca o rastreio dos pedidos enviados desta loja
    if (action === "sync_tracking") {
      const r = await syncTrackingFor(supabase, tenantId, 40);
      return json({ success: true, ...r });
    }

    return json({ success: false, error: "Ação inválida" }, 400);
  } catch (e) {
    console.error("[olist-orders]", (e as Error).message);
    return json({ success: false, error: "Erro interno" }, 500);
  }
});

