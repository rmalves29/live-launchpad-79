// API pública da "Loja da Live" (página /t/:slug/live aberta pelo link da live do Instagram).
// Todas as ações usam a service role e validam o tenant pelo slug. Nada de segredo sai daqui.
// Ações: catalog | customer_lookup | customer_save | coupon_check | reserve | create_order | cancel_order
//
// Quem chama: a tela pública da Loja da Live (src, página /t/:slug/live e o link da afiliada /t/:slug/live/a/:codigo).
// A lista de ações acima está incompleta; o roteador no fim do arquivo atende também: catalog_version, recognize,
// lead_register, recent_sales, roulette_lookup, roulette_watch, merge_check, cart_sync e cart_state.
// Tabelas principais: tenants, products, customers, carts, cart_items, orders, coupons, gifts, live_flash_offers,
// live_cart_reservations, live_shop_settings, affiliates/affiliate_products, live_badges, live_kits, live_leads,
// live_roulette_*, product_promotions, storefront_visitors e as integrações de pagamento (só para ler a configuração).
// Funções do banco: reserve_product_stock, release_product_stock, restore_order_stock, purchase_limit_check,
// get_tenant_order_merge_days e live_roulette_draw.
// Regras importantes: o primeiro que chega leva a peça (reserva atômica); erros de negócio voltam com HTTP 200 e ok false;
// arquivos _shared/live-*.ts são cópias idênticas das regras da tela (src/lib) e não devem divergir.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { parsePurchaseLimitError, purchaseLimitCustomerMessage } from '../_shared/purchase-limit.ts';
import { computeCouponDiscount } from '../_shared/coupon-rules.ts';
import { cleanDeviceId, lookupAllowed } from '../_shared/lookup-limit.ts';
import { rateLimitOk } from '../_shared/rate-limit.ts';
import { LEAD_CONSENT_VERSION, assignLuckyNumber, liveFeatures, validateLead } from '../_shared/live-lead.ts';
import { buildProofs, socialProofConfig } from '../_shared/live-social-proof.ts';
import { applyKits, cleanKits, type Kit } from '../_shared/live-kits.ts';
import { badgesConfig, bestSellers, cardBadges, makeBadge, type Badge } from '../_shared/live-badges.ts';
import { applyUpsell, upsellConfig, type UpsellConfig } from '../_shared/live-upsell.ts';
import { applyQtyTiers, qtyEligible, qtyPricingConfig, type QtyPricingConfig } from '../_shared/live-qty-tiers.ts';
import { descontoPromocao, promocoesNoAr, type Promocao } from '../_shared/regras-pedido.ts';

// ===== Seção: Configuração e utilitários gerais =====
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Cliente do Supabase com chave de serviço (as ações são públicas, por isso cada uma valida a loja pelo slug).
const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

function json(data: unknown) {
  // Erros de negócio voltam com status 200 e { ok:false, error, code } para o cliente tratar sem exceção.
  return new Response(JSON.stringify(data), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
/** Atalho para responder erro de negócio: ok false, mensagem, código e campos extras. */
const fail = (error: string, code = 'ERROR', extra: Record<string, unknown> = {}) => json({ ok: false, error, code, ...extra });

// Promoções > Limite por cliente: devolve o aviso no formato de "estoque insuficiente" com max_qty = quanto
// ela ainda pode levar, para o carrinho da Loja da Live se ajustar sozinho.
// ===== Seção: Limite de compra por cliente =====
async function checkPurchaseLimits(tenantId: string, phone: string, items: Array<{ product_id: number; qty: number }>, products: Map<number, any>) {
  for (const it of items) {
    const { data: r } = await sb.rpc('purchase_limit_check', { p_tenant_id: tenantId, p_phone: phone, p_product_id: it.product_id, p_new_qty: it.qty });
    if (r && r.allowed === false) {
      const p = products.get(it.product_id);
      const hit = { max: Number(r.max) || 0, scope: r.scope === 'combined' ? 'combined' as const : 'per_product' as const, remaining: Number(r.remaining) || 0, code: p?.code || '', name: p?.name || '' };
      return fail(purchaseLimitCustomerMessage(hit).replace(/\*/g, ''), 'INSUFFICIENT_STOCK', { product_id: it.product_id, stock: hit.remaining, max_qty: hit.remaining, reason: 'purchase_limit' });
    }
  }
  return null;
}
/** Converte o erro do banco de "limite por cliente" na mesma resposta de estoque insuficiente (ou null se não for esse erro). */
function purchaseLimitFail(err: unknown, productId?: number) {
  const hit = parsePurchaseLimitError(err);
  if (!hit) return null;
  return fail(purchaseLimitCustomerMessage(hit).replace(/\*/g, ''), 'INSUFFICIENT_STOCK', { product_id: productId, stock: hit.remaining, max_qty: hit.remaining, reason: 'purchase_limit' });
}
// Arredonda para centavos e converte texto/número com valor padrão quando inválido.
const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown, d = 0) => { const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN; return Number.isFinite(n) ? n : d; };

// ===== Seção: Telefone, IP, visitante e CPF =====
// Telefone: só dígitos, sem zeros à esquerda e sem o 55 do Brasil; a busca tenta com e sem o 55.
function digits(v: unknown) { return String(v ?? '').replace(/\D/g, ''); }
function normPhone(v: unknown) {
  let d = digits(v).replace(/^0+/, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  return d;
}
const phoneVariants = (p: string) => [p, '55' + p];
/** Gera o hash SHA-256 em hexadecimal (usado para guardar o IP sem expor o número real). */
async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Descobre o IP de quem chamou pelos cabeçalhos do proxy. */
function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip') || 'unknown';
}
// Mesma tabela e mesmo hash da vitrine antiga (storefront_visitors): quem for reconhecido lá é reconhecido aqui.
async function touchVisitor(tenantId: string, ip: string, phone: string, customerId?: number | null) {
  try {
    if (!ip || ip === 'unknown') return;
    const ipHash = await sha256Hex(`${tenantId}:${ip}`);
    await sb.from('storefront_visitors').upsert(
      { tenant_id: tenantId, ip_hash: ipHash, customer_id: customerId ?? null, customer_phone: phone, last_seen_at: new Date().toISOString() },
      { onConflict: 'tenant_id,ip_hash' },
    );
  } catch (e: any) { console.warn('[live-shop] touchVisitor:', e?.message); }
}
// Visitante reconhecido pelo IP só vale se foi visto nos últimos 60 dias.
const RECOGNIZE_MAX_AGE_DAYS = 60;

/** Data de hoje no horário de Brasília (UTC-3), no formato AAAA-MM-DD. */
function brtToday() { return new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10); }

/** Valida o CPF pelos dois dígitos verificadores (rejeita CPFs com todos os números iguais). */
function isValidCPF(cpf: string) {
  const d = digits(cpf);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += parseInt(d[i]) * (10 - i);
  let d1 = 11 - (sum % 11); if (d1 >= 10) d1 = 0;
  if (d1 !== parseInt(d[9])) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += parseInt(d[i]) * (11 - i);
  let d2 = 11 - (sum % 11); if (d2 >= 10) d2 = 0;
  return d2 === parseInt(d[10]);
}


// ------------------------- cache curto (vitrine) -------------------------
// Muitos clientes da mesma loja pedem a MESMA lista ao mesmo tempo. Guardamos a resposta por poucos segundos
// e, se várias chegam juntas, todas esperam a mesma consulta (fila única). Só vale para leitura da vitrine
// (catalog e catalog_version): reserva, carrinho e pedido sempre consultam o banco na hora.
const CATALOG_TTL_MS = 3_000;
const TENANT_TTL_MS = 15_000;
const CACHE_MAX = 500;
type Entry<T> = { at: number; p: Promise<T> };
const tenantCache = new Map<string, Entry<any>>();
const catalogCache = new Map<string, Entry<{ body: string; ok: boolean }>>();

/**
 * Guarda em memória a promessa do carregamento por alguns milissegundos (ttl) e reaproveita para quem pedir a mesma chave.
 * Se a promessa falhar, ela sai do cache. Limita o tamanho do mapa a CACHE_MAX entradas.
 */
function cached<T>(map: Map<string, Entry<T>>, key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = map.get(key);
  if (hit && now - hit.at < ttl) return hit.p;
  const p = load();
  map.set(key, { at: now, p });
  p.catch(() => { if (map.get(key)?.p === p) map.delete(key); });
  if (map.size > CACHE_MAX) {
    for (const [k, v] of map) { if (now - v.at >= ttl) map.delete(k); }
    while (map.size > CACHE_MAX) map.delete(map.keys().next().value as string);
  }
  return p;
}

