/**
 * Arquivo: live-shop.ts
 * Biblioteca da vitrine pública "Loja da Live" (/t/:slug/live) no navegador da cliente.
 * Quem usa: telas em src/pages/live/ (LiveShop, FinalizarPedido, LeadGate, PrizeLookup...), AffiliatePortal e InstagramIntegration.
 * O que tem: tipos dos dados que a Edge Function live-shop devolve, formatadores (telefone, CPF, CEP, R$),
 * a chamada liveApi (supabase.functions.invoke('live-shop')), prévia de cupom (mesma regra de _shared/coupon-rules.ts)
 * e o cálculo de frete da live (ViaCEP + tabela app_settings/tenant_shipping_defaults + Edge Functions de cada transportadora).
 * Regra: os valores daqui são só para mostrar; o servidor (live-shop) recalcula tudo na hora de fechar o pedido.
 */
import { supabase } from '@/integrations/supabase/client';
import { fetchCustomShippingOptions } from '@/hooks/useCustomShippingOptions';
import { getActiveShippingIntegrations, shippingProviderLabel, type ActiveShippingIntegration, type ShippingProvider } from '@/lib/shipping-utils';
import { addDeliveryDays, loadExtraDeliveryDays } from '@/lib/shipping-days';
import { computeCouponDiscount } from '../../supabase/functions/_shared/coupon-rules.ts';
import type { QtyFreeShip, QtyPricingConfig } from '@/lib/live-qty-tiers';

// ---------------------------------------------------------------- tipos
/** Variação de um produto (cor/tamanho) com preço, preço "de" (was) e estoque. */
export interface LiveVariant {
  id: number;
  label: string;
  color?: string | null;
  size?: string | null;
  stock: number;
  price: number;
  was: number | null;
  image_url: string | null;
}

/** Card de produto da vitrine (produto simples ou com variações). */
export interface LiveProduct {
  key: string;
  id: number;
  code: string;
  name: string;
  image_url: string | null;
  is_live: boolean;
  price: number;
  was: number | null;
  price_from?: boolean;
  stock: number;
  variants: LiveVariant[];
  // produto simples: cor e tamanho do próprio cadastro (com variações, vêm de cada variação)
  color?: string | null;
  size?: string | null;
}

/** Cupom disponível na live (percentual, fixo ou progressivo). */
export interface LiveCoupon {
  code: string;
  discount_type: string;
  discount_value: number;
  min_purchase_amount: number;
  min_items_quantity: number;
  // Faixa por valor (min_value/max_value) ou, quando tem min_qty, por quantidade de produtos (min_qty/max_qty)
  progressive_tiers: Array<{ min_value: number; max_value: number | null; discount: number; min_qty?: number | null; max_qty?: number | null }> | null;
  apply_to_promotional: boolean;
  auto_apply?: boolean;
  description?: string | null;
  expires_at: string | null;
}