/** Responde a vitrine usando o cache curto; resposta com erro não fica guardada. */
async function cachedCatalogResponse(key: string, build: () => Promise<Response>): Promise<Response> {
  const p = cached(catalogCache, key, CATALOG_TTL_MS, async () => {
    const res = await build();
    const body = await res.text();
    let ok = res.status === 200;
    try { ok = ok && JSON.parse(body)?.ok !== false; } catch { ok = false; }
    return { body, ok };
  });
  const r = await p;
  // erro não fica guardado: a próxima chamada tenta de novo
  if (!r.ok && catalogCache.get(key)?.p === p) catalogCache.delete(key);
  return new Response(r.body, { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

// ===== Seção: Loja (tenant) =====
/** Limpa o slug recebido (decodifica, tira caracteres invisíveis) e busca a loja ativa usando o cache de 15 s. */
async function getTenant(slugRaw: unknown) {
  let slug = String(slugRaw ?? '');
  try { slug = decodeURIComponent(slug); } catch { /* mantém */ }
  slug = slug.replace(/[​-‍﻿]/g, '').trim().toLowerCase();
  if (!slug) return null;
  return await cached(tenantCache, slug, TENANT_TTL_MS, () => loadTenant(slug));
}

/** Lê no banco os dados da loja ativa que a vitrine precisa (nome, cores, modo de reserva, horários e chaves de recursos). */
async function loadTenant(slug: string) {
  const { data } = await sb
    .from('tenants')
    .select('id, name, slug, logo_url, primary_color, is_active, live_reserve_mode, live_cart_minutes, live_shop_enabled, live_shop_close_at, live_open_order, enable_loja_live, enable_afiliados, pay_on_pickup_enabled, pay_on_pickup_available')
    .eq('slug', slug)
    .eq('is_active', true)
    .maybeSingle();
  return data as any;
}

// ------------------------- afiliada -------------------------
// Link da afiliada: /t/:slug/live/a/:codigo. Só vale quando a empresa tem a função ligada (tenants.enable_afiliados) e a afiliada está ativa.
async function getAffiliate(tenant: any, ref: unknown) {
  if (!tenant?.enable_afiliados) return null;
  const code = String(ref ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40);
  if (!code) return null;
  const { data } = await sb
    .from('affiliates')
    .select('id, name, code, commission_percent, allow_free_shipping, free_ship_min, updated_at')
    .eq('tenant_id', tenant.id).eq('is_active', true).eq('code', code).maybeSingle();
  return data as any;
}

// Cupom/oferta da afiliada só vale no link dela; os da loja valem em qualquer link.
function scopeAffiliate(q: any, affId?: string | null) {
  return affId ? q.or(`affiliate_id.is.null,affiliate_id.eq.${affId}`) : q.is('affiliate_id', null);
}

// Preço que vale (promocional se houver), preço "de" riscado (quando o normal é maior) e se o produto está em promoção.
const effectivePrice = (p: any) => (num(p.promotional_price) > 0 ? num(p.promotional_price) : num(p.price));
const wasPrice = (p: any) => (num(p.promotional_price) > 0 && num(p.price) > num(p.promotional_price) ? num(p.price) : null);
const isPromo = (p: any) => num(p.promotional_price) > 0;

// ------------------------- oferta relâmpago -------------------------
// Até 2 por empresa. Só vale dentro do prazo: depois de ends_at o preço volta ao normal em qualquer carrinho, pois todo preço
// (vitrine, cupom, reserva e pedido) sai de loadProducts/catalog, que aplicam a oferta só enquanto ela está no ar.
async function getActiveFlashes(tenantId: string, affId?: string | null): Promise<any[]> {
  const nowIso = new Date().toISOString();
  const q = sb
    .from('live_flash_offers')
    .select('id, product_id, flash_price, ends_at, affiliate_id')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .lte('starts_at', nowIso)
    .gt('ends_at', nowIso)
    .order('ends_at', { ascending: true })
    .limit(8);
  const { data } = await scopeAffiliate(q, affId);
  return (data as any[]) || [];
}

// A oferta vale para o produto e para todas as suas variações; só aplica onde o preço da oferta é menor que o preço normal.
function applyFlash(rows: any[], offers: any[]) {
  for (const offer of offers) {
    const price = num(offer?.flash_price);
    if (!offer || price <= 0) continue;
    for (const p of rows) {
      if ((p.id === offer.product_id || p.parent_product_id === offer.product_id) && price < num(p.price)) p.promotional_price = price;
    }
  }
}

// ------------------------------- cupom -------------------------------
// Uma linha do pedido para o cálculo do cupom: preço unitário, quantidade e se já está em promoção.
type Line = { unit_price: number; qty: number; promotional: boolean };

/** Diz se o cupom está valendo agora: ativo, dentro das datas e sem ter passado do limite de usos. */
function couponActive(c: any) {
  const now = Date.now();
  if (!c || c.is_active === false) return false;
  if (c.starts_at && new Date(c.starts_at).getTime() > now) return false;
  if (c.expires_at && new Date(c.expires_at).getTime() < now) return false;
  if (c.usage_limit != null && num(c.used_count) >= num(c.usage_limit)) return false;
  return true;
}

/** Calcula o desconto do cupom nas linhas do pedido (ou devolve a mensagem de cupom inválido). */
function computeCoupon(coupon: any, lines: Line[]): { ok: boolean; discount: number; message?: string } {
  if (!couponActive(coupon)) return { ok: false, discount: 0, message: 'Cupom inválido ou expirado.' };
  // Mesma regra da tela (src/lib/live-shop.ts): uma cópia só em _shared/coupon-rules.ts
  return computeCouponDiscount(coupon, lines.map((l) => ({ unitPrice: l.unit_price, qty: l.qty, promotional: l.promotional })));
}

/** Busca o cupom da live pelo código (maiúsculo), respeitando a regra de afiliada. */
async function loadCoupon(tenantId: string, code: unknown, affId?: string | null) {
  const c = String(code ?? '').trim().toUpperCase();
  if (!c) return null;
  const q = sb.from('coupons').select('*').eq('tenant_id', tenantId).eq('channel', 'live').eq('code', c).eq('is_active', true);
  const { data } = await scopeAffiliate(q, affId).maybeSingle();
  return data as any;
}

// ===== Seção: Produtos e itens do pedido =====
/** Carrega os produtos pedidos (por id) já com a oferta relâmpago aplicada. Devolve um mapa id → produto. */
async function loadProducts(tenantId: string, ids: number[], affId?: string | null) {
  if (!ids.length) return new Map<number, any>();
  const { data } = await sb
    .from('products')
    .select('id, code, name, price, promotional_price, stock, image_url, color, size, parent_product_id, is_active, sale_type')
    .eq('tenant_id', tenantId)
    .in('id', ids);
  const rows = data || [];
  applyFlash(rows, await getActiveFlashes(tenantId, affId));
  return new Map<number, any>(rows.map((p: any) => [p.id, p]));
}

/** Limpa a lista de itens que veio da tela: junta repetidos, ignora inválidos e limita a 99 unidades por produto. */
function sanitizeItems(raw: unknown): Array<{ product_id: number; qty: number }> {
  const merged = new Map<number, number>();
  for (const it of Array.isArray(raw) ? raw : []) {
    const id = Number((it as any)?.product_id);
    const qty = Math.floor(num((it as any)?.qty, 0));
    if (!Number.isFinite(id) || id <= 0 || qty < 1) continue;
    merged.set(id, Math.min(99, (merged.get(id) || 0) + qty));
  }
  return Array.from(merged, ([product_id, qty]) => ({ product_id, qty }));
}

// Brinde com quantidade limitada (gifts.quantity; vazio = sem limite): o que já foi para pedidos não cancelados da live sai do saldo.
// excludeOrderId = o próprio pedido que está sendo recalculado (ele não conta contra si mesmo).
async function giftsWithLeft(tenantId: string, gifts: any[], excludeOrderId?: number): Promise<any[]> {
  return await Promise.all((gifts || []).map(async (g: any) => {
    if (g.quantity == null) return { ...g, left: null };
    let q = sb.from('orders').select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId).eq('source', 'live_shop').eq('is_cancelled', false).eq('gift_name', g.name);
    if (excludeOrderId) q = q.neq('id', excludeOrderId);
    const { count } = await q;
    return { ...g, left: Math.max(0, num(g.quantity) - (count ?? 0)) };
  }));
}

// ------------------------------- ações -------------------------------

// Cupons, brindes, fretes e gateway da vitrine (independem dos produtos; rodam em paralelo com a lista).
/**
 * Monta os "extras" da vitrine (só na primeira página): cupons, presentes com saldo, dicas de frete, forma de pagamento,
 * dados da loja, configuração, afiliada, recursos ligados e os cards especiais (promoções, roleta, upsell, kits, selos, destaque).
 */
async function loadCatalogExtras(tenant: any, aff?: any) {
  const extras: Record<string, unknown> = {};
    const nowIso = new Date().toISOString();
    const [couponsRes, giftsRes, shipRes, pagarme, mp, infinite] = await Promise.all([
      scopeAffiliate(sb.from('coupons').select('code, discount_type, discount_value, min_purchase_amount, min_items_quantity, progressive_tiers, apply_to_promotional, auto_apply, description, starts_at, expires_at, usage_limit, used_count, is_active').eq('tenant_id', tenant.id).eq('channel', 'live').eq('is_active', true).limit(50), aff?.id),
      sb.from('gifts').select('name, description, minimum_purchase_amount, auto_apply, quantity, image_url').eq('tenant_id', tenant.id).eq('channel', 'live').eq('is_active', true).order('minimum_purchase_amount', { ascending: true }),
      sb.from('custom_shipping_options').select('name, price, delivery_days, free_shipping_min_order, coverage_type').eq('tenant_id', tenant.id).eq('is_active', true),
      sb.from('integration_pagarme').select('is_active, enable_pix, enable_credit_card, pix_discount_percent, max_installments, max_installments_without_interest, min_installment_value').eq('tenant_id', tenant.id).maybeSingle(),
      sb.from('integration_mp').select('is_active, enable_pix, enable_credit_card, pix_discount_percent').eq('tenant_id', tenant.id).maybeSingle(),
      sb.from('integration_infinitepay').select('is_active, enable_pix, enable_credit_card, pix_discount_percent').eq('tenant_id', tenant.id).maybeSingle(),
    ]);

        // Cupons ativos e o que a tela precisa saber de cada um.
    extras.coupons = (couponsRes.data || [])
      .filter((c: any) => couponActive(c))
      .map((c: any) => ({
        code: c.code, discount_type: c.discount_type, discount_value: num(c.discount_value),
        min_purchase_amount: num(c.min_purchase_amount), min_items_quantity: num(c.min_items_quantity),
        progressive_tiers: c.progressive_tiers, apply_to_promotional: c.apply_to_promotional !== false, auto_apply: c.auto_apply === true,
        description: typeof c.description === 'string' && c.description.trim() ? c.description.trim() : null, expires_at: c.expires_at,
      }));
        // Presentes automáticos que ainda têm saldo e fretes nacionais cadastrados.
    const giftsLeft = await giftsWithLeft(tenant.id, (giftsRes.data || []).filter((g: any) => g.auto_apply !== false));
    extras.gifts = giftsLeft.filter((g: any) => g.left !== 0).map((g: any) => ({ name: g.name, minimum_purchase_amount: num(g.minimum_purchase_amount), left: g.left, image_url: g.image_url || null }));
    extras.shipping_hints = (shipRes.data || [])
      .filter((s: any) => (s.coverage_type || 'national') === 'national')
      .map((s: any) => ({ name: s.name, price: num(s.price), free_min: s.free_shipping_min_order != null ? num(s.free_shipping_min_order) : null, pickup: s.delivery_days === 0 }));

    // Gateway ativo (mesma prioridade do create-payment): InfinitePay > Pagar.me > Mercado Pago.
    // Pix, desconto Pix e condições do cartão vêm só do gateway cadastrado: a mesma fonte vale para a live e para o bazar.
    const inf: any = infinite.data;
    const active: any = inf?.is_active ? inf : [pagarme.data, mp.data].find((x: any) => x?.is_active);
    const pix = active ? active.enable_pix !== false : true;
    const card = active ? active.enable_credit_card !== false : true;
    const pg: any = !inf?.is_active && pagarme.data?.is_active && active === pagarme.data ? pagarme.data : null;
    extras.payment = {
      pix, card,
      // "Pagar na retirada": só vale onde o recurso foi liberado (hoje: Estilo Romano) e o dono ligou a chave
      pay_on_pickup: tenant.pay_on_pickup_available === true && tenant.pay_on_pickup_enabled === true,
      pix_discount_percent: num(active?.pix_discount_percent),
      requires_email: !!inf?.is_active,
      card_installments: pg ? {
        max: Math.min(12, Math.max(1, num(pg.max_installments) || 12)),
        max_without_interest: Math.max(1, num(pg.max_installments_without_interest) || 1),
        min_value: num(pg.min_installment_value),
      } : null,
    };
        // Dados básicos da loja, configurações da live e afiliada do link (se houver).
    extras.tenant = { id: tenant.id, name: tenant.name, slug: tenant.slug, logo_url: tenant.logo_url, primary_color: tenant.primary_color };
    extras.settings = { reserve_mode: tenant.live_reserve_mode, cart_minutes: tenant.live_cart_minutes, close_at: tenant.live_shop_close_at || null, open_order: tenant.live_open_order === true };
    extras.affiliate = aff ? { name: aff.name, code: aff.code, free_ship_min: aff.allow_free_shipping && aff.free_ship_min != null ? num(aff.free_ship_min) : null } : null;
    extras.now = nowIso;
        // Interruptores dos recursos da vitrine (tabela live_shop_settings).
    extras.features = await loadFeatures(tenant.id);
    // Promoções que valem na live: regras + categoria de cada produto/variação das categorias em promoção
    {
      const lp = await loadLivePromos(tenant.id);
      if (lp.list.length) extras.live_promos = { list: lp.list, cat: Object.fromEntries(Array.from(lp.cat, ([k, v]) => [String(k), v])) };
    }
    // Roleta: giros extras por produto (id do produto pai ou avulso -> giros por unidade). Falha = sem extras.
    if ((extras.features as any)?.roleta?.enabled) extras.roulette_extra = await loadExtraSpins(tenant.id);
    // Preço por quantidade em "produtos selecionados": a vitrine recebe os ids (produto e variações) que entram na faixa.
    const qtd = (extras.features as any)?.qtd as QtyPricingConfig | undefined;
    if (qtd?.enabled && qtd.scope === 'selected') extras.qty_tier_ids = Array.from(await loadQtyTierIds(tenant.id));
    // Upsell: card do produto da oferta (some se saiu da live ou zerou o estoque)
    const up = (extras.features as any)?.upsell as UpsellConfig | undefined;
    if (up?.enabled) extras.upsell_item = await loadUpsellItem(tenant.id, up.product_id, aff?.id);
    // Kits com escolha das peças: regra (ids de modelos + variações) e os cards dos modelos que têm estoque na live
    if ((extras.features as any)?.kits?.enabled) extras.kits = await loadKitCards(tenant.id, aff?.id);
    // Selos dinâmicos: id do card (produto pai ou avulso) -> selos
    const selos = (extras.features as any)?.selos;
    if (selos?.enabled) extras.badges = await loadBadges(tenant.id, selos);
    // Mostrando agora: card do produto em destaque (some se saiu da live ou zerou o estoque)
    if ((extras.features as any)?.mostrando_agora?.enabled) {
      const sh = await loadShowing(tenant.id);
      const item = sh ? await loadUpsellItem(tenant.id, sh.id, aff?.id) : null;
      extras.showing = item ? { item, since: sh!.since } : null;
    }
  return extras;
}

// "Versão" da lista de produtos da live: muda quando um produto entra, sai, ou tem estoque/preço alterado.
// É barata (2 consultas pequenas) para a vitrine aberta perguntar a cada poucos segundos se precisa recarregar.
// Devolve um texto que junta: total de produtos da live, última alteração, ofertas no ar, afiliada, destaque, selos e kits.
async function catalogVersion(tenant: any, aff?: any): Promise<string> {
  const base = () => sb.from('products').select('updated_at', { count: 'exact' })
    .eq('tenant_id', tenant.id).eq('is_active', true).in('sale_type', ['LIVE', 'AMBOS']).gt('stock', 0);
  const [{ count }, { data: last }, offers, showing, bsig, ksig] = await Promise.all([
    sb.from('products').select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenant.id).eq('is_active', true).in('sale_type', ['LIVE', 'AMBOS']).gt('stock', 0),
    base().order('updated_at', { ascending: false }).limit(1),
    getActiveFlashes(tenant.id, aff?.id),
    loadShowing(tenant.id),
    badgesSig(tenant.id),
    kitsSig(tenant.id),
  ]);
  // vitrine da afiliada: a escolha de produtos e a ordem dela também mudam a versão
  let affSig = '';
  if (aff) {
    const { data: sel } = await sb.from('affiliate_products').select('updated_at').eq('affiliate_id', aff.id).order('updated_at', { ascending: false }).limit(1);
    const { count: selCount } = await sb.from('affiliate_products').select('product_id', { count: 'exact', head: true }).eq('affiliate_id', aff.id);
    affSig = `:a${selCount ?? 0}:${sel?.[0]?.updated_at || ''}`;
  }
  // as ofertas entram na versão: quando ela começa ou termina, a vitrine aberta recarrega sozinha
  // o produto "Mostrando agora" também: trocar o destaque no painel faz a vitrine aberta recarregar
  return `${count ?? 0}:${last?.[0]?.updated_at || ''}:${offers.map((o: any) => o.id).join(',')}${affSig}:s${showing ? `${showing.id}@${showing.since || ''}` : ''}:b${bsig}:k${ksig}`;
}

// Colunas dos produtos que a vitrine lê para montar os cards.
const CATALOG_COLS = 'id, code, name, price, promotional_price, stock, image_url, color, size, parent_product_id, is_live';

// Agrupa as linhas de produtos e variações nos cards da vitrine (produto simples = 1 card; variações = 1 card com variants).
async function buildItems(list: any[], tenantId: string) {
    // Busca os produtos pai que não vieram na página (para o nome e a foto do card agrupado).
  const inPage = new Set(list.map((p: any) => p.id));
  const parentIds = Array.from(new Set(list.map((p: any) => p.parent_product_id).filter((id: any) => id && !inPage.has(id))));
  const parents = new Map<number, any>();
  if (parentIds.length) {
    const { data: ps } = await sb.from('products').select('id, code, name, image_url').eq('tenant_id', tenantId).in('id', parentIds as number[]);
    for (const p of ps || []) parents.set(p.id, p);
  }
  for (const p of list) if (inPage.has(p.id)) parents.set(p.id, p);

    // Agrupa variações no card do pai; produto sem variação vira um card sozinho.
  const groups = new Map<string, any>();
  for (const p of list) {
    const pid = p.parent_product_id && (parents.has(p.parent_product_id) || inPage.has(p.parent_product_id)) ? p.parent_product_id : null;
    if (pid) {
      const parent = parents.get(pid) || p;
      const key = `g${pid}`;
      const g = groups.get(key) || { key, id: pid, code: parent.code, name: parent.name, image_url: parent.image_url || p.image_url, is_live: false, variants: [] };
      g.is_live = g.is_live || !!p.is_live;
      g.variants.push({
        id: p.id,
        label: [p.color, p.size].filter(Boolean).join(' / ') || p.code,
        color: p.color || null,
        size: p.size || null,
        stock: p.stock,
        price: effectivePrice(p),
        was: wasPrice(p),
        image_url: p.image_url,
      });
      groups.set(key, g);
    } else if (!list.some((c: any) => c.parent_product_id === p.id)) {
      groups.set(`p${p.id}`, { key: `p${p.id}`, id: p.id, code: p.code, name: p.name, image_url: p.image_url, is_live: !!p.is_live, variants: [], stock: p.stock, price: effectivePrice(p), was: wasPrice(p), color: p.color || null, size: p.size || null });
    }
  }
    // Para cards com variações: preço = menor preço, "a partir de" se variarem, estoque = soma das variações.
  return Array.from(groups.values()).map((g) => {
    if (g.variants.length) {
      const prices = g.variants.map((v: any) => v.price);
      g.price = Math.min(...prices);
      g.price_from = Math.min(...prices) !== Math.max(...prices);
      g.was = g.variants.find((v: any) => v.price === g.price)?.was ?? null;
      g.stock = g.variants.reduce((s: number, v: any) => s + v.stock, 0);
    }
    return g;
  });
}

// Card do produto do upsell, no mesmo formato da vitrine (o desconto é aplicado pela vitrine e pelo servidor no pedido).
async function loadUpsellItem(tenantId: string, productId: number, affId?: string | null) {
  try {
    const { data } = await sb.from('products').select(CATALOG_COLS)
      .eq('tenant_id', tenantId).eq('is_active', true).in('sale_type', ['LIVE', 'AMBOS']).gt('stock', 0)
      .or(`id.eq.${productId},parent_product_id.eq.${productId}`);
    const rows = data || [];
    applyFlash(rows, await getActiveFlashes(tenantId, affId));
    return (await buildItems(rows, tenantId)).find((i: any) => i.id === productId) || null;
  } catch {
    return null;
  }
}

// Card da oferta relâmpago: mesmo formato dos cards da lista (para o "Comprar" funcionar igual), mais o prazo.
// "now" é o relógio do servidor: o celular só calcula a diferença, então a hora errada do aparelho não muda a contagem.
async function buildFlash(tenantId: string, offer: any, pageItems: any[]) {
  let item = pageItems.find((i: any) => i.id === offer.product_id) || null;
  if (!item) {
    const { data } = await sb
      .from('products')
      .select(CATALOG_COLS)
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .in('sale_type', ['LIVE', 'AMBOS'])
      .gt('stock', 0)
      .or(`id.eq.${offer.product_id},parent_product_id.eq.${offer.product_id}`);
    const rows = data || [];
    applyFlash(rows, [offer]);
    item = (await buildItems(rows, tenantId)).find((i: any) => i.id === offer.product_id) || null;
  }
  if (!item) return null;
  return { item, price: num(offer.flash_price), ends_at: offer.ends_at, now: new Date().toISOString() };
}

// ===== Seção: Ação catalog (lista da vitrine) =====
/**
 * Devolve uma página de cards da vitrine (com busca opcional). Na primeira página inclui também versão,
 * ofertas relâmpago e os extras. Na vitrine da afiliada mostra só os produtos que ela escolheu.
 */
async function catalog(body: any, tenant: any, affView: any, aff: any) {
  const offset = Math.max(0, Math.floor(num(body.offset, 0)));
  const limit = Math.min(100, Math.max(1, Math.floor(num(body.limit, 60))));
  const q = String(body.q ?? '').replace(/[%_\\,()]/g, ' ').trim().slice(0, 40);

  // Cupons, brindes, fretes e gateway não dependem dos produtos: já saem em paralelo.
  const extrasP = offset === 0 ? loadCatalogExtras(tenant, aff) : null;

  let rows: any[] | null = null;
  let count = 0;
  let affPos: Map<number, number> | null = null;

  if (affView) {
    // Vitrine da afiliada: só os produtos que ela escolheu (e que continuam na live, com estoque), na ordem dela.
    const { data: sel } = await sb.from('affiliate_products').select('product_id, position').eq('affiliate_id', affView.id);
    affPos = new Map<number, number>((sel || []).map((r: any) => [Number(r.product_id), Number(r.position)]));
    const ids = Array.from(affPos.keys());
    let all: any[] = [];
    if (ids.length) {
      const list = ids.join(',');
      const { data, error } = await sb
        .from('products')
        .select(CATALOG_COLS)
        .eq('tenant_id', tenant.id)
        .eq('is_active', true)
        .in('sale_type', ['LIVE', 'AMBOS'])
        .gt('stock', 0)
        .or(`id.in.(${list}),parent_product_id.in.(${list})`)
        .range(0, 1999);
      if (error) return fail('Não foi possível carregar a vitrine.', 'CATALOG_ERROR');
      all = data || [];
    }
    if (q) {
      const needle = q.toLowerCase();
      all = all.filter((p: any) => `${p.code ?? ''} ${p.name ?? ''}`.toLowerCase().includes(needle));
    }
    const posOf = (p: any) => affPos!.get(Number(p.parent_product_id || p.id)) ?? 1e9;
    all.sort((a: any, b: any) => posOf(a) - posOf(b) || a.id - b.id);
    count = all.length;
    rows = all.slice(offset, offset + limit);
      // Vitrine normal da loja: produtos de live com estoque, com busca por código ou nome.
  } else {
    let query = sb
      .from('products')
      .select(CATALOG_COLS, { count: 'exact' })
      .eq('tenant_id', tenant.id)
      .eq('is_active', true)
      .in('sale_type', ['LIVE', 'AMBOS'])
      .gt('stock', 0);
    if (q) query = query.or(`code.ilike.%${q}%,name.ilike.%${q}%`);
    // Ordem FIXA da vitrine: primeiro a posição escolhida pelo lojista (live_position); sem posição, quem entrou na live primeiro
    // aparece primeiro e o que foi ativado agora vai para o fim. Estoque, preço e venda não mexem na posição.
    const res = await query
      .order('live_position', { ascending: true, nullsFirst: false })
      .order('live_added_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + limit - 1);
    if (res.error) return fail('Não foi possível carregar a vitrine.', 'CATALOG_ERROR');
    rows = res.data || [];
    count = res.count ?? rows.length;
  }

    // Ofertas relâmpago no ar: aplica o preço nos produtos e monta os cards de oferta.
  let offers = await getActiveFlashes(tenant.id, aff?.id);
  // vitrine da afiliada: oferta da loja só aparece se o produto estiver na lista dela; oferta dela aparece sempre
  if (affPos) offers = offers.filter((o: any) => o.affiliate_id || affPos!.has(Number(o.product_id)));
  applyFlash(rows || [], offers);
  const items = await buildItems(rows || [], tenant.id);

  const result: any = { ok: true, items, total: count ?? items.length, offset, limit };

  if (offset === 0) result.version = await catalogVersion(tenant, aff);
  if (offset === 0 && offers.length) {
    const built = await Promise.all(offers.map((o: any) => buildFlash(tenant.id, o, items)));
    result.flashes = built.filter(Boolean);
  }
  if (extrasP) Object.assign(result, await extrasP);
  return json(result);
}

// ===== Seção: Clientes, selos, destaque e recursos da vitrine =====
// Colunas do cliente usadas pela vitrine.
const CUSTOMER_FIELDS = 'id, name, phone, cpf, email, cep, street, number, complement, neighborhood, city, state, is_blocked';

/** Procura o cliente da loja pelo telefone (com e sem 55). Devolve o primeiro encontrado. */
async function findCustomer(tenantId: string, phone: string) {
  const { data } = await sb.from('customers').select(CUSTOMER_FIELDS).eq('tenant_id', tenantId).in('phone', phoneVariants(phone)).limit(1);
  return (data && data[0]) as any;
}

// Reconhecimento automático: o aparelho (telefone salvo) é verificado no cliente; aqui o IP (vitrine antiga).
// Interruptores dos recursos da vitrine (live_shop_settings). Sem linha ou erro = tudo desligado.
// Cupom da live em destaque (features.cupom_destaque): só o código. A vitrine mostra se ele estiver entre os cupons ativos da live.
// ATENÇÃO: os dois primeiros comentários acima falam do reconhecimento por IP e dos interruptores da vitrine, não desta função.
function featuredCoupon(raw: any): { enabled: boolean; code: string } {
  const code = String(raw?.code ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40);
  return { enabled: raw?.enabled === true && !!code, code };
}

// Selos dinâmicos: os da loja (lidos na hora) + "Mais vendido" (guardado 60 s por loja). Falha = sem selos.
const bestCache = new Map<string, Entry<number[]>>();
/** Lista os produtos mais vendidos na live nos últimos 7 dias (pedidos pagos), agrupando variações no pai. */
async function loadBestSellers(tenantId: string): Promise<number[]> {
  return await cached(bestCache, tenantId, 60_000, async () => {
    const since = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
    const { data: orders, error } = await sb.from('orders').select('cart_id')
      .eq('tenant_id', tenantId).eq('source', 'live_shop').eq('is_paid', true).eq('is_cancelled', false)
      .gte('paid_at', since).order('paid_at', { ascending: false }).limit(1000);
    if (error) throw error;
    const cartIds = Array.from(new Set((orders || []).map((o: any) => o.cart_id).filter(Boolean)));
    const items: Array<{ product_id: number; qty: number }> = [];
    for (let i = 0; i < cartIds.length; i += 300) {
      const { data } = await sb.from('cart_items').select('product_id, qty').in('cart_id', cartIds.slice(i, i + 300)).limit(10000);
      for (const it of data || []) items.push({ product_id: Number(it.product_id), qty: num(it.qty) });
    }
    const ids = Array.from(new Set(items.map((i) => i.product_id)));
    const parent = new Map<number, number | null>();
    for (let i = 0; i < ids.length; i += 500) {
      const { data } = await sb.from('products').select('id, parent_product_id').eq('tenant_id', tenantId).in('id', ids.slice(i, i + 500));
      for (const p of data || []) parent.set(Number(p.id), p.parent_product_id ? Number(p.parent_product_id) : null);
    }
    return bestSellers(items.filter((i) => parent.has(i.product_id)).map((i) => ({ ...i, parent_id: parent.get(i.product_id) ?? null })));
  }).catch(() => []);
}

/** Monta os selos de cada card: selos manuais da loja (na ordem escolhida) mais o "Mais vendido", se ligado. */
async function loadBadges(tenantId: string, cfg: { enabled: boolean; mais_vendido: boolean }): Promise<Record<string, Badge[]>> {
  if (!cfg.enabled) return {};
  try {
    const [{ data: badges }, { data: links }, best] = await Promise.all([
      sb.from('live_badges').select('id, name, color, sort').eq('tenant_id', tenantId).order('sort').order('created_at').limit(200),
      sb.from('live_product_badges').select('product_id, badge_id').eq('tenant_id', tenantId).limit(5000),
      cfg.mais_vendido ? loadBestSellers(tenantId) : Promise.resolve([] as number[]),
    ]);
    const byId = new Map<string, { b: Badge; sort: number }>();
    (badges || []).forEach((r: any, i: number) => { const b = makeBadge(r.name, r.color); if (b) byId.set(r.id, { b, sort: i }); });
    const manual = new Map<number, Array<{ b: Badge; sort: number }>>();
    for (const l of links || []) {
      const b = byId.get(l.badge_id);
      if (!b) continue;
      const id = Number(l.product_id);
      manual.set(id, [...(manual.get(id) || []), b]);
    }
    const sorted = new Map<number, Badge[]>(Array.from(manual, ([id, list]) => [id, list.sort((a, b) => a.sort - b.sort).map((x) => x.b)]));
    return cardBadges(sorted, best, cfg);
  } catch {
    return {};
  }
}

// Assinatura dos selos para a versão do catálogo (trocar selo no painel recarrega as vitrines abertas).
async function badgesSig(tenantId: string): Promise<string> {
  try {
    const [{ count }, { data: lastLink }, { data: lastBadge }, { count: nBadges }] = await Promise.all([
      sb.from('live_product_badges').select('product_id', { count: 'exact', head: true }).eq('tenant_id', tenantId),
      sb.from('live_product_badges').select('created_at').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(1),
      sb.from('live_badges').select('updated_at').eq('tenant_id', tenantId).order('updated_at', { ascending: false }).limit(1),
      sb.from('live_badges').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId),
    ]);
    return `${count ?? 0}.${lastLink?.[0]?.created_at || ''}.${nBadges ?? 0}.${lastBadge?.[0]?.updated_at || ''}`;
  } catch {
    return '';
  }
}

// "Mostrando agora": produto em destaque escolhido no painel (live_shop_settings.showing_product_id). Falha = nenhum.
async function loadShowing(tenantId: string): Promise<{ id: number; since: string | null } | null> {
  try {
    const { data, error } = await sb.from('live_shop_settings').select('showing_product_id, showing_since').eq('tenant_id', tenantId).maybeSingle();
    if (error || !data?.showing_product_id) return null;
    return { id: Number(data.showing_product_id), since: data.showing_since || null };
  } catch {
    return null;
  }
}

/** Lê os recursos ligados na vitrine (live_shop_settings.features) já normalizados; erro = tudo desligado. */
async function loadFeatures(tenantId: string) {
  try {
    const { data } = await sb.from('live_shop_settings').select('features').eq('tenant_id', tenantId).maybeSingle();
    const f = data?.features as any;
    return { ...liveFeatures(f), qtd: qtyPricingConfig(f?.qtd), prova_social: socialProofConfig(f?.prova_social), cupom_destaque: featuredCoupon(f?.cupom_destaque), upsell: upsellConfig(f?.upsell), mostrando_agora: { enabled: f?.mostrando_agora?.enabled === true }, barra_rodape: { enabled: f?.barra_rodape?.enabled === true }, selos: badgesConfig(f?.selos), kits: { enabled: f?.kits?.enabled === true } };
  } catch {
    return { ...liveFeatures(null), qtd: qtyPricingConfig(null), prova_social: socialProofConfig(null), cupom_destaque: featuredCoupon(null), upsell: upsellConfig(null), mostrando_agora: { enabled: false }, barra_rodape: { enabled: false }, selos: badgesConfig(null), kits: { enabled: false } };
  }
}

// Prova social: últimas vendas pagas da live (24 h), só primeiro nome + 1 item. Guardado 30 s por loja.
const proofCache = new Map<string, Entry<any[]>>();
/** Ação recent_sales: devolve as últimas vendas pagas para a prova social (se o recurso estiver ligado). */
async function recentSales(tenant: any) {
  if (!(await loadFeatures(tenant.id)).prova_social.enabled) return json({ ok: true, sales: [] });
  const sales = await cached(proofCache, tenant.id, 30_000, async () => {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { data: orders, error } = await sb.from('orders').select('cart_id, customer_name, paid_at')
      .eq('tenant_id', tenant.id).eq('source', 'live_shop').eq('is_paid', true).eq('is_cancelled', false)
      .gte('paid_at', since).order('paid_at', { ascending: false }).limit(30);
    if (error) throw error;
    const cartIds = (orders || []).map((o: any) => o.cart_id).filter(Boolean);
    const first = new Map<number, string>();
    if (cartIds.length) {
      const { data: items } = await sb.from('cart_items').select('cart_id, product_name, id').in('cart_id', cartIds).order('id', { ascending: true });
      for (const it of items || []) if (!first.has(it.cart_id)) first.set(it.cart_id, it.product_name);
    }
    return buildProofs((orders || []).map((o: any) => ({ customer_name: o.customer_name, item: first.get(o.cart_id), paid_at: o.paid_at })));
  }).catch(() => []);
  return json({ ok: true, sales });
}

// Preço por quantidade, modo "produtos selecionados": ids marcados (products.live_qty_tier) mais as variações deles.
// Falha (ex.: migração ainda não rodada) = nenhum produto selecionado.
async function loadQtyTierIds(tenantId: string): Promise<Set<number>> {
  const out = new Set<number>();
  try {
    const { data, error } = await sb.from('products').select('id').eq('tenant_id', tenantId).eq('live_qty_tier', true).limit(2000);
    if (error) return out;
    for (const p of data || []) out.add(Number(p.id));
    if (out.size) {
      const { data: kids } = await sb.from('products').select('id').eq('tenant_id', tenantId).in('parent_product_id', Array.from(out)).limit(5000);
      for (const k of kids || []) out.add(Number(k.id));
    }
  } catch { /* sem seleção */ }
  return out;
}

// Contexto do preço por quantidade para um pedido/cupom: config + ids elegíveis (só busca os ids no modo "selecionados").
// Contexto das promoções de um pedido: faixa por quantidade, ids elegíveis, upsell e kits.
type PromoCtx = { cfg: QtyPricingConfig; ids: Set<number> | null; upsell: UpsellConfig; kits: Kit[] };
/** Junta numa só leitura as configurações de faixa por quantidade, upsell e kits da loja. */
async function qtyContext(tenantId: string): Promise<PromoCtx> {
  const f = await loadFeatures(tenantId);
  const cfg = f.qtd;
  const kits = f.kits.enabled ? await loadKits(tenantId) : [];
  if (!cfg.enabled) return { cfg, ids: null, upsell: f.upsell, kits };
  return { cfg, ids: cfg.scope === 'selected' ? await loadQtyTierIds(tenantId) : null, upsell: f.upsell, kits };
}

// Kits ativos com os modelos (produto pai/avulso + variações deles). Falha (ex.: migração não rodada) = nenhum kit.
async function loadKits(tenantId: string): Promise<Array<Kit & { base_ids?: number[] }>> {
  try {
    // '*' para não quebrar se a coluna all_products ainda não existir
    const { data: kits, error } = await sb.from('live_kits').select('*')
      .eq('tenant_id', tenantId).eq('is_active', true).order('sort').order('created_at').limit(20);
    if (error || !kits?.length) return [];
    const { data: links } = await sb.from('live_kit_products').select('kit_id, product_id').eq('tenant_id', tenantId).in('kit_id', kits.map((k: any) => k.id)).limit(5000);
    const base = Array.from(new Set((links || []).map((l: any) => Number(l.product_id))));
    const kids = new Map<number, number[]>();
    for (let i = 0; i < base.length; i += 500) {
      const { data } = await sb.from('products').select('id, parent_product_id').eq('tenant_id', tenantId).in('parent_product_id', base.slice(i, i + 500)).limit(5000);
      for (const k of data || []) kids.set(Number(k.parent_product_id), [...(kids.get(Number(k.parent_product_id)) || []), Number(k.id)]);
    }
    const baseOf = (kitId: unknown) => (links || []).filter((l: any) => String(l.kit_id) === String(kitId)).map((l: any) => Number(l.product_id));
    // product_ids = modelos + variações (é o que a regra usa); base_ids = só os modelos (para montar os cards da vitrine)
    return cleanKits(kits.map((k: any) => ({ ...k, product_ids: baseOf(k.id).flatMap((id: number) => [id, ...(kids.get(id) || [])]) })))
      .map((k) => ({ ...k, base_ids: baseOf(k.id) }));
  } catch {
    return [];
  }
}

/** Monta os cards de cada kit ativo (modelos com estoque na live); kit "todos os produtos" usa a vitrine inteira. */
async function loadKitCards(tenantId: string, affId?: string | null) {
  try {
    const kits = await loadKits(tenantId);
    if (!kits.length) return [];
    const offers = await getActiveFlashes(tenantId, affId);
    const out: any[] = [];
    let allItems: any[] | null = null; // kit "todos os produtos": a mesma lista da vitrine, montada uma vez só
    for (const k of kits) {
      let items: any[];
      if (k.all) {
        if (!allItems) {
          const { data } = await sb.from('products').select(CATALOG_COLS)
            .eq('tenant_id', tenantId).eq('is_active', true).in('sale_type', ['LIVE', 'AMBOS']).gt('stock', 0)
            .order('live_position', { ascending: true, nullsFirst: false }).order('id', { ascending: true }).range(0, 599);
          const rows = data || [];
          applyFlash(rows, offers);
          allItems = await buildItems(rows, tenantId);
        }
        items = allItems.slice(0, 120);
      } else {
        const base = (k.base_ids || []).slice(0, 200);
        if (!base.length) continue;
        const list = base.join(',');
        const { data } = await sb.from('products').select(CATALOG_COLS)
          .eq('tenant_id', tenantId).eq('is_active', true).in('sale_type', ['LIVE', 'AMBOS']).gt('stock', 0)
          .or(`id.in.(${list}),parent_product_id.in.(${list})`).range(0, 999);
        const rows = data || [];
        applyFlash(rows, offers);
        items = (await buildItems(rows, tenantId)).filter((i: any) => base.includes(Number(i.id)));
      }
      if (!items.length) continue;
      out.push({ id: k.id, name: k.name, pieces: k.pieces, price: k.price, product_ids: k.product_ids, ...(k.all ? { all: true } : {}), items });
    }
    return out;
  } catch {
    return [];
  }
}

// Assinatura dos kits para a versão do catálogo.
async function kitsSig(tenantId: string): Promise<string> {
  try {
    const [{ data: lastKit }, { count: nKits }, { count: nLinks }, { data: lastLink }] = await Promise.all([
      sb.from('live_kits').select('updated_at').eq('tenant_id', tenantId).order('updated_at', { ascending: false }).limit(1),
      sb.from('live_kits').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId),
      sb.from('live_kit_products').select('kit_id', { count: 'exact', head: true }).eq('tenant_id', tenantId),
      sb.from('live_kit_products').select('created_at').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(1),
    ]);
    return `${nKits ?? 0}.${lastKit?.[0]?.updated_at || ''}.${nLinks ?? 0}.${lastLink?.[0]?.created_at || ''}`;
  } catch {
    return '';
  }
}

// ===== Seção: Promoções, faixa por quantidade, upsell e kits no pedido =====
// Promoção "leve X pague Y" / progressiva na Loja da Live (fase 3, 06/12/2026).
// Só entram as promoções marcadas pela loja para valer na live (product_promotions.apply_live) e no ar agora.
// Variação sem categoria usa a categoria do produto pai. Falha (ex.: migração não rodada) = nenhuma promoção.
// Lista das promoções no ar e o mapa produto → categoria (variações herdam a categoria do pai).
type LivePromos = { list: Promocao[]; cat: Map<number, string | number> };
async function loadLivePromos(tenantId: string): Promise<LivePromos> {
  const vazio: LivePromos = { list: [], cat: new Map() };
  try {
    const { data, error } = await sb.from('product_promotions')
      .select('id, name, category_id, promotion_type, buy_qty, get_qty, discount_percent, tiers, starts_at, ends_at')
      .eq('tenant_id', tenantId).eq('is_active', true).eq('apply_live', true);
    if (error || !data?.length) return vazio;
    const list = promocoesNoAr(data as any[], new Date().toISOString()) as Promocao[];
    const cats = Array.from(new Set(list.map((p: any) => p.category_id).filter((c: any) => c != null)));
    if (!list.length || !cats.length) return { list, cat: new Map() };
    const cat = new Map<number, string | number>();
    const { data: base } = await sb.from('products').select('id, category_id').eq('tenant_id', tenantId).in('category_id', cats).limit(5000);
    for (const p of base || []) cat.set(Number(p.id), p.category_id);
    const ids = Array.from(cat.keys());
    for (let i = 0; i < ids.length; i += 500) {
      const { data: kids } = await sb.from('products').select('id, parent_product_id, category_id')
        .eq('tenant_id', tenantId).in('parent_product_id', ids.slice(i, i + 500)).limit(5000);
      for (const k of kids || []) if (k.category_id == null) cat.set(Number(k.id), cat.get(Number(k.parent_product_id))!);
    }
    return { list, cat };
  } catch {
    return vazio;
  }
}