/** Tudo que a vitrine recebe ao abrir: loja, cupons, presentes, frete, pagamento, recursos ligados, kits etc. */
export interface LiveCatalogMeta {
  tenant: { id: string; name: string; slug: string; logo_url: string | null; primary_color: string | null };
  coupons: LiveCoupon[];
  gifts: Array<{ name: string; minimum_purchase_amount: number; /** brindes restantes (null = sem limite) */ left?: number | null; image_url?: string | null }>;
  shipping_hints: Array<{ name: string; price: number; free_min: number | null; pickup: boolean }>;
  payment: { pix: boolean; card: boolean; pay_on_pickup?: boolean; pix_discount_percent: number; requires_email?: boolean; card_installments?: { max: number; max_without_interest: number; min_value: number } | null };
  settings: { reserve_mode: 'order' | 'cart'; cart_minutes: number; close_at?: string | null; open_order?: boolean };
  /** Afiliada do link aberto (ou lembrada no aparelho): o frete grátis dela vale só no link dela. */
  affiliate?: { name: string; code: string; free_ship_min: number | null } | null;
  /** Ofertas relâmpago no ar (até 2): o card traz o preço da oferta; "now" é o relógio do servidor (para a contagem não depender do aparelho). */
  flashes?: Array<{ item: LiveProduct; price: number; ends_at: string; now: string }>;
  /** Liga/desliga dos recursos da vitrine (painel > Loja da Live). Ausente = tudo desligado. */
  features?: LiveFeatures;
  /** Roleta: giros extras por unidade, por id do produto ou da variação. */
  roulette_extra?: Record<string, number>;
  /** Preço por quantidade em "produtos selecionados": ids (produto e variações) que entram na faixa. */
  qty_tier_ids?: number[];
  /** Upsell: card do produto da oferta (null se saiu da live ou sem estoque). */
  upsell_item?: LiveProduct | null;
  /** "Mostrando agora": produto em destaque escolhido no painel (um por vez). */
  showing?: { item: LiveProduct; since: string | null } | null;
  /** Selos dinâmicos por card (id do produto pai ou avulso); text = cor do texto já com contraste. */
  badges?: Record<string, Array<{ name: string; color: string; text: string }>>;
  /** Kits com escolha das peças: regra (product_ids = modelos + variações) e cards dos modelos com estoque. */
  kits?: Array<{ id: string; name: string; pieces: number; price: number; product_ids: number[]; all?: boolean; items: LiveProduct[] }>;
  // promoções "leve X pague Y"/progressiva que valem na live + categoria de cada produto/variação (id -> categoria)
  live_promos?: { list: Array<Record<string, unknown>>; cat: Record<string, string | number> };
}

/** Recursos da vitrine que a lojista liga/desliga no painel (Loja da Live). */
export interface LiveFeatures {
  precadastro?: boolean;
  /** só vale com o pré-cadastro ligado */
  numero_sorte?: boolean;
  roleta?: { enabled: boolean; mode: 'per_order' | 'per_value'; step: number; max: number; colors?: string[]; ring?: string };
  /** preço por quantidade + frete grátis por itens (ver src/lib/live-qty-tiers.ts) */
  qtd?: QtyPricingConfig;
  /** prova social: aviso "[nome] comprou [item]" com vendas reais */
  prova_social?: { enabled: boolean; interval_sec: number };
  /** cupom da live em destaque no topo, com botão Copiar */
  cupom_destaque?: { enabled: boolean; code: string };
  /** upsell "Só aparece uma vez": produto e desconto (%) da oferta */
  upsell?: { enabled: boolean; product_id: number; discount_pct: number };
  /** card "Mostrando agora" */
  mostrando_agora?: { enabled: boolean };
  /** barra fixa do rodapé com total e "Você economiza" */
  barra_rodape?: { enabled: boolean };
  /** selos dinâmicos e o automático "Mais vendido" */
  selos?: { enabled: boolean; mais_vendido: boolean };
  /** kit com escolha das peças */
  kits?: { enabled: boolean };
}

/** Dados da cliente preenchidos no checkout da live. */
export interface LiveCustomer {
  name: string;
  phone: string;
  cpf: string;
  email: string;
  cep: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
}

/** Uma linha do carrinho da live (produto/variação + quantidade + cópia dos dados para mostrar). */
export interface CartLine {
  product_id: number;
  qty: number;
  // Snapshot para exibir o carrinho sem refazer consultas
  code: string;
  name: string;
  label: string;
  image_url: string | null;
  price: number;
  was: number | null;
  stock: number;
}

/** Uma opção de frete mostrada para a cliente (transportadora ou frete da própria loja). */
export interface ShippingOption {
  id: string;
  name: string;
  company: string;
  price: number;
  delivery_time: string;
  /** Id do serviço na transportadora (sem prefixo). Só existe nas opções vindas de integração. */
  raw_id?: string;
  /** Integração de frete de onde a opção veio (gravada no pedido). */
  provider?: ShippingProvider;
}