// Desconto da promoção nas linhas do pedido. Não soma com upsell, kit nem preço por quantidade: só entram as peças
// que ficaram com o preço normal (o mesmo critério da vitrine).
function livePromoDiscount<T extends { p: any; qty: number; unit: number }>(rows: T[], promos: LivePromos) {
  if (!promos.list.length || !rows.length) return { total: 0, linhas: [] as Array<{ nome?: string; desconto: number; gratis: number }> };
  const itens = rows.map((l) => ({
    preco: l.unit,
    qtd: l.qty,
    categoria: l.unit === effectivePrice(l.p) ? (promos.cat.get(Number(l.p.id)) ?? null) : null,
  }));
  return descontoPromocao(itens, promos.list);
}

// Rótulo gravado no pedido quando há promoção (igual ao checkout): "CUPOM+BOGO" ou "BOGO".
const promoLabel = (couponCode: string | null, promoOff: number) => (promoOff > 0 ? (couponCode ? `${couponCode}+BOGO` : 'BOGO') : couponCode);

// Aplica a faixa nas linhas do pedido: troca unit_price das peças da faixa e marca a linha como promocional
// (cupom que não vale em promoção não desconta em cima da faixa). Muda as linhas no lugar.
// Upsell primeiro (1 unidade do produto da oferta, só com outro produto no pedido); a linha do upsell fica fora da faixa.
function applyQtyToLines<T extends { p: any; qty: number; unit: number; line: Line }>(rows: T[], ctx: PromoCtx) {
  if (!rows.length) return;
  const up = applyUpsell(rows.map((l) => ({ product_id: l.p.id, parent_id: l.p.parent_product_id, price: l.unit, qty: l.qty })), ctx.upsell);
  if (up) {
    const l = rows[up.index];
    l.unit = up.unit;
    l.line = { unit_price: up.unit, qty: l.qty, promotional: true };
  }
  // Kits: grupos completos de peças elegíveis ganham o preço do kit; a linha do upsell fica de fora
  const kitted = new Set<number>();
  if (ctx.kits.length) {
    const k = applyKits(rows.map((l, i) => ({ product_id: l.p.id, parent_id: l.p.parent_product_id, price: l.unit, qty: l.qty, blocked: i === up?.index })), ctx.kits);
    rows.forEach((l, i) => {
      if (!k.kitted[i]) return;
      kitted.add(i);
      l.unit = k.units[i];
      l.line = { unit_price: k.units[i], qty: l.qty, promotional: true };
    });
  }
  if (!ctx.cfg.enabled) return;
  const r = applyQtyTiers(rows.map((l, i) => ({ price: l.unit, qty: l.qty, eligible: i !== up?.index && !kitted.has(i) && qtyEligible(ctx.cfg, ctx.ids, l.p.id, l.p.parent_product_id) })), ctx.cfg.tiers, ctx.cfg.unit);
  if (!r.tier) return;
  rows.forEach((l, i) => {
    if (!r.tiered[i]) return;
    l.unit = r.units[i];
    l.line = { unit_price: r.units[i], qty: l.qty, promotional: true };
  });
}

/** Lê os giros extras da roleta por produto (variações herdam do pai quando não têm valor próprio). */
async function loadExtraSpins(tenantId: string): Promise<Record<string, number>> {
  try {
    const { data, error } = await sb.from('products').select('id, live_extra_spins')
      .eq('tenant_id', tenantId).gt('live_extra_spins', 0).limit(2000);
    if (error) return {};
    const out: Record<string, number> = {};
    for (const p of data || []) out[String(p.id)] = Math.max(0, Math.floor(num(p.live_extra_spins)));
    // Variações herdam os giros do produto pai quando não têm valor próprio (mesma regra do SQL).
    const parentIds = Object.keys(out).map(Number);
    if (parentIds.length) {
      const { data: kids } = await sb.from('products').select('id, parent_product_id')
        .eq('tenant_id', tenantId).in('parent_product_id', parentIds).limit(5000);
      for (const k of kids || []) if (!(String(k.id) in out)) out[String(k.id)] = out[String(k.parent_product_id)] || 0;
    }
    return out;
  } catch {
    return {};
  }
}

// ===== Seção: Roleta, pré-cadastro e reconhecimento =====
// "Consultar meu prêmio": número do pedido + celular da compra. Devolve só os nomes dos prêmios sorteados.
// watch = a vitrine acompanhando o próprio pedido até o pagamento confirmar (abre a roleta sozinha): limite maior,
// contado por aparelho + pedido. Consulta manual ("Consultar meu prêmio"): 10 a cada 10 min por IP.
async function rouletteLookup(body: any, tenant: any, ip: string, watch = false) {
  const ipHash = ip && ip !== 'unknown' ? await sha256Hex(`${tenant.id}:${ip}`) : 'unknown';
  const orderId = Number(String(body.order_id ?? '').replace(/\D/g, ''));
  const rlKey = watch ? `live-roulette-watch:${ipHash}:${orderId}` : `live-roulette-lookup:${ipHash}`;
  if (!(await rateLimitOk(sb, rlKey, watch ? 60 : 10, 600))) {
    return fail('Muitas consultas. Aguarde alguns minutos e tente de novo.', 'RATE_LIMITED');
  }
  const phone = normPhone(body.phone);
  if (!Number.isSafeInteger(orderId) || orderId <= 0) return fail('Informe o número do pedido.', 'INVALID_ORDER');
  if (phone.length < 10 || phone.length > 11) return fail('Informe o celular da compra com DDD.', 'INVALID_PHONE');
  const { data: o } = await sb.from('orders').select('id, customer_phone, is_paid, is_cancelled, source')
    .eq('tenant_id', tenant.id).eq('id', orderId).maybeSingle();
  // Mesma resposta para "não existe" e "celular não bate": não revela pedidos de outras pessoas.
  if (!o || o.source !== 'live_shop' || !phoneVariants(phone).includes(normPhone(o.customer_phone))) {
    return fail('Não encontramos esse pedido com esse celular.', 'NOT_FOUND');
  }
  if (o.is_cancelled) return json({ ok: true, status: 'cancelled', prizes: [] });
  if (!o.is_paid) return json({ ok: true, status: 'unpaid', prizes: [] });
  // Completa giros que o gatilho do pagamento não conseguiu sortear (a função nunca duplica).
  try { await sb.rpc('live_roulette_draw', { p_order_id: orderId }); } catch { /* segue com o que já existe */ }
  const [{ data: rs }, { data: active }] = await Promise.all([
    sb.from('live_roulette_results').select('spin_index, prize_name')
      .eq('tenant_id', tenant.id).eq('order_id', orderId).order('spin_index', { ascending: true }),
    sb.from('live_roulette_prizes').select('name').eq('tenant_id', tenant.id).eq('is_active', true).order('sort').order('created_at').limit(10),
  ]);
  const prizes = (rs || []).map((r: any) => r.prize_name);
  // fatias da roda: prêmios ativos + os que saíram para ela + "Não foi dessa vez" (só nomes; quem decide é o sorteio já feito)
  const wheel = Array.from(new Set([...(active || []).map((p: any) => String(p.name)), ...prizes, 'Não foi dessa vez'])).slice(0, 12);
  const look = (await loadFeatures(tenant.id)).roleta;
  return json({ ok: true, status: 'paid', prizes, wheel, colors: look.colors ?? null, ring: look.ring ?? null });
}

// Pré-cadastro na entrada da vitrine: um lead por celular por loja (novo envio atualiza).
async function leadRegister(body: any, tenant: any, ip: string) {
  const features = await loadFeatures(tenant.id);
  if (!features.precadastro) return fail('Pré-cadastro desligado.', 'NOT_ENABLED');
  const v = validateLead(body);
  if (!v.ok) return fail(v.error, v.code);
  const ipHash = ip && ip !== 'unknown' ? await sha256Hex(`${tenant.id}:${ip}`) : null;
  if (!(await rateLimitOk(sb, `live-lead:${ipHash ?? 'unknown'}`, 10, 600))) {
    return fail('Muitas tentativas. Aguarde alguns minutos e tente de novo.', 'RATE_LIMITED');
  }
  const now = new Date().toISOString();
  const { error } = await sb.from('live_leads').upsert(
    { tenant_id: tenant.id, name: v.lead.name, phone: v.lead.phone, email: v.lead.email, consent_at: now, consent_version: LEAD_CONSENT_VERSION, ip_hash: ipHash, updated_at: now },
    { onConflict: 'tenant_id,phone' },
  );
  if (error) {
    console.error('[live-shop] lead_register:', error.message);
    return fail('Não foi possível salvar agora. Tente de novo.', 'SAVE_FAILED');
  }
  // Número da sorte (se ligado): gerado aqui, fixo por celular. Falha não impede a entrada na vitrine.
  let lucky_number: number | null = null;
  if (features.numero_sorte) {
    lucky_number = await assignLuckyNumber(sb, tenant.id, v.lead.phone);
    if (lucky_number == null) console.error('[live-shop] lead_register: número da sorte não gerado');
  }
  return json({ ok: true, lucky_number });
}

/** Ação recognize: reconhece a cliente pelo IP (hash) visto antes, se tiver menos de 60 dias e não estiver bloqueada. */
async function recognize(tenant: any, ip: string) {
  if (!ip || ip === 'unknown') return json({ ok: true, found: false });
  const ipHash = await sha256Hex(`${tenant.id}:${ip}`);
  const { data: v } = await sb.from('storefront_visitors').select('customer_phone, last_seen_at').eq('tenant_id', tenant.id).eq('ip_hash', ipHash).maybeSingle();
  if (!v?.customer_phone) return json({ ok: true, found: false });
  if (v.last_seen_at && Date.now() - new Date(v.last_seen_at).getTime() > RECOGNIZE_MAX_AGE_DAYS * 86400_000) return json({ ok: true, found: false });
  const phone = normPhone(v.customer_phone);
  const c = await findCustomer(tenant.id, phone);
  if (!c || c.is_blocked) return json({ ok: true, found: false });
  const { is_blocked: _b, id: _id, ...customer } = c;
  const complete = !!(customer.cep && customer.street && customer.number && customer.neighborhood && customer.city && customer.state);
  return json({ ok: true, found: true, complete, customer, via: 'ip' });
}

// ===== Seção: Cadastro da cliente =====
/** Ação customer_lookup: procura a cliente pelo celular (com limite de consultas) e diz se o cadastro está completo. */
async function customerLookup(body: any, tenant: any, ip: string) {
  const phone = normPhone(body.phone);
  if (phone.length < 10 || phone.length > 11) return fail('Informe o celular com DDD.', 'INVALID_PHONE');
  // Até 5 celulares diferentes a cada 10 min por aparelho (repetir o mesmo celular não conta).
  if (!(await lookupAllowed(sb, tenant.id, ip, cleanDeviceId(body.device_id), phone))) {
    return fail('Muitas consultas. Aguarde alguns minutos e tente de novo.', 'RATE_LIMITED');
  }
  const c = await findCustomer(tenant.id, phone);
  if (!c) return json({ ok: true, found: false, phone });
  if (c.is_blocked) return fail('Não foi possível continuar com este número. Fale com a loja.', 'BLOCKED');
  const { is_blocked: _b, id: cid, ...customer } = c;
  await touchVisitor(tenant.id, ip, phone, cid);
  const complete = !!(customer.cep && customer.street && customer.number && customer.neighborhood && customer.city && customer.state);
  return json({ ok: true, found: true, complete, customer });
}

// Juntar Pedidos no Mesmo Frete: mesma regra do checkout (pedido pago, não cancelado, criado dentro do prazo da loja).
async function mergeCheck(body: any, tenant: any, ip: string) {
  const phone = normPhone(body.phone);
  if (phone.length < 10 || phone.length > 11) return fail('Informe o celular com DDD.', 'INVALID_PHONE');
  if (!(await lookupAllowed(sb, tenant.id, ip, cleanDeviceId(body.device_id), phone))) {
    return fail('Muitas consultas. Aguarde alguns minutos e tente de novo.', 'RATE_LIMITED');
  }
  // devolve 0 quando a loja desligou a opção
  const { data: days, error: daysErr } = await sb.rpc('get_tenant_order_merge_days', { p_tenant_id: tenant.id });
  if (daysErr) console.error('[live-shop] merge_check dias:', daysErr.message);
  if (daysErr || num(days) <= 0) return json({ ok: true, eligible: false });
  const since = new Date(Date.now() - num(days) * 86_400_000).toISOString();
  const { data, error } = await sb.from('orders').select('id')
    .eq('tenant_id', tenant.id).in('customer_phone', phoneVariants(phone))
    .eq('is_paid', true).not('is_cancelled', 'is', true)
    .gte('created_at', since).limit(1);
  if (error) console.error('[live-shop] merge_check:', error.message);
  return json({ ok: true, eligible: !!data?.length });
}

/**
 * Ação customer_save: valida nome, CPF, e-mail e endereço e cria/atualiza o cadastro da cliente.
 * Cliente bloqueada não pode salvar.
 */