// Endereço público que o cliente usa (independe do domínio em que o lojista está logado).
export const LIVE_SHOP_PUBLIC_BASE = 'https://app.cartzy.com.br';
export const liveShopUrl = (slug: string) => `${LIVE_SHOP_PUBLIC_BASE}/t/${slug}/live`;

// ---------------------------------------------------------------- utilidades
/** Formata número como "R$ 12,34". */
export const brl = (v: number) => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',');

/** Deixa só os números. */
export function onlyDigits(v: string) {
  return (v || '').replace(/\D/g, '');
}

/** Formata telefone enquanto digita: (31) 99999-9999. */
export function formatPhone(v: string) {
  const d = onlyDigits(v).slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/** Formata CPF enquanto digita: 000.000.000-00. */
export function formatCpf(v: string) {
  const d = onlyDigits(v).slice(0, 11);
  return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
}

/** Formata CEP enquanto digita: 00000-000. */
export function formatCep(v: string) {
  const d = onlyDigits(v).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

/** Tira zeros da frente e o 55 (Brasil) do telefone, deixando DDD + número. */
export function normalizeLocalPhone(v: string) {
  let d = onlyDigits(v).replace(/^0+/, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  return d;
}

// ---------------------------------------------------------------- API
// Afiliada: `view` = link aberto agora (define a vitrine); `attr` = lembrada no aparelho (só atribui a venda, preços e cupons).
let liveRefs: { view: string | null; attr: string | null } = { view: null, attr: null };
export function setLiveRefs(refs: { view: string | null; attr: string | null }) { liveRefs = refs; }

// Id deste navegador (sem dado pessoal): o servidor usa junto com o IP para limitar as consultas de celular.
let deviceIdMemo: string | null = null;
export function liveDeviceId(): string {
  if (deviceIdMemo) return deviceIdMemo;
  let id = '';
  try { id = localStorage.getItem('live_device_id') || ''; } catch { /* sem storage */ }
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) {
    id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    try { localStorage.setItem('live_device_id', id); } catch { /* sem storage */ }
  }
  deviceIdMemo = id;
  return id;
}

/**
 * Chama a Edge Function live-shop com a ação pedida (ex.: catálogo, carrinho, finalizar).
 * Sempre envia: slug da loja, afiliada (ref/attr_ref) e id do aparelho. Devolve o "data" da resposta ou lança erro.
 */
export async function liveApi<T = any>(action: string, tenantSlug: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('live-shop', {
    body: { action, tenant_slug: tenantSlug, ref: liveRefs.view, attr_ref: liveRefs.attr, device_id: liveDeviceId(), ...payload },
  });
  if (error) throw new Error(error.message || 'Falha de conexão');
  return data as T;
}

// ---------------------------------------------------------------- cálculos (espelham o servidor; o servidor recalcula)
/** Total de uma linha (preço x quantidade). */
export function lineTotal(l: CartLine) {
  return l.price * l.qty;
}

/** Soma do carrinho com os preços atuais, arredondada em centavos. */
export function cartSubtotal(lines: CartLine[]) {
  return Math.round(lines.reduce((s, l) => s + lineTotal(l), 0) * 100) / 100;
}

/** Soma do carrinho pelo preço "de" (antes da promoção), para mostrar a economia. */
export function cartOriginal(lines: CartLine[]) {
  return Math.round(lines.reduce((s, l) => s + (l.was || l.price) * l.qty, 0) * 100) / 100;
}

/** Prévia do desconto de um cupom neste carrinho (ok, valor e mensagem de erro). */
export function previewCoupon(coupon: LiveCoupon | undefined, lines: CartLine[]): { ok: boolean; discount: number; message?: string } {
  if (!coupon) return { ok: false, discount: 0, message: 'Cupom inválido ou expirado.' };
  // Mesma regra do servidor (supabase/functions/_shared/coupon-rules.ts)
  return computeCouponDiscount(coupon, lines.map((l) => ({ unitPrice: l.price, qty: l.qty, promotional: !!l.was })));
}

/** Cupom marcado como "automático" que dá o maior desconto para este carrinho (igual ao cálculo do servidor). */
export function bestAutoCoupon(coupons: LiveCoupon[] | undefined, lines: CartLine[]): { coupon: LiveCoupon; discount: number } | null {
  let best: { coupon: LiveCoupon; discount: number } | null = null;
  for (const c of coupons || []) {
    if (!c.auto_apply) continue;
    const r = previewCoupon(c, lines);
    if (r.ok && (!best || r.discount > best.discount)) best = { coupon: c, discount: r.discount };
  }
  return best;
}

/** Texto do cupom para a tela: título ("10% OFF") e regras (mínimo, faixas, promocionais). */
export function describeCoupon(c: LiveCoupon) {
  let title = '';
  if (c.discount_type === 'percentage') title = `${c.discount_value}% OFF`;
  else if (c.discount_type === 'fixed') title = `${brl(c.discount_value)} OFF`;
  else title = 'Desconto progressivo';
  const rules: string[] = [];
  if (c.discount_type === 'progressive' && c.progressive_tiers?.length) {
    rules.push(c.progressive_tiers.map((t) => {
      if (t.min_qty == null) return `${t.discount}% a partir de ${brl(t.min_value)}`;
      const un = (n: number) => `${n} produto${n === 1 ? '' : 's'}`;
      if (t.max_qty == null) return `${t.discount}% a partir de ${un(t.min_qty)}`;
      if (t.max_qty === t.min_qty) return `${t.discount}% com ${un(t.min_qty)}`;
      return `${t.discount}% de ${t.min_qty} a ${un(t.max_qty)}`;
    }).join(' · '));
  } else {
    if (c.min_purchase_amount > 0) rules.push(`em compras acima de ${brl(c.min_purchase_amount)}`);
    if (c.min_items_quantity > 0) rules.push(`a partir de ${c.min_items_quantity} item(ns)`);
  }
  if (c.apply_to_promotional === false) rules.push('não vale em produtos promocionais');
  return { title, rule: rules.join(' · ') || 'sem valor mínimo' };
}

/** Confere se o CPF é válido (dígitos verificadores). */
export function validCpf(cpf: string) {
  const d = onlyDigits(cpf);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += parseInt(d[i]) * (10 - i);
  let d1 = 11 - (sum % 11);
  if (d1 >= 10) d1 = 0;
  if (d1 !== parseInt(d[9])) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += parseInt(d[i]) * (11 - i);
  let d2 = 11 - (sum % 11);
  if (d2 >= 10) d2 = 0;
  return d2 === parseInt(d[10]);
}

// ---------------------------------------------------------------- frete (mesma lógica do checkout público)
// Os Correios devolvem o preço como texto brasileiro ("21,39"); parseFloat leria só "21". Aceita "21,39", "1.234,56" e 21.39.
function parsePrice(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v ?? '').trim();
  if (!s) return 0;
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  return Number.isFinite(n) ? n : 0;
}

/** Filtra as opções de cada transportadora para mostrar só os serviços que fazem sentido para ela. */
function filterCarrierOptions(options: any[], provider: ShippingProvider) {
  const norm = (v: unknown) => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return options.filter((o) => {
    const company = norm(o.company);
    const service = norm(o.name);
    if (provider === 'melhor_envio') return true;
    if (provider === 'meuscorreios' || provider === 'correios' || provider === 'mandabem') {
      return company.includes('correios') || service.includes('pac') || service.includes('sedex') || service.includes('mini');
    }
    if (provider === 'superfrete') {
      return (
        company.includes('superfrete') || company.includes('correios') || company.includes('jadlog') ||
        service.includes('pac') || service.includes('sedex') || service.includes('mini') || service.includes('jadlog') || service.includes('package')
      );
    }
    const isMandae = company.includes('mandae') || service.includes('economico') || service.includes('rapido');
    if (isMandae) return provider === 'mandae';
    return company.includes('j&t') || company.includes('correios') || service.includes('pac') || service.includes('sedex') || service.includes('j&t');
  });
}

// Cache de curta duração (frete e CEP): a cliente que volta à tela, troca de forma de pagamento ou mexe no carrinho
// e volta ao mesmo valor não espera de novo. Também serve de "aquecimento": o cálculo começa antes de abrir o checkout.
const SHIP_TTL_MS = 5 * 60 * 1000;
const shipCache = new Map<string, { ts: number; res: { options: ShippingOption[]; notice?: string } }>();
// Também no navegador (30 min): a cliente que recarrega a página ou volta mais tarde vê o frete na hora.
const SHIP_LS_TTL_MS = 30 * 60 * 1000;
const SHIP_LS_PREFIX = 'cz_ship:';
/** Lê o frete do cache (memória 5 min, depois navegador 30 min). Devolve null se não houver. */
function shipCacheGet(key: string) {
  const mem = shipCache.get(key);
  if (mem && Date.now() - mem.ts < SHIP_TTL_MS) return mem;
  try {
    const raw = localStorage.getItem(SHIP_LS_PREFIX + key);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (v && Date.now() - v.ts < SHIP_LS_TTL_MS && Array.isArray(v.res?.options) && v.res.options.length) { shipCache.set(key, v); return v; }
    localStorage.removeItem(SHIP_LS_PREFIX + key);
  } catch { /* sem localStorage (aba anônima etc.): segue sem */ }
  return null;
}
/** Guarda o frete calculado no cache. */
function shipCacheSet(key: string, res: { options: ShippingOption[]; notice?: string }) {
  const v = { ts: Date.now(), res };
  shipCache.set(key, v);
  // só guarda no navegador quando veio transportadora (cotação completa)
  if (!res.options.some((o) => !String(o.id).startsWith('custom_'))) return;
  try { localStorage.setItem(SHIP_LS_PREFIX + key, JSON.stringify(v)); } catch { /* cheio ou bloqueado */ }
}
// Cálculos em andamento (para não repetir a mesma cotação ao mesmo tempo), cache de CEP e das medidas padrão
const shipInflight = new Map<string, Promise<{ options: ShippingOption[]; notice?: string }>>();
const cepCache = new Map<string, Promise<{ state: string; city: string }>>();
let appSettingsCache: { ts: number; p: Promise<any> } | null = null;

/** Descobre estado e cidade do CEP pelo ViaCEP (espera até 4 s; guarda em cache). */
function lookupCep(cep: string): Promise<{ state: string; city: string }> {
  let p = cepCache.get(cep);
  if (!p) {
    p = (async () => {
      try {
        const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(4000) });
        const d = await r.json();
        return d.erro ? { state: '', city: '' } : { state: d.uf || '', city: d.localidade || '' };
      } catch {
        cepCache.delete(cep); // sem ViaCEP agora: tenta de novo na próxima vez
        return { state: '', city: '' };
      }
    })();
    cepCache.set(cep, p);
  }
  return p;
}