async function customerSave(body: any, tenant: any, ip: string) {
  const c = body.customer || {};
  const phone = normPhone(c.phone);
  const name = String(c.name ?? '').trim().slice(0, 200);
  const cep = digits(c.cep);
  const state = String(c.state ?? '').trim().toUpperCase().slice(0, 2);
  const cpf = digits(c.cpf);
  const email = String(c.email ?? '').trim().slice(0, 200);
  if (phone.length < 10 || phone.length > 11) return fail('Informe o celular com DDD.', 'INVALID_PHONE');
  if (name.length < 2 || /^[\d\s\-.\/()+]+$/.test(name)) return fail('Digite seu nome completo.', 'INVALID_NAME');
  if (!isValidCPF(cpf)) return fail('CPF inválido. Confira os números.', 'INVALID_CPF');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('E-mail inválido.', 'INVALID_EMAIL');
  const street = String(c.street ?? '').trim().slice(0, 200);
  const number = String(c.number ?? '').trim().slice(0, 20);
  const neighborhood = String(c.neighborhood ?? '').trim().slice(0, 120);
  const city = String(c.city ?? '').trim().slice(0, 120);
  if (cep.length !== 8 || !street || !number || !neighborhood || !city || state.length !== 2) {
    return fail('Preencha CEP, rua, número, bairro, cidade e estado.', 'INVALID_ADDRESS');
  }

  const existing = await findCustomer(tenant.id, phone);
  if (existing?.is_blocked) return fail('Não foi possível continuar com este número. Fale com a loja.', 'BLOCKED');

    // Dados a gravar (os mesmos para atualizar ou criar).
  const payload: Record<string, unknown> = {
    name, cpf, email: email || null, cep, street, number,
    complement: String(c.complement ?? '').trim().slice(0, 120) || null, neighborhood, city, state,
    updated_at: new Date().toISOString(),
  };
  let error;
  if (existing) {
    ({ error } = await sb.from('customers').update(payload).eq('tenant_id', tenant.id).in('phone', phoneVariants(phone)));
  } else {
    ({ error } = await sb.from('customers').insert({ tenant_id: tenant.id, phone, ...payload }));
  }
  if (error) { console.error('[live-shop] customer_save:', error.message); return fail('Não foi possível salvar seus dados. Tente novamente.', 'SAVE_ERROR'); }
  const saved = await findCustomer(tenant.id, phone);
  await touchVisitor(tenant.id, ip, phone, saved?.id);
  return json({ ok: true, phone });
}

// ===== Seção: Cupom, reserva e cancelamento =====
/** Ação coupon_check: confere o cupom com os preços reais (já com faixa, upsell e kits) e devolve o desconto. */
async function couponCheck(body: any, tenant: any, aff: any) {
  const coupon = await loadCoupon(tenant.id, body.code, aff?.id);
  if (!coupon) return json({ ok: true, valid: false, message: 'Cupom inválido ou expirado.' });
  const items = sanitizeItems(body.items);
  const products = await loadProducts(tenant.id, items.map((i) => i.product_id), aff?.id);
  const rows = items.filter((i) => products.get(i.product_id)).map((i) => {
    const p = products.get(i.product_id);
    return { p, qty: i.qty, unit: effectivePrice(p), line: { unit_price: effectivePrice(p), qty: i.qty, promotional: isPromo(p) } as Line };
  });
  applyQtyToLines(rows, await qtyContext(tenant.id));
  const r = computeCoupon(coupon, rows.map((l) => l.line));
  return json({ ok: true, valid: r.ok, discount: r.discount, message: r.message, code: coupon.code });
}

// Modo "reservar ao adicionar no carrinho": define a quantidade ABSOLUTA reservada para a sessão.
async function reserve(body: any, tenant: any, aff: any) {
  if (tenant.live_open_order === true || tenant.live_reserve_mode !== 'cart') return json({ ok: true, skipped: true });
  const sessionId = String(body.session_id ?? '').slice(0, 80);
  const productId = Number(body.product_id);
  const want = Math.max(0, Math.min(99, Math.floor(num(body.qty, 0))));
  if (!sessionId || !Number.isFinite(productId)) return fail('Requisição inválida.', 'BAD_REQUEST');

  const products = await loadProducts(tenant.id, [productId], aff?.id);
  const p = products.get(productId);
  if (!p || !p.is_active || !['LIVE', 'AMBOS'].includes(p.sale_type)) return fail('Produto indisponível.', 'NOT_AVAILABLE');

    // Compara o que a sessão já tinha reservado com o que quer agora e reserva/devolve só a diferença.
  const { data: cur } = await sb.from('live_cart_reservations').select('qty').eq('tenant_id', tenant.id).eq('session_id', sessionId).eq('product_id', productId).maybeSingle();
  const have = num(cur?.qty);
  const delta = want - have;

  if (delta > 0) {
    const { data: left, error } = await sb.rpc('reserve_product_stock', { p_product_id: productId, p_qty: delta });
    if (error || left === null || left === undefined) {
      const fresh = (await loadProducts(tenant.id, [productId], aff?.id)).get(productId);
      return fail('Estoque insuficiente para essa quantidade.', 'INSUFFICIENT_STOCK', { stock: num(fresh?.stock), reserved: have });
    }
  } else if (delta < 0) {
    await sb.rpc('release_product_stock', { p_product_id: productId, p_qty: -delta });
  }

    // Guarda a reserva da sessão (ou apaga, se zerou) com o prazo de expiração do carrinho.
  const expiresAt = new Date(Date.now() + Math.max(1, num(tenant.live_cart_minutes, 15)) * 60_000).toISOString();
  if (want === 0) {
    await sb.from('live_cart_reservations').delete().eq('tenant_id', tenant.id).eq('session_id', sessionId).eq('product_id', productId);
  } else {
    await sb.from('live_cart_reservations').upsert({ tenant_id: tenant.id, session_id: sessionId, product_id: productId, qty: want, expires_at: expiresAt }, { onConflict: 'tenant_id,session_id,product_id' });
  }
  // renova o prazo de todo o carrinho da sessão
  await sb.from('live_cart_reservations').update({ expires_at: expiresAt }).eq('tenant_id', tenant.id).eq('session_id', sessionId);
  return json({ ok: true, qty: want, expires_at: want === 0 ? null : expiresAt });
}

/**
 * Cancela um pedido pendente da Loja da Live (não pago, não cancelado, não "pagar na retirada") se o celular conferir.
 * Devolve o estoque antes. Devolve true se cancelou.
 */
async function cancelPending(tenantId: string, orderId: number, phone: string) {
  const { data: o } = await sb.from('orders').select('id, customer_phone, is_paid, is_cancelled, source, payment_method').eq('tenant_id', tenantId).eq('id', orderId).maybeSingle();
  if (!o || o.is_paid || o.is_cancelled || o.source !== 'live_shop') return false;
  // "Pagar na retirada" já confirmado: quem cancela é a loja, não a vitrine
  if ((o as any).payment_method === 'pay_on_pickup') return false;
  if (!phoneVariants(phone).includes(digits(o.customer_phone))) return false;
  await sb.rpc('restore_order_stock', { p_order_id: orderId });
  await sb.from('orders').update({ is_cancelled: true, cancellation_reason: 'Pedido da Loja da Live substituído ou cancelado pelo cliente' }).eq('id', orderId).eq('is_paid', false);
  return true;
}

/** Ação cancel_order: cancela o pedido pendente da cliente. */
async function cancelOrder(body: any, tenant: any) {
  const phone = normPhone(body.phone);
  const ok = await cancelPending(tenant.id, Number(body.order_id), phone);
  return json({ ok: true, cancelled: ok });
}

// ------------------------------- pedido aberto (carrinho = pedido pendente) -------------------------------
// O pedido nasce quando a cliente adiciona o primeiro item e acompanha o carrinho: item novo entra no pedido, item
// retirado sai dele, e o estoque segue a regra normal (reserva ao entrar no pedido, devolve ao sair ou ao cancelar).
// O evento continua INSTAGRAM_LIVE e a origem live_shop (mesmas etiquetas de sempre).
/** Procura o pedido aberto mais recente da cliente na Loja da Live (não pago, não cancelado, sem "pagar na retirada"). */
async function findOpenLiveOrder(tenantId: string, phone: string) {
  const { data } = await sb.from('orders')
    .select('id, cart_id, customer_phone, payment_link, observation, coupon_code, affiliate_id, affiliate_commission_percent')
    .eq('tenant_id', tenantId).eq('source', 'live_shop').eq('is_paid', false).eq('is_cancelled', false)
    .or('payment_method.is.null,payment_method.neq.pay_on_pickup')
    .in('customer_phone', phoneVariants(phone))
    .order('id', { ascending: false }).limit(1);
  return ((data && data[0]) as any) || null;
}

// Carrinho esvaziado: devolve o estoque e tira o pedido. Se nunca houve link de pagamento, apaga de vez; senao, cancela (fica o historico).
async function dropOpenOrder(order: any) {
  await sb.rpc('restore_order_stock', { p_order_id: order.id });
  let deleted = false;
  if (!order.payment_link) {
    const { error } = await sb.from('orders').delete().eq('id', order.id).eq('is_paid', false);
    if (!error) {
      await sb.from('cart_items').delete().eq('cart_id', order.cart_id);
      await sb.from('carts').delete().eq('id', order.cart_id);
      deleted = true;
    }
  }
  if (!deleted) {
    await sb.from('orders').update({ is_cancelled: true, cancellation_reason: 'Carrinho da Loja da Live esvaziado pelo cliente' }).eq('id', order.id).eq('is_paid', false);
  }
}

/**
 * Ações cart_sync e create_order (modo pedido aberto): deixa o pedido igual ao carrinho da tela.
 * Ajusta itens e estoque, recalcula valores (faixa, cupom, presente, promoção, afiliada) e devolve o estado final.
 * finalize = true quando a cliente vai pagar (grava a nota e conta o uso do cupom).
 */
async function syncOpenOrder(body: any, tenant: any, finalize: boolean, aff: any) {
  const phone = normPhone(body.phone);
  const items = sanitizeItems(body.items);
  if (phone.length < 10 || phone.length > 11) return fail('Informe o celular com DDD.', 'INVALID_PHONE');

  const customer = await findCustomer(tenant.id, phone);
  if (!customer) return fail('Complete seu cadastro para continuar.', 'NO_CUSTOMER');
  if (customer.is_blocked) return fail('Não foi possível continuar com este número. Fale com a loja.', 'BLOCKED');

  let order = await findOpenLiveOrder(tenant.id, phone);

  // carrinho vazio: sai tudo
  if (!items.length) {
    if (order) await dropOpenOrder(order);
    return json({ ok: true, order_id: null, items_state: [] });
  }

    // Carrega os produtos e separa os que ainda estão disponíveis na live.
  const products = await loadProducts(tenant.id, items.map((i) => i.product_id), aff?.id);
  const availableP = (p: any) => !!p && p.is_active && ['LIVE', 'AMBOS'].includes(p.sale_type);

  // itens atuais do pedido (se ja existe)
  let cartId: number | null = order?.cart_id ?? null;
  const curRows: any[] = cartId ? ((await sb.from('cart_items').select('id, product_id, qty, unit_price').eq('cart_id', cartId)).data || []) : [];
  const cur = new Map<number, any>(curRows.map((r) => [r.product_id, r]));

  // quer entrar um produto que nao esta mais na live: avisa; se ja estava no pedido, sai sozinho
  const want = new Map<number, number>();
  for (const it of items) {
    const p = products.get(it.product_id);
    if (!availableP(p)) {
      if (!cur.has(it.product_id)) return fail(`${p?.name || 'Um produto'} não está mais disponível.`, 'NOT_AVAILABLE', { product_id: it.product_id });
      continue; // estava no pedido e saiu da live: sai do pedido
    }
    want.set(it.product_id, it.qty);
  }
  if (!want.size) {
    if (order) await dropOpenOrder(order);
    return json({ ok: true, order_id: null, items_state: [] });
  }

  // cria o pedido aberto (carrinho + pedido) na primeira vez
  if (!order) {
    const today = brtToday();
    const { data: cart, error: cartErr } = await sb.from('carts').insert({
      tenant_id: tenant.id, customer_phone: phone, event_date: today, event_type: 'INSTAGRAM_LIVE', status: 'OPEN',
    }).select('id').single();
    if (cartErr || !cart) { console.error('[live-shop] cart aberto:', cartErr?.message); return fail('Não foi possível criar o pedido. Tente novamente.', 'ORDER_ERROR'); }
    const { data: created, error: orderErr } = await sb.from('orders').insert({
      tenant_id: tenant.id, cart_id: cart.id, customer_phone: phone, customer_name: customer.name,
      event_date: today, event_type: 'INSTAGRAM_LIVE', source: 'live_shop',
      total_amount: 0, is_paid: false, printed: false,
      item_added_message_sent: false, payment_confirmation_sent: false, is_cancelled: false,
      customer_cep: customer.cep, customer_street: customer.street, customer_number: customer.number,
      customer_complement: customer.complement, customer_neighborhood: customer.neighborhood,
      customer_city: customer.city, customer_state: customer.state,
    }).select('id, cart_id, customer_phone, payment_link, observation, coupon_code, affiliate_id, affiliate_commission_percent').single();
    if (orderErr || !created) {
      await sb.from('carts').delete().eq('id', cart.id);
      console.error('[live-shop] pedido aberto:', orderErr?.message);
      return fail('Não foi possível criar o pedido. Tente novamente.', 'ORDER_ERROR');
    }
    order = created as any;
    cartId = cart.id;
  }

  let changed = false;

  // 1) sai ou diminui (devolve estoque primeiro)
  for (const [pid, row] of cur) {
    const w = want.get(pid) ?? 0;
    if (w < num(row.qty)) {
      await sb.rpc('release_product_stock', { p_product_id: pid, p_qty: num(row.qty) - w });
      if (w === 0) await sb.from('cart_items').delete().eq('id', row.id);
      else await sb.from('cart_items').update({ qty: w }).eq('id', row.id);
      changed = true;
    }
  }

  // 2) entra ou aumenta (reserva atomica; o primeiro que chega leva)
  let problem: { product_id: number; max_qty: number; stock: number; limit?: any } | null = null;
  const finalQty = new Map<number, number>();
  for (const [pid, w] of want) {
    const p = products.get(pid);
    const held = Math.min(num(cur.get(pid)?.qty), w);
    let qty = held;
    if (w > held) {
      // Limite por cliente: não deixa passar do máximo da promoção
      const { data: lim } = await sb.rpc('purchase_limit_check', { p_tenant_id: tenant.id, p_phone: order.customer_phone || phone, p_product_id: pid, p_new_qty: w - held });
      if (lim && lim.allowed === false) {
        finalQty.set(pid, held);
        if (!problem) problem = { product_id: pid, max_qty: held + (Number(lim.remaining) || 0), stock: held + (Number(lim.remaining) || 0), limit: lim };
        if (held <= 0) continue;
        const unitHeld = effectivePrice(p);
        if (!cur.has(pid)) continue;
        await sb.from('cart_items').update({ qty: held, unit_price: unitHeld }).eq('id', cur.get(pid).id);
        continue;
      }
      const need = w - held;
      const { data: left, error } = await sb.rpc('reserve_product_stock', { p_product_id: pid, p_qty: need });
      if (error || left === null || left === undefined) {
        const fresh = (await loadProducts(tenant.id, [pid], aff?.id)).get(pid);
        if (!problem) problem = { product_id: pid, max_qty: held + Math.max(0, num(fresh?.stock)), stock: num(fresh?.stock) };
      } else {
        qty = w;
      }
    }
    finalQty.set(pid, qty);
    if (qty <= 0) continue;
    const unit = effectivePrice(p);
    if (cur.has(pid)) {
      if (qty !== num(cur.get(pid).qty)) changed = true;
      await sb.from('cart_items').update({ qty, unit_price: unit }).eq('id', cur.get(pid).id);
    } else {
      const { error: insErr } = await sb.from('cart_items').insert({
        tenant_id: tenant.id, cart_id: cartId, product_id: p.id, product_code: p.code, product_name: p.name,
        product_image_url: p.image_url, unit_price: unit, qty,
      });
      if (insErr) {
        await sb.rpc('release_product_stock', { p_product_id: pid, p_qty: qty });
        finalQty.set(pid, 0);
        console.error('[live-shop] item aberto:', insErr.message);
        if (!problem) problem = { product_id: pid, max_qty: 0, stock: 0 };
      } else {
        changed = true;
      }
    }
  }

  // ---- valores do pedido ----
  const lines = Array.from(finalQty.entries()).filter(([, q]) => q > 0).map(([pid, q]) => {
    const p = products.get(pid);
    return { pid, p, qty: q, unit: effectivePrice(p), line: { unit_price: effectivePrice(p), qty: q, promotional: isPromo(p) } as Line };
  });
  // preço por quantidade: as peças da faixa ganham o preço da faixa no próprio item (pagamento, roleta e ERP leem dali)
  applyQtyToLines(lines, await qtyContext(tenant.id));
  for (const l of lines) {
    if (l.unit === effectivePrice(l.p)) continue;
    await sb.from('cart_items').update({ unit_price: l.unit }).eq('cart_id', cartId).eq('product_id', l.pid);
    // a faixa mudou o valor que estava gravado: o link de pagamento antigo não vale mais
    const before = cur.get(l.pid);
    if (!before || num(before.unit_price) !== l.unit) changed = true;
  }
  const subtotal = round2(lines.reduce((sum, l) => sum + l.unit * l.qty, 0));

    // Cupom digitado; se não houver (ou for inválido), escolhe o automático que dá mais desconto.
  let couponCode: string | null = null, couponDiscount = 0, couponMessage: string | undefined, couponRow: any = null, couponAuto = false;
  if (body.coupon_code) {
    couponRow = await loadCoupon(tenant.id, body.coupon_code, aff?.id);
    const r = couponRow ? computeCoupon(couponRow, lines.map((l) => l.line)) : { ok: false, discount: 0, message: 'Cupom inválido ou expirado.' };
    if (r.ok) { couponCode = couponRow.code; couponDiscount = r.discount; } else { couponMessage = r.message; couponRow = null; }
  }
  if (!couponRow) {
    const { data: autos } = await scopeAffiliate(sb.from('coupons').select('*').eq('tenant_id', tenant.id).eq('channel', 'live').eq('is_active', true).eq('auto_apply', true), aff?.id);
    let best: { row: any; discount: number } | null = null;
    for (const c of autos || []) {
      const r = computeCoupon(c, lines.map((l) => l.line));
      if (r.ok && (!best || r.discount > best.discount)) best = { row: c, discount: r.discount };
    }
    if (best) { couponRow = best.row; couponCode = best.row.code; couponDiscount = best.discount; couponAuto = true; couponMessage = undefined; }
  }

    // Presente: o de maior valor mínimo que o subtotal alcança e ainda tem saldo.
  let giftName: string | null = null;
  const { data: gifts } = await sb.from('gifts').select('name, minimum_purchase_amount, auto_apply, quantity').eq('tenant_id', tenant.id).eq('channel', 'live').eq('is_active', true).order('minimum_purchase_amount', { ascending: false });
  const giftsLeft = await giftsWithLeft(tenant.id, (gifts || []).filter((g: any) => g.auto_apply !== false && subtotal >= num(g.minimum_purchase_amount)), order.id);
  const gift = giftsLeft.find((g: any) => g.left !== 0);
  if (gift) giftName = gift.name;

    // Desconto total = cupom + promoção; monta a atualização do pedido.
  const promo = livePromoDiscount(lines, await loadLivePromos(tenant.id));
  const discount = round2(couponDiscount + promo.total);
  const total = round2(Math.max(0, subtotal - discount));
  const note = String(body.note ?? '').trim().slice(0, 300);
  const patch: Record<string, unknown> = {
    total_amount: total, coupon_code: promoLabel(couponCode, promo.total), coupon_discount: discount || null, gift_name: giftName,
    customer_name: customer.name,
    customer_cep: customer.cep, customer_street: customer.street, customer_number: customer.number,
    customer_complement: customer.complement, customer_neighborhood: customer.neighborhood,
    customer_city: customer.city, customer_state: customer.state,
  };
  // afiliada: o pedido guarda quem trouxe a venda e o percentual combinado (a primeira afiliada fica); a comissão é sobre o valor depois do desconto
  const orderAffId = order.affiliate_id || aff?.id || null;
  if (orderAffId) {
    const pct = order.affiliate_id ? num(order.affiliate_commission_percent) : num(aff?.commission_percent);
    patch.affiliate_id = orderAffId;
    patch.affiliate_commission_percent = pct;
    patch.affiliate_commission_amount = round2(Math.max(0, subtotal - discount) * pct / 100);
  }
  // o carrinho mudou: o link de pagamento antigo (com o valor antigo) nao vale mais
  if (changed && order.payment_link) patch.payment_link = null;
  if (finalize && note) patch.observation = `Nota do cliente: ${note}`;
  await sb.from('orders').update(patch).eq('id', order.id).eq('is_paid', false);

  // cupom usado: conta ao fechar o pedido (primeira vez com este valor de carrinho)
  if (finalize && couponRow && (changed || !order.payment_link)) {
        // ATENÇÃO: soma 1 ao uso do cupom lendo o valor antigo; dois pedidos ao mesmo tempo podem contar só um uso.
    await sb.from('coupons').update({ used_count: num(couponRow.used_count) + 1 }).eq('id', couponRow.id);
  }

    // Se algum produto não pôde entrar (estoque ou limite), devolve o aviso com o estado atual dos itens.
  const itemsState = lines.map((l) => ({ product_id: l.pid, qty: l.qty }));
  if (problem) {
    const lp = products.get(problem.product_id);
    if (problem.limit) {
      const hit = { max: Number(problem.limit.max) || 0, scope: problem.limit.scope === 'combined' ? 'combined' as const : 'per_product' as const, remaining: Number(problem.limit.remaining) || 0, code: lp?.code || '', name: lp?.name || '' };
      return fail(purchaseLimitCustomerMessage(hit).replace(/\*/g, ''), 'INSUFFICIENT_STOCK',
        { product_id: problem.product_id, stock: problem.stock, max_qty: problem.max_qty, items_state: itemsState, reason: 'purchase_limit' });
    }
    return fail(`Estoque insuficiente de ${products.get(problem.product_id)?.name || 'um produto'}.`, 'INSUFFICIENT_STOCK',
      { product_id: problem.product_id, stock: problem.stock, max_qty: problem.max_qty, items_state: itemsState });
  }
  if (!lines.length) {
    await dropOpenOrder(order);
    return json({ ok: true, order_id: null, items_state: [] });
  }
  return json({
    ok: true, order_id: order.id, cart_id: cartId, subtotal, coupon_code: couponCode, coupon_discount: couponDiscount,
    promo_discount: promo.total, promo_lines: promo.linhas,
    coupon_message: couponMessage, coupon_auto: couponAuto, gift_name: giftName, total, items_state: itemsState,
    items: lines.map((l) => ({ product_name: l.p.name, product_code: l.p.code, qty: l.qty, unit_price: l.unit })),
  });
}

// O que ja esta no pedido aberto da cliente (para ela ver o mesmo carrinho ao voltar, ou em outro aparelho)
/** Ação cart_state: devolve os itens do pedido aberto da cliente para a tela remontar o carrinho. */
async function cartState(body: any, tenant: any, aff: any) {
  const phone = normPhone(body.phone);
  if (phone.length < 10 || phone.length > 11) return json({ ok: true, order_id: null, lines: [] });
  const order = await findOpenLiveOrder(tenant.id, phone);
  if (!order) return json({ ok: true, order_id: null, lines: [] });
  const { data: rows } = await sb.from('cart_items').select('product_id, qty').eq('cart_id', order.cart_id);
  const ids = (rows || []).map((r: any) => r.product_id);
  const prods = await loadProducts(tenant.id, ids, aff?.id);
  const parentIds = Array.from(new Set(Array.from(prods.values()).map((p: any) => p.parent_product_id).filter(Boolean))) as number[];
  const parents = await loadProducts(tenant.id, parentIds, aff?.id);
  const lines = (rows || []).flatMap((r: any) => {
    const p = prods.get(r.product_id);
    if (!p) return [];
    const parent = p.parent_product_id ? parents.get(p.parent_product_id) : null;
    return [{
      product_id: p.id, qty: num(r.qty), code: (parent || p).code, name: (parent || p).name,
      label: parent ? ([p.color, p.size].filter(Boolean).join(' / ') || p.code) : '',
      image_url: p.image_url || parent?.image_url || null, price: effectivePrice(p), was: wasPrice(p),
      stock: num(p.stock) + num(r.qty),
    }];
  });
  // o pedido guarda "CUPOM+BOGO"/"BOGO" quando teve promoção: para a vitrine volta só o código do cupom
  const baseCode = String(order.coupon_code || '').split('+')[0].trim();
  return json({ ok: true, order_id: order.id, coupon_code: baseCode && baseCode !== 'BOGO' ? baseCode : null, lines });
}

// ===== Seção: Ação create_order (pedido pendente) =====
/**
 * Cria o pedido pendente da Loja da Live: valida cliente e produtos, reserva estoque, calcula valores
 * (faixa, cupom, presente, promoção, afiliada) e grava carrinho, itens e pedido. Em loja com pedido aberto, só finaliza.
 */