/** Lê as medidas/peso padrão gerais (tabela app_settings), com cache de 5 min. */
function loadAppSettings(): Promise<any> {
  if (!appSettingsCache || Date.now() - appSettingsCache.ts > SHIP_TTL_MS) {
    appSettingsCache = {
      ts: Date.now(),
      p: Promise.resolve(
        supabase.from('app_settings').select('default_weight_kg, default_width_cm, default_height_cm, default_length_cm').limit(1).single(),
      ).then((r: any) => r.data).catch(() => null),
    };
  }
  return appSettingsCache.p;
}

/**
 * Calcula as opções de frete da live para o CEP e o carrinho.
 * Junta: fretes da própria loja (retirada, fixo, grátis) + cotação de cada transportadora ativa,
 * aplica frete grátis da afiliada e frete grátis por quantidade de peças. Usa cache e evita cotação repetida.
 */
export async function calculateLiveShipping(params: {
  tenantId: string;
  cep: string;
  lines: CartLine[];
  cartTotal: number;
  /** Chamado com as opções já prontas quando não há transportadora ativa (as da loja só aparecem junto ou depois das transportadoras). */
  onPartial?: (options: ShippingOption[]) => void;
  /** Frete grátis da afiliada: a partir deste valor de carrinho todas as opções ficam sem custo. */
  freeAbove?: number | null;
  /** Frete grátis por quantidade de itens: a modalidade escolhida pela loja sai por R$ 0 a partir de min_items peças. */
  freeShip?: QtyFreeShip | null;
}): Promise<{ options: ShippingOption[]; notice?: string }> {
  // Validação do CEP e chave do cache (loja + CEP + quantidade + valores + regras de frete grátis)
  const cep = onlyDigits(params.cep);
  if (cep.length !== 8) return { options: [] };

  const qty = params.lines.reduce((s, l) => s + l.qty, 0);
  const insurance = params.lines.reduce((s, l) => s + l.price * l.qty, 0);
  const fs = params.freeShip?.enabled && qty >= params.freeShip.min_items ? params.freeShip : null;
  const key = `${params.tenantId}|${cep}|${qty}|${Math.round(insurance * 100)}|${Math.round(params.cartTotal * 100)}|${params.freeAbove ?? ''}|${fs ? `${fs.provider}:${fs.service_id}` : ''}`;
  const hit = shipCacheGet(key);
  if (hit) {
    params.onPartial?.(hit.res.options);
    return hit.res;
  }
  const running = shipInflight.get(key);
  if (running) return running;

  // ===== Seção: cálculo de verdade (só roda quando não há cache) =====
  const job = (async () => {
    // frete grátis da afiliada: zera o preço de todas as opções quando o carrinho chega ao valor que ela definiu
    const freeAff = (list: ShippingOption[]): ShippingOption[] =>
      params.freeAbove != null && params.cartTotal >= params.freeAbove ? list.map((o) => ({ ...o, price: 0 })) : list;
    // frete grátis por itens: a modalidade da loja vai para o topo com R$ 0 (se a cotação não trouxe, entra assim mesmo)
    const free = (list: ShippingOption[]): ShippingOption[] => {
      const out = freeAff(list);
      if (!fs) return out;
      const same = (o: ShippingOption) => (fs.provider ? o.provider === fs.provider && String(o.raw_id ?? '') === fs.service_id : !o.provider && o.id === fs.service_id);
      const found = out.find(same);
      if (!found && !fs.provider) return out; // frete da própria loja que não atende este endereço: não inventa
      const freeOpt: ShippingOption = found
        ? { ...found, price: 0, name: `Frete grátis · ${found.name}` }
        : { id: fs.provider ? `${fs.provider}:${fs.service_id}` : fs.service_id, raw_id: fs.provider ? fs.service_id : undefined,
            provider: (fs.provider || undefined) as ShippingProvider | undefined, name: `Frete grátis · ${fs.service_name}`,
            company: fs.company || shippingProviderLabel(fs.provider as ShippingProvider), price: 0, delivery_time: '' };
      return [freeOpt, ...out.filter((o) => !same(o))];
    };

    // Tudo que não depende de uma resposta anterior sai ao mesmo tempo: CEP, integrações ativas e medidas padrão.
    const cepP = lookupCep(cep);
    const activesP = getActiveShippingIntegrations(params.tenantId);
    const appP = Promise.all([
      loadAppSettings(),
      Promise.resolve(supabase.from('tenant_shipping_defaults' as any).select('weight_kg, width_cm, height_cm, length_cm').eq('tenant_id', params.tenantId).maybeSingle())
        .then((r: any) => r.data).catch(() => null),
    ]).then(([g, t]: any[]) => (t
      ? { default_weight_kg: t.weight_kg, default_width_cm: t.width_cm, default_height_cm: t.height_cm, default_length_cm: t.length_cm }
      : g));

    // Opções da própria loja (frete fixo, grátis, retirada) vão por ÚLTIMO: só aparecem depois das transportadoras,
    // para a cliente não escolher uma opção grátis antes de ver o frete real.
    const customP = cepP.then(async ({ state, city }) => {
      const custom = await fetchCustomShippingOptions(params.tenantId, state, city, params.cartTotal, 'live', cep);
      const options: ShippingOption[] = custom.map((o) => ({
        id: o.id,
        name: o.name,
        company: o.company,
        price: parsePrice(o.custom_price || o.price),
        delivery_time: o.delivery_time,
      }));
      return options;
    });

    // Sem transportadora ativa: mostra só as opções da loja
    const extraDaysP = loadExtraDeliveryDays(params.tenantId);
    const actives = await activesP;
    if (actives.length === 0) {
      const only = free(await customP);
      params.onPartial?.(only);
      return { options: only };
    }

    // Monta o "pacote único" com as medidas padrão da loja (ou gerais) para cotar
    const app = await appP;
    const weight = app?.default_weight_kg ?? 0.01;
    const products = [{
      id: 'consolidated',
      width: app?.default_width_cm ?? 13,
      height: app?.default_height_cm ?? 6,
      length: app?.default_length_cm ?? 16,
      weight: Math.max(0.01, qty * weight),
      insurance_value: insurance,
      quantity: 1,
    }];
    const multi = actives.length > 1;

    // Consulta uma integração; se falhar, só ela some e a outra continua aparecendo.
    const quote = async (active: ActiveShippingIntegration): Promise<{ options: ShippingOption[]; failed: boolean }> => {
      try {
        // (a checagem prévia de credencial foi removida: era uma chamada a mais antes de cada cotação; a própria cotação já acusa erro)
        const res = await supabase.functions.invoke(active.functionName, {
          body: { to_postal_code: cep, tenant_id: params.tenantId, products },
        });
        const data: any = res.data;
        if (res.error || data?.success === false || !Array.isArray(data?.shipping_options)) return { options: [], failed: true };

        const display = shippingProviderLabel(active.provider);
        const extraDays = await extraDaysP; // dias adicionais da empresa, somados ao prazo da transportadora
        const carrier = data.shipping_options
          .filter((o: any) => o && !o.error && o.price)
          .map((o: any) => {
            const rawId = String(o.service_id || o.id || Math.random());
            return {
              // Com 2 integrações, o id da tela leva o provider para não colidir entre transportadoras
              id: multi ? `${active.provider}:${rawId}` : rawId,
              raw_id: rawId,
              provider: active.provider,
              name: String(o.service_name || o.name || 'Transportadora'),
              company: display,
              price: parsePrice(o.custom_price || o.price),
              delivery_time: addDeliveryDays(String(o.delivery_time || '5-10 dias'), extraDays),
            } as ShippingOption;
          });
        return { options: filterCarrierOptions(carrier, active.provider), failed: false };
      } catch {
        return { options: [], failed: true };
      }
    };

    // Junta loja + transportadoras (mais barata primeiro quando há mais de uma) e aplica o frete grátis
    const [options, ...results] = await Promise.all([customP, ...actives.map(quote)]);
    let carrierOptions = results.flatMap((r) => r.options);
    if (multi) carrierOptions = [...carrierOptions].sort((a, b) => a.price - b.price);

    const anyFailed = results.some((r) => r.failed);
    if (carrierOptions.length === 0 && anyFailed) {
      return { options: free(options), notice: 'Não foi possível consultar a transportadora. Mostrando as opções da loja.' };
    }
    return { options: free([...carrierOptions, ...options]) };
  })();

  // Registra o cálculo em andamento e guarda o resultado no cache
  shipInflight.set(key, job);
  try {
    const res = await job;
    // só guarda no cache o que não foi falha de transportadora (falha passageira não pode ficar valendo por 5 minutos)
    if (!res.notice) shipCacheSet(key, res);
    return res;
  } finally {
    shipInflight.delete(key);
  }
}