async function createOrder(body: any, tenant: any, ip: string, aff: any) {
  // Loja com pedido aberto: o pedido ja existe (criado ao adicionar no carrinho). Aqui so fecha os valores e segue para o pagamento.
  if (tenant.live_open_order === true) return await syncOpenOrder(body, tenant, true, aff);
    // Validações básicas: celular, carrinho com itens e cliente cadastrada e não bloqueada.
  const phone = normPhone(body.phone);
  const sessionId = String(body.session_id ?? '').slice(0, 80);
  const items = sanitizeItems(body.items);
  if (phone.length < 10 || phone.length > 11) return fail('Informe o celular com DDD.', 'INVALID_PHONE');
  if (!items.length) return fail('Seu carrinho está vazio.', 'EMPTY_CART');

  const customer = await findCustomer(tenant.id, phone);
  if (!customer) return fail('Complete seu cadastro para continuar.', 'NO_CUSTOMER');
  if (customer.is_blocked) return fail('Não foi possível continuar com este número. Fale com a loja.', 'BLOCKED');

    // Se a tela pediu para substituir um pedido anterior, cancela ele antes.
  if (body.replace_order_id) await cancelPending(tenant.id, Number(body.replace_order_id), phone);

    // Todos os produtos precisam continuar ativos e à venda na live.
  const products = await loadProducts(tenant.id, items.map((i) => i.product_id), aff?.id);
  for (const it of items) {
    const p = products.get(it.product_id);
    if (!p || !p.is_active || !['LIVE', 'AMBOS'].includes(p.sale_type)) {
      return fail(`${p?.name || 'Um produto'} não está mais disponível.`, 'NOT_AVAILABLE', { product_id: it.product_id });
    }
  }

  const limitFail = await checkPurchaseLimits(tenant.id, phone, items, products);
  if (limitFail) return limitFail;

  // ---- estoque: o primeiro que chega leva (reservas atômicas, com desfazer em caso de falha) ----
  const reservedNow: Array<{ product_id: number; qty: number }> = [];
  const undo = async () => { for (const r of reservedNow) await sb.rpc('release_product_stock', { p_product_id: r.product_id, p_qty: r.qty }); };

  let sessionRows: any[] = [];
    // No modo "reservar ao adicionar", aproveita o que a sessão já tinha reservado.
  if (tenant.live_reserve_mode === 'cart' && sessionId) {
    const { data } = await sb.from('live_cart_reservations').select('product_id, qty').eq('tenant_id', tenant.id).eq('session_id', sessionId);
    sessionRows = data || [];
  }
  const alreadyReserved = new Map<number, number>(sessionRows.map((r) => [r.product_id, num(r.qty)]));

  for (const it of items) {
    const have = alreadyReserved.get(it.product_id) || 0;
    const need = it.qty - have;
    if (need > 0) {
      const { data: left, error } = await sb.rpc('reserve_product_stock', { p_product_id: it.product_id, p_qty: need });
      if (error || left === null || left === undefined) {
        await undo();
        const fresh = (await loadProducts(tenant.id, [it.product_id], aff?.id)).get(it.product_id);
        return fail(`Estoque insuficiente de ${products.get(it.product_id).name}.`, 'INSUFFICIENT_STOCK', { product_id: it.product_id, stock: num(fresh?.stock) });
      }
      reservedNow.push({ product_id: it.product_id, qty: need });
    } else if (need < 0) {
      await sb.rpc('release_product_stock', { p_product_id: it.product_id, p_qty: -need });
    }
  }
  // sobras de reserva de itens que não foram para o pedido voltam ao estoque
  const inOrder = new Set(items.map((i) => i.product_id));
  for (const r of sessionRows) if (!inOrder.has(r.product_id)) await sb.rpc('release_product_stock', { p_product_id: r.product_id, p_qty: r.qty });

  // ---- valores ----
  const lines = items.map((it) => {
    const p = products.get(it.product_id);
    return { it, p, qty: it.qty, unit: effectivePrice(p), line: { unit_price: effectivePrice(p), qty: it.qty, promotional: isPromo(p) } as Line };
  });
  // preço por quantidade: as peças da faixa ganham o preço da faixa no próprio item (pagamento, roleta e ERP leem dali)
  applyQtyToLines(lines, await qtyContext(tenant.id));
  const subtotal = round2(lines.reduce((s, l) => s + l.unit * l.it.qty, 0));

  let couponCode: string | null = null, couponDiscount = 0, couponMessage: string | undefined, couponRow: any = null, couponAuto = false;
  if (body.coupon_code) {
    couponRow = await loadCoupon(tenant.id, body.coupon_code, aff?.id);
    const r = couponRow ? computeCoupon(couponRow, lines.map((l) => l.line)) : { ok: false, discount: 0, message: 'Cupom inválido ou expirado.' };
    if (r.ok) { couponCode = couponRow.code; couponDiscount = r.discount; } else { couponMessage = r.message; couponRow = null; }
  }
  // Sem cupom digitado (ou inválido): aplica sozinho o cupom "automático" que dá o maior desconto para este pedido.
  if (!couponRow) {
    const { data: autos } = await scopeAffiliate(sb.from('coupons').select('*').eq('tenant_id', tenant.id).eq('channel', 'live').eq('is_active', true).eq('auto_apply', true), aff?.id);
    let best: { row: any; discount: number } | null = null;
    for (const c of autos || []) {
      const r = computeCoupon(c, lines.map((l) => l.line));
      if (r.ok && (!best || r.discount > best.discount)) best = { row: c, discount: r.discount };
    }
    if (best) { couponRow = best.row; couponCode = best.row.code; couponDiscount = best.discount; couponAuto = true; couponMessage = undefined; }
  }

  let giftName: string | null = null;
  const { data: gifts } = await sb.from('gifts').select('name, minimum_purchase_amount, auto_apply, quantity').eq('tenant_id', tenant.id).eq('channel', 'live').eq('is_active', true).order('minimum_purchase_amount', { ascending: false });
  const giftsLeft = await giftsWithLeft(tenant.id, (gifts || []).filter((g: any) => g.auto_apply !== false && subtotal >= num(g.minimum_purchase_amount)));
  const gift = giftsLeft.find((g: any) => g.left !== 0);
  if (gift) giftName = gift.name;

  const promo = livePromoDiscount(lines.map((l) => ({ p: l.p, qty: l.it.qty, unit: l.unit })), await loadLivePromos(tenant.id));
  const discount = round2(couponDiscount + promo.total);

  // ---- pedido pendente (carrinho + itens + pedido) ----
  const today = brtToday();
  const { data: cart, error: cartErr } = await sb.from('carts').insert({
    tenant_id: tenant.id, customer_phone: phone, event_date: today, event_type: 'INSTAGRAM_LIVE', status: 'OPEN',
  }).select('id').single();
  if (cartErr || !cart) { await undo(); console.error('[live-shop] cart:', cartErr?.message); return fail('Não foi possível criar o pedido. Tente novamente.', 'ORDER_ERROR'); }

    // Desfaz tudo (pedido, itens, carrinho e reservas) se algum passo seguinte falhar.
  const rollbackAll = async (cartId: number, orderId?: number) => {
    if (orderId) await sb.from('orders').delete().eq('id', orderId);
    await sb.from('cart_items').delete().eq('cart_id', cartId);
    await sb.from('carts').delete().eq('id', cartId);
    await undo();
  };

  const note = String(body.note ?? '').trim().slice(0, 300);
  const { data: order, error: orderErr } = await sb.from('orders').insert({
    tenant_id: tenant.id, cart_id: cart.id, customer_phone: phone, customer_name: customer.name,
    event_date: today, event_type: 'INSTAGRAM_LIVE', source: 'live_shop',
    total_amount: round2(Math.max(0, subtotal - discount)), is_paid: false, printed: false,
    item_added_message_sent: false, payment_confirmation_sent: false, is_cancelled: false,
    coupon_code: promoLabel(couponCode, promo.total), coupon_discount: discount || null, gift_name: giftName,
    observation: note ? `Nota do cliente: ${note}` : null,
    ...(aff ? {
      affiliate_id: aff.id, affiliate_commission_percent: num(aff.commission_percent),
      affiliate_commission_amount: round2(Math.max(0, subtotal - discount) * num(aff.commission_percent) / 100),
    } : {}),
    customer_cep: customer.cep, customer_street: customer.street, customer_number: customer.number,
    customer_complement: customer.complement, customer_neighborhood: customer.neighborhood,
    customer_city: customer.city, customer_state: customer.state,
  }).select('id').single();
  if (orderErr || !order) { await rollbackAll(cart.id); console.error('[live-shop] order:', orderErr?.message); return fail('Não foi possível criar o pedido. Tente novamente.', 'ORDER_ERROR'); }

  const { error: itemsErr } = await sb.from('cart_items').insert(lines.map((l) => ({
    tenant_id: tenant.id, cart_id: cart.id, product_id: l.p.id, product_code: l.p.code, product_name: l.p.name,
    product_image_url: l.p.image_url, unit_price: l.unit, qty: l.it.qty,
  })));
  if (itemsErr) { await rollbackAll(cart.id, order.id); console.error('[live-shop] items:', itemsErr.message); return purchaseLimitFail(itemsErr) || fail('Não foi possível criar o pedido. Tente novamente.', 'ORDER_ERROR'); }

  // a reserva do carrinho virou pedido
  if (sessionRows.length) await sb.from('live_cart_reservations').delete().eq('tenant_id', tenant.id).eq('session_id', sessionId);
    // ATENÇÃO: o uso do cupom é somado lendo o valor antigo (pode perder contagem com pedidos simultâneos).
  if (couponRow) await sb.from('coupons').update({ used_count: num(couponRow.used_count) + 1 }).eq('id', couponRow.id);
  await touchVisitor(tenant.id, ip, phone, customer.id);

  return json({
    ok: true, order_id: order.id, cart_id: cart.id, subtotal, coupon_code: couponCode, coupon_discount: couponDiscount,
    promo_discount: promo.total, promo_lines: promo.linhas,
    coupon_message: couponMessage, coupon_auto: couponAuto, gift_name: giftName, total: round2(Math.max(0, subtotal - discount)),
    items: lines.map((l) => ({ product_name: l.p.name, product_code: l.p.code, qty: l.it.qty, unit_price: l.unit })),
  });
}

// ===== Seção: Roteador das ações (entrada principal) =====
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({} as any));
    const tenant = await getTenant(body.tenant_slug);
    if (!tenant) return fail('Loja não encontrada.', 'TENANT_NOT_FOUND');
    // Desativada à mão OU a hora agendada para sair do ar já passou (vale na hora, sem depender do cron)
    const closeAtMs = tenant.live_shop_close_at ? Date.parse(tenant.live_shop_close_at) : NaN;
    const closedBySchedule = Number.isFinite(closeAtMs) && Date.now() >= closeAtMs;
    // enable_loja_live = Loja da Live liberada para a empresa (Configurações > Empresas): desligada, o link público também sai do ar
    if (tenant.live_shop_enabled === false || tenant.enable_loja_live === false || closedBySchedule) return fail('A vitrine da live está indisponível no momento.', 'LIVE_DISABLED');
    // ref = link da afiliada aberto agora (define a vitrine); attr_ref = afiliada lembrada no aparelho (só atribui a venda, preços e cupons)
    const affView = await getAffiliate(tenant, body.ref);
    const aff = affView || (await getAffiliate(tenant, body.attr_ref));
        // Cada ação da tela chama a função correspondente; catalog e catalog_version passam pelo cache curto.
    switch (body.action) {
      case 'catalog':
      case 'catalog_version': {
        const key = JSON.stringify([
          body.action, tenant.id, affView?.id ?? '', aff?.id ?? '',
          Math.max(0, Math.floor(num(body.offset, 0))), Math.floor(num(body.limit, 60)), String(body.q ?? '').trim().toLowerCase(),
        ]);
        return await cachedCatalogResponse(key, () => body.action === 'catalog'
          ? catalog(body, tenant, affView, aff)
          : (async () => json({ ok: true, version: await catalogVersion(tenant, aff) }))());
      }
      case 'recognize': return await recognize(tenant, clientIp(req));
      case 'lead_register': return await leadRegister(body, tenant, clientIp(req));
      case 'recent_sales': return await recentSales(tenant);
      case 'roulette_lookup': return await rouletteLookup(body, tenant, clientIp(req));
      case 'roulette_watch': return await rouletteLookup(body, tenant, clientIp(req), true);
      case 'customer_lookup': return await customerLookup(body, tenant, clientIp(req));
      case 'customer_save': return await customerSave(body, tenant, clientIp(req));
      case 'merge_check': return await mergeCheck(body, tenant, clientIp(req));
      case 'coupon_check': return await couponCheck(body, tenant, aff);
      case 'reserve': return await reserve(body, tenant, aff);
      case 'create_order': return await createOrder(body, tenant, clientIp(req), aff);
      case 'cart_sync': return tenant.live_open_order === true ? await syncOpenOrder(body, tenant, false, aff) : fail('Ação indisponível.', 'NOT_ENABLED');
      case 'cart_state': return tenant.live_open_order === true ? await cartState(body, tenant, aff) : json({ ok: true, order_id: null, lines: [] });
      case 'cancel_order': return await cancelOrder(body, tenant);
      default: return fail('Ação inválida.', 'BAD_ACTION');
    }
  } catch (e: any) {
    console.error('[live-shop] erro inesperado:', e?.message || e);
    return fail('Erro inesperado. Tente novamente.', 'UNEXPECTED');
  }
});
