/**
 * Loja da Live — vitrine pública da live (página da cliente, rotas /live/:slug e /live/:slug/a/:ref de afiliada).
 * Mostra os produtos da live, ofertas relâmpago, cupons, kits, roleta, selos e prova social; tem carrinho,
 * identificação pelo celular, cadastro de entrega, cotação de frete e a tela de finalizar pedido.
 * Fala com o servidor pela Edge Function `live-shop` (via liveApi: catalog, catalog_version, reserve, cart_sync, cart_state,
 * customer_lookup, customer_save, coupon_check, merge_check, create_order, cancel_order, roulette_watch...)
 * e abre o pagamento pela função `create-payment` (gateway da própria loja).
 * Regra: os valores mostrados aqui são prévia; o servidor sempre recalcula preço, cupom, promoção, Pix e frete.
 * As contas de total usam os mesmos arquivos do servidor (_shared/order-totals.ts e _shared/regras-pedido.ts).
 * Layout fixo: qualquer mudança visual passa pela comparação em tests/visual.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import {
  bestAutoCoupon, brl, calculateLiveShipping, cartOriginal, cartSubtotal, describeCoupon, formatCep, formatCpf, formatPhone,
  liveApi, normalizeLocalPhone, onlyDigits, previewCoupon, validCpf,
  setLiveRefs, type CartLine, type LiveCatalogMeta, type LiveCoupon, type LiveCustomer, type LiveProduct, type LiveVariant, type ShippingOption,
} from '@/lib/live-shop';
import './live-shop.css';
import ImageLightbox from './ImageLightbox';
import { computeOrderTotals, pixDiscountPerOrder } from '../../../supabase/functions/_shared/order-totals.ts';
import { descontoPromocao, type Promocao } from '../../../supabase/functions/_shared/regras-pedido.ts';
import LeadGate from './LeadGate';
import RouletteTrail from './RouletteTrail';
import SocialProof from './SocialProof';
import RouletteSpin from './RouletteSpin';
import { applyQtyTiers, nextQtyTier, qtyTierPrice } from '@/lib/live-qty-tiers';
import { applyUpsell } from '@/lib/live-upsell';
import { applyKits, kitProgress, type Kit } from '@/lib/live-kits';
import KitBuilder, { type KitCard, type KitPick } from './KitBuilder';
import PrizeLookup from './PrizeLookup';
import FinalizarPedido, { type LinhaResumo } from './FinalizarPedido';
import { spinBase, spinsFor } from '@/lib/live-roulette';

/** Telas da vitrine: produtos, carrinho, finalizar pedido e pedido concluído. */
type Screen = 'shop' | 'cart' | 'checkout' | 'done';
/** Janela aberta por cima: escolher variação, informar celular, cadastro de entrega ou nota do pedido. */
type Modal =
  | null
  | { type: 'variant'; product: LiveProduct; mode: 'cart' | 'buy'; variantId: number | null; qty: number; color?: string | null; size?: string | null }
  | { type: 'phone' }
  | { type: 'signup' }
  | { type: 'note' };

/** Cliente vazio (ponto de partida do formulário de cadastro). */
const EMPTY_CUSTOMER: LiveCustomer = {
  name: '', phone: '', cpf: '', email: '', cep: '', street: '', number: '', complement: '', neighborhood: '', city: '', state: '',
};

// Juntar Pedidos no Mesmo Frete (mesmo texto do checkout). Nunca vem marcada sozinha: a cliente escolhe.
const MERGE_SHIP_OPTION: ShippingOption = {
  id: 'merge_order', name: 'Juntar com pedido anterior', company: 'Frete Grátis', price: 0, delivery_time: 'Mesmo envio do pedido anterior',
};

// ===== Seção: Ajudantes fora do componente (tempo, armazenamento no aparelho, cache, ícones) =====
/** Segundos → "mm:ss" (contagem da reserva). */
const mmss = (s: number) => `${String(Math.floor(Math.max(0, s) / 60)).padStart(2, '0')}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;

/** Lê um valor salvo no aparelho (localStorage); se não tiver ou der erro, devolve o padrão. */
function readLS<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
/** Salva um valor no aparelho (null apaga). */
function writeLS(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* navegação privada: segue sem persistir */
  }
}

// Cache curto da vitrine no aparelho (10 min): abre instantâneo na segunda visita; o servidor sempre revalida o estoque.
const CATALOG_TTL_MS = 10 * 60 * 1000;
/** Lê a vitrine guardada na sessão (se ainda dentro dos 10 min e a loja não tiver passado da hora de fechar). */
function readCatalogCache(slug: string): { meta: LiveCatalogMeta; items: LiveProduct[]; total: number } | null {
  try {
    const raw = sessionStorage.getItem(`live_catalog_${slug}`);
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (!c?.ts || Date.now() - c.ts > CATALOG_TTL_MS) return null;
    // vitrine guardada de uma loja que já passou da hora de sair do ar: não mostra
    const closeAt = c?.meta?.settings?.close_at ? Date.parse(c.meta.settings.close_at) : NaN;
    if (Number.isFinite(closeAt) && Date.now() >= closeAt) return null;
    return c;
  } catch {
    return null;
  }
}
/** Guarda a primeira página da vitrine na sessão, com a hora. */
function writeCatalogCache(slug: string, data: { meta: LiveCatalogMeta; items: LiveProduct[]; total: number }) {
  try {
    sessionStorage.setItem(`live_catalog_${slug}`, JSON.stringify({ ...data, ts: Date.now() }));
  } catch {
    /* sem armazenamento: segue sem cache */
  }
}

/** "Esqueleto" cinza mostrado enquanto a vitrine carrega. */
const ShopSkeleton = () => (
  <div className="panel" style={{ marginTop: 0, borderRadius: 0 }} aria-busy="true" aria-label="Carregando a vitrine">
    <div className="phead">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1 }}>
        <div className="skel" style={{ width: 38, height: 38, borderRadius: '50%' }} />
        <div style={{ flex: 1 }}>
          <div className="skel" style={{ height: 16, width: '60%', marginBottom: 6 }} />
          <div className="skel" style={{ height: 11, width: '35%' }} />
        </div>
      </div>
    </div>
    <div className="list" style={{ paddingTop: 16 }}>
      {[0, 1, 2].map((i) => (
        <div className="item" key={i}>
          <div className="skel" style={{ width: 92, height: 92 }} />
          <div>
            <div className="skel" style={{ height: 14, width: '80%', marginBottom: 8 }} />
            <div className="skel" style={{ height: 22, width: '40%' }} />
          </div>
        </div>
      ))}
    </div>
  </div>
);

/** Lupa desenhada sobre a foto (indica que dá para ampliar). */
const ZoomGlyph = () => (
  <span className="zi" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5M11 8.5v5M8.5 11h5" /></svg>
  </span>
);

/** Ícone de carrinho (com "+" quando plus = true). */
const CartIcon = ({ plus = false }: { plus?: boolean }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="9" cy="20" r="1.4" /><circle cx="18" cy="20" r="1.4" />
    <path d="M2.5 3.5h2.7l2.3 11.2a1.6 1.6 0 0 0 1.6 1.3h8.2a1.6 1.6 0 0 0 1.6-1.2L20.5 8H6.2" />
    {plus && <path d="M13 5v5M10.5 7.5h5" />}
  </svg>
);
/** Ícone de seta "voltar". */
const BackIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 5l-7 7 7 7" />
  </svg>
);

/** Componente principal da vitrine da live (todas as telas e janelas ficam aqui dentro). */
export default function LiveShop() {
  const { slug: slugParam, ref: refParam } = useParams<{ slug: string; ref?: string }>();
  // Slug da loja vindo da URL, limpo (sem caracteres invisíveis, minúsculo).
  const slug = useMemo(() => decodeURIComponent(slugParam || '').replace(/[​-‍﻿]/g, '').trim().toLowerCase(), [slugParam]);

  // Afiliada: o link /live/a/CODIGO mostra a vitrine dela. O aparelho lembra dela por 7 dias, só para atribuir a venda.
  const viewRef = useMemo(() => (refParam || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40) || null, [refParam]);
  const cacheId = viewRef ? `${slug}~${viewRef}` : slug;
  const attrRef = useMemo(() => {
    const key = `live_ref_${slug}`;
    if (viewRef) { writeLS(key, { code: viewRef, at: Date.now() }); return viewRef; }
    const saved = readLS<{ code: string; at: number } | null>(key, null);
    return saved && Date.now() - saved.at < 7 * 86400_000 ? saved.code : null;
  }, [slug, viewRef]);
  setLiveRefs({ view: viewRef, attr: attrRef });

  // ===== Seção: Estado da tela =====
  // Vitrine: dados da loja (meta), produtos, paginação, erro e busca.
  const [meta, setMeta] = useState<LiveCatalogMeta | null>(null);
  const [products, setProducts] = useState<LiveProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  // próxima posição (em linhas de produto, não em cards) a pedir ao servidor: variações juntam várias linhas num card só
  const [nextOffset, setNextOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const [screen, setScreen] = useState<Screen>('shop');
  const [modal, setModal] = useState<Modal>(null);
  const [zoomPhoto, setZoomPhoto] = useState<{ src: string; alt: string } | null>(null);
  // Pré-cadastro (quando a loja liga): feito uma vez por aparelho; o servidor guarda o lead.
  const [leadDone, setLeadDone] = useState<boolean>(() => !!readLS<string | null>(`live_lead_${slug}`, null));
  const [prizeOpen, setPrizeOpen] = useState(false);
  // Roleta depois do pagamento: dados do pedido pago (prêmios já sorteados) e se o pop-up está aberto
  const [spinData, setSpinData] = useState<{ orderId: number; prizes: string[]; wheel: string[]; celebrate: boolean } | null>(null);
  const [spinOpen, setSpinOpen] = useState(false);
  const [cart, setCart] = useState<CartLine[]>(() => readLS<CartLine[]>(`live_cart_${slug}`, []));
  const [direct, setDirect] = useState<CartLine[] | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const leavingRef = useRef(false);

  // Cliente identificada e formulário de cadastro.
  const [customer, setCustomer] = useState<LiveCustomer | null>(null);
  const [recognizedBy, setRecognizedBy] = useState<'device' | 'ip' | null>(null);
  const [phoneInput, setPhoneInput] = useState('');
  const [form, setForm] = useState<LiveCustomer>(EMPTY_CUSTOMER);
  const [formError, setFormError] = useState('');

  // Cupom e nota do pedido.
  const [couponInput, setCouponInput] = useState('');
  const [couponCode, setCouponCode] = useState<string | null>(null);
  const [couponMsg, setCouponMsg] = useState('');
  const [note, setNote] = useState('');
  const [noteDraft, setNoteDraft] = useState('');

  // Frete e forma de pagamento.
  const [shipOptions, setShipOptions] = useState<ShippingOption[]>([]);
  const [shipId, setShipId] = useState<string>('');
  const [shipLoading, setShipLoading] = useState(false);
  const [shipNotice, setShipNotice] = useState('');
  const [mergeOk, setMergeOk] = useState(false); // cliente tem pedido pago recente: pode juntar no mesmo frete
  const [pay, setPay] = useState<'pix' | 'card'>('pix');
  // "Pagar na retirada": caixinha marcada pela cliente (só existe com frete Retirada) e tela final desse caso
  const [pickupPay, setPickupPay] = useState(false);
  const [donePickup, setDonePickup] = useState(false);

  // Reserva das peças (fim da reserva), relógio da tela (tick, a cada 1 s) e referências internas.
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const pendingNext = useRef<'checkout' | null>(null);
  // Pedido aberto (carrinho = pedido pendente): ações que esperam a identificação, fila de sincronismo e carrinho já confirmado
  const pendingAction = useRef<(() => void) | null>(null);
  const customerRef = useRef<LiveCustomer | null>(null);
  const couponRef = useRef<string | null>(null);
  const cartTouched = useRef(false);
  const hydratedFor = useRef<string | null>(null);
  const syncRef = useRef<{ running: Promise<boolean> | null; queued: CartLine[] | null; confirmed: CartLine[] }>({ running: null, queued: null, confirmed: [] });

  /** Id desta sessão de compra no aparelho (usado na reserva e no pedido aberto). Criado uma vez e guardado. */
  const sessionId = useMemo(() => {
    let id = readLS<string | null>(`live_session_${slug}`, null);
    if (!id) {
      id = (crypto?.randomUUID?.() || String(Date.now()) + Math.random().toString(36).slice(2)).slice(0, 60);
      writeLS(`live_session_${slug}`, id);
    }
    return id;
  }, [slug]);

  // Pedido aberto (carrinho = pedido pendente). Precisa existir ANTES dos efeitos que o usam: usar um const antes da
  // linha em que ele e declarado derruba a pagina inteira (tela branca).
  const openOrder = meta?.settings.open_order === true;

  /** Mostra um aviso curto embaixo da tela por 2,2 s. */
  const toast = useCallback((m: string) => {
    setToastMsg(m);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2200);
  }, []);

  // Efeitos simples: salva o carrinho no aparelho, relógio de 1 s e título da aba.
  useEffect(() => { writeLS(`live_cart_${slug}`, cart); }, [cart, slug]);
  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    document.title = meta?.tenant?.name ? `Vitrine da live · ${meta.tenant.name}` : 'Loja da Live';
  }, [meta]);

  // Fontes carregam em segundo plano (não seguram a primeira pintura)
  useEffect(() => {
    if (document.getElementById('ls-fonts')) return;
    const link = document.createElement('link');
    link.id = 'ls-fonts';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700;800&family=Figtree:wght@400;500;600;700&display=swap';
    document.head.appendChild(link);
  }, []);

  // ------------------------------------------------ carga inicial
  const versionRef = useRef<string | null>(null);
  const clockOffset = useRef(0);
  /**
   * Busca produtos na API da live (40 por vez). offset = de onde continuar; q = busca; append = juntar na lista atual.
   * Na primeira abertura mostra o cache da sessão e atualiza em seguida. Também guarda os dados da loja (meta).
   */
  const loadCatalog = useCallback(async (opts: { offset?: number; q?: string; append?: boolean } = {}) => {
    const offset = opts.offset ?? 0;
    try {
      // Primeira abertura: se o cliente já viu a vitrine há pouco, mostra a versão guardada e atualiza em seguida.
      if (offset === 0 && !opts.q && !opts.append) {
        const cached = readCatalogCache(cacheId);
        if (cached) {
          setMeta(cached.meta);
          setProducts(cached.items);
          setTotal(cached.total);
          if (!cached.meta.payment.pix && cached.meta.payment.card) setPay('card');
          setLoading(false);
        }
      }
      const res: any = await liveApi('catalog', slug, { offset, limit: 40, q: opts.q ?? '' });
      if (!res?.ok) { setError(res?.error || 'Loja não encontrada.'); return; }
      setError(null);
      if (res.version) versionRef.current = res.version;
      if (res.tenant) {
        setMeta({ tenant: res.tenant, coupons: res.coupons || [], gifts: res.gifts || [], shipping_hints: res.shipping_hints || [], payment: res.payment, settings: res.settings, flashes: res.flashes || [], affiliate: res.affiliate || null, features: res.features || {}, roulette_extra: res.roulette_extra || {}, qty_tier_ids: res.qty_tier_ids || [], upsell_item: res.upsell_item || null, showing: res.showing || null, badges: res.badges || {}, kits: res.kits || [], live_promos: res.live_promos || undefined });
        // diferença entre o relógio do servidor e o do aparelho (a contagem da oferta usa o do servidor)
        if (res.flashes?.[0]?.now) clockOffset.current = new Date(res.flashes[0].now).getTime() - Date.now();
        if (!res.payment.pix && res.payment.card) setPay('card');
      }
      setTotal(res.total || 0);
      setNextOffset(offset + 40);
      if (!opts.append) triedAt.current = -1;
      if (offset === 0 && !opts.q && res.tenant) {
        writeCatalogCache(cacheId, { meta: { tenant: res.tenant, coupons: res.coupons || [], gifts: res.gifts || [], shipping_hints: res.shipping_hints || [], payment: res.payment, settings: res.settings, affiliate: res.affiliate || null, features: res.features || {}, roulette_extra: res.roulette_extra || {}, qty_tier_ids: res.qty_tier_ids || [], upsell_item: res.upsell_item || null, showing: res.showing || null, badges: res.badges || {}, kits: res.kits || [], live_promos: res.live_promos || undefined }, items: res.items, total: res.total || 0 });
      }
      // Junta a página nova com a lista atual (ou troca a lista inteira, se não for "append").
      setProducts((prev) => {
        if (!opts.append) return res.items;
        const map = new Map(prev.map((p) => [p.key, p]));
        for (const it of res.items as LiveProduct[]) {
          const before = map.get(it.key);
          if (before && before.variants.length && it.variants.length) {
            // Variações do mesmo produto caíram em páginas diferentes: junta as duas listas em vez de perder as da página anterior.
            const byId = new Map(before.variants.map((v) => [v.id, v]));
            for (const v of it.variants) byId.set(v.id, v);
            const variants = Array.from(byId.values());
            const prices = variants.map((v) => v.price);
            const low = Math.min(...prices);
            map.set(it.key, {
              ...it,
              variants,
              stock: variants.reduce((s, v) => s + v.stock, 0),
              price: low,
              price_from: low !== Math.max(...prices),
              was: variants.find((v) => v.price === low)?.was ?? null,
            });
          } else {
            map.set(it.key, it);
          }
        }
        return Array.from(map.values());
      });
    } catch {
      setError('Não foi possível carregar a vitrine. Verifique sua conexão.');
    }
  }, [slug]);

  // Carga inicial da vitrine.
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      await loadCatalog();
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
  }, [loadCatalog]);

  // Rolagem infinita: quando o fim da lista se aproxima da tela, carrega a próxima leva sozinha (sem botão "Ver mais peças").
  const moreRef = useRef<HTMLDivElement | null>(null);
  const triedAt = useRef(-1);
  const hasMore = nextOffset > 0 && nextOffset < total;
  useEffect(() => {
    const el = moreRef.current;
    if (!el || !hasMore || loadingMore || triedAt.current === nextOffset) return;
    const io = new IntersectionObserver((entries) => {
      if (!entries[0]?.isIntersecting) return;
      io.disconnect();
      triedAt.current = nextOffset; // se a carga falhar, não insiste em loop
      setLoadingMore(true);
      loadCatalog({ offset: nextOffset, q: query, append: true }).finally(() => setLoadingMore(false));
    }, { rootMargin: '800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loadingMore, nextOffset, query, loadCatalog]);

  // Vitrine "ao vivo": a cada 8 s (e ao voltar para a aba) confere se a lista de produtos da live mudou
  // (produto marcado/desmarcado, estoque, loja desativada) e recarrega sozinha, sem o cliente precisar atualizar a página.
  const queryRef = useRef(query);
  queryRef.current = query;
  const errorRef = useRef(error);
  errorRef.current = error;
  useEffect(() => {
    let busyCheck = false;
    const check = async () => {
      if (busyCheck || document.visibilityState !== 'visible') return;
      busyCheck = true;
      try {
        const r: any = await liveApi('catalog_version', slug);
        if (!r?.ok) {
          if (r?.code === 'LIVE_DISABLED') setError(r.error || 'A vitrine da live está indisponível no momento.');
          return;
        }
        if (errorRef.current || (versionRef.current && r.version !== versionRef.current)) {
          versionRef.current = r.version;
          await loadCatalog({ q: queryRef.current });
        } else if (!versionRef.current) {
          versionRef.current = r.version;
        }
      } catch {
        /* sem conexão: tenta de novo no próximo ciclo */
      } finally {
        busyCheck = false;
      }
    };
    const t = setInterval(check, 8000);
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
  }, [slug, loadCatalog]);

  // Ofertas relâmpago (até 2): contagem pelo relógio do servidor; ao zerar, recarrega a vitrine (o preço volta ao normal).
  const flashes = meta?.flashes || [];
  const flashEndedFor = useRef<Set<string>>(new Set());
  useEffect(() => {
    const nowMs = tick + clockOffset.current;
    const ended = flashes.filter((f) => Date.parse(f.ends_at) <= nowMs && !flashEndedFor.current.has(`${f.item.key}|${f.ends_at}`));
    if (!ended.length) return;
    ended.forEach((f) => flashEndedFor.current.add(`${f.item.key}|${f.ends_at}`));
    loadCatalog({ q: queryRef.current });
  }, [flashes, tick, loadCatalog]);

  // Preço do carrinho acompanha a vitrine: quando a oferta acaba (ou começa), as peças dela voltam/passam ao preço certo.
  useEffect(() => {
    if (!products.length) return;
    setCart((prev) => {
      let changed = false;
      const next = prev.map((l) => {
        let price: number | null = null;
        let was: number | null = null;
        for (const p of products) {
          if (p.variants.length) {
            const v = p.variants.find((x) => x.id === l.product_id);
            if (v) { price = v.price; was = v.was; break; }
          } else if (p.id === l.product_id) { price = p.price; was = p.was; break; }
        }
        if (price === null || (price === l.price && was === l.was)) return l;
        changed = true;
        return { ...l, price, was };
      });
      return changed ? next : prev;
    });
  }, [products]);

  // reconhece o aparelho: se já comprou aqui, lembra o telefone (nunca por IP)
  useEffect(() => {
    // 1) aparelho: telefone que o cliente já informou aqui; 2) IP: mesma lógica da vitrine antiga.
    // "Não sou eu" desliga o reconhecimento automático nesta sessão.
    let skip = false;
    try { skip = sessionStorage.getItem(`live_norecognize_${slug}`) === '1'; } catch { /* ignora */ }
    if (skip) return;
    (async () => {
      try {
        const saved = readLS<string | null>(`live_phone_${slug}`, null);
        if (saved) {
          const r: any = await liveApi('customer_lookup', slug, { phone: saved });
          if (r?.ok && r.found && r.complete) { setCustomer({ ...EMPTY_CUSTOMER, ...r.customer }); setRecognizedBy('device'); return; }
        }
        const rec: any = await liveApi('recognize', slug);
        if (rec?.ok && rec.found && rec.complete) { setCustomer({ ...EMPTY_CUSTOMER, ...rec.customer }); setRecognizedBy('ip'); }
      } catch { /* segue sem reconhecer */ }
    })();
  }, [slug]);

  // Pedido aberto: o servidor é a fonte do carrinho. Ao identificar a cliente, traz o que já está no pedido dela
  // (e limpa o que já foi pago ou cancelado). Só aplica se ela ainda não mexeu no carrinho nesta visita.
  useEffect(() => {
    const phone = customer ? normalizeLocalPhone(customer.phone) : '';
    if (!openOrder || !phone || hydratedFor.current === phone) return;
    hydratedFor.current = phone;
    (async () => {
      try {
        const r: any = await liveApi('cart_state', slug, { phone });
        if (!r?.ok || cartTouched.current || syncRef.current.running || syncRef.current.queued) return;
        const lines2: CartLine[] = Array.isArray(r.lines) ? r.lines : [];
        syncRef.current.confirmed = lines2;
        setCart(lines2);
        writeLS(`live_order_${slug}`, r.order_id ?? null);
        if (r.coupon_code && !couponCode) setCouponCode(r.coupon_code);
      } catch { /* mantém o carrinho local */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openOrder, customer?.phone]);

  // ===== Seção: Cupom em destaque, roleta pós-pagamento e "Não sou eu" =====
  // Cupom da live em destaque: só aparece se o código estiver entre os cupons ativos da live (vindos do servidor).
  const featuredCfg = meta?.features?.cupom_destaque;
  const featured = featuredCfg?.enabled ? meta?.coupons.find((c) => c.code === featuredCfg.code) || null : null;
  // Contagem de 5 minutos depois de copiar (só visual; guardada no aparelho para continuar se a página recarregar).
  const COPY_WINDOW_MS = 5 * 60_000;
  const copyKey = `live_coupon_timer_${slug}`;
  const [copyUntil, setCopyUntil] = useState<number | null>(() => {
    const saved = readLS<{ code: string; until: number } | null>(copyKey, null);
    return saved && saved.until > Date.now() ? saved.until : null;
  });
  const copyLeft = copyUntil ? Math.max(0, Math.ceil((copyUntil - tick) / 1000)) : 0;
  useEffect(() => {
    if (copyUntil && copyLeft <= 0) { setCopyUntil(null); writeLS(copyKey, null); }
  }, [copyUntil, copyLeft, copyKey]);
  /** Copia o cupom em destaque, já preenche o campo de cupom e começa a contagem de 5 min. */
  async function copyFeatured(code: string) {
    try { await navigator.clipboard.writeText(code); } catch { /* sem acesso à área de transferência: o código já fica no campo do cupom */ }
    setCouponInput(code);
    const until = Date.now() + COPY_WINDOW_MS;
    setCopyUntil(until);
    setTick(Date.now());
    writeLS(copyKey, { code, until });
  }

  // Guarda o pedido que acabou de ir para o pagamento: a vitrine acompanha e abre a roleta quando pagar.
  function rememberPaidWatch(orderId: unknown, phone: string) {
    if (!meta?.features?.roleta?.enabled || !orderId) return;
    writeLS(`live_paid_watch_${slug}`, { order_id: Number(orderId), phone, at: Date.now() });
  }

  /** "Não sou eu": esquece a cliente reconhecida neste aparelho e pede o celular de novo (no checkout) ou na compra. */
  function notMe() {
    try { sessionStorage.setItem(`live_norecognize_${slug}`, '1'); } catch { /* ignora */ }
    writeLS(`live_phone_${slug}`, null);
    setCustomer(null);
    setRecognizedBy(null);
    setShipOptions([]);
    setShipId('');
    if (screen === 'checkout') {
      pendingNext.current = 'checkout';
      setPhoneInput('');
      setModal({ type: 'phone' });
    } else {
      toast('Tudo certo. Vamos pedir seu celular na hora de comprar.');
    }
  }

  // ------------------------------------------------ cálculos
  // Preço por quantidade (se ligado): as peças da faixa já entram com o preço da faixa. O servidor recalcula igual.
  const qtd = meta?.features?.qtd;
  const qtdOn = !!qtd?.enabled;
  const qtyIds = useMemo(() => new Set((meta?.qty_tier_ids || []).map(Number)), [meta?.qty_tier_ids]);
  const isQtyEligible = (id: number) => qtdOn && (qtd!.scope === 'all' || qtyIds.has(Number(id)));
  const rawLines = direct ?? cart;
  // Upsell (se ligado): 1 unidade do produto da oferta com desconto, só com outro produto no carrinho. Vem antes da faixa.
  const upsellCfg = meta?.features?.upsell;
  const upsellItem = upsellCfg?.enabled ? meta?.upsell_item || null : null;
  const upsellIds = useMemo(() => new Set(upsellItem ? [upsellItem.id, ...upsellItem.variants.map((v) => v.id)] : []), [upsellItem]);
  const upsellCalc = useMemo(() => (upsellItem && upsellCfg
    ? applyUpsell(rawLines.map((l) => ({ product_id: l.product_id, parent_id: upsellIds.has(l.product_id) ? upsellItem.id : null, price: l.price, qty: l.qty })), upsellCfg)
    : null), [rawLines, upsellItem, upsellCfg, upsellIds]);
  const baseLines: CartLine[] = useMemo(() => (upsellCalc
    ? rawLines.map((l, i) => (i === upsellCalc.index ? { ...l, price: upsellCalc.unit, was: l.was || l.price } : l))
    : rawLines), [rawLines, upsellCalc]);
  // Kits (se ligados): grupos completos de peças elegíveis com o preço do kit; a linha do upsell fica de fora.
  const kitsOn = meta?.features?.kits?.enabled === true;
  const kits: KitCard[] = useMemo(() => (kitsOn ? meta?.kits || [] : []), [kitsOn, meta?.kits]);
  const kitCalc = useMemo(() => (kits.length
    ? applyKits(baseLines.map((l, i) => ({ product_id: l.product_id, price: l.price, qty: l.qty, blocked: i === upsellCalc?.index })), kits as Kit[])
    : null), [baseLines, kits, upsellCalc]);
  const kitLines: CartLine[] = useMemo(() => (kitCalc && kitCalc.applied.length
    ? baseLines.map((l, i) => (kitCalc.kitted[i] ? { ...l, price: kitCalc.units[i], was: l.was || l.price } : l))
    : baseLines), [baseLines, kitCalc]);
  const qtyCalc = useMemo(() => (qtdOn
    ? applyQtyTiers(kitLines.map((l, i) => ({ price: l.price, qty: l.qty, eligible: i !== upsellCalc?.index && !kitCalc?.kitted[i] && (qtd!.scope === 'all' || qtyIds.has(Number(l.product_id))) })), qtd!.tiers, qtd!.unit)
    : null), [kitLines, kitCalc, upsellCalc, qtdOn, qtd, qtyIds]);
  const lines: CartLine[] = useMemo(() => (qtyCalc?.tier
    ? kitLines.map((l, i) => (qtyCalc.tiered[i] ? { ...l, price: qtyCalc.units[i], was: qtyCalc.units[i] < l.price ? (l.was || l.price) : (l.was && l.was > qtyCalc.units[i] ? l.was : null) } : l))
    : kitLines), [kitLines, qtyCalc]);
  const [kitOpen, setKitOpen] = useState<KitCard | null>(null);
  // Barra fixa do rodapé com total já com descontos e "Você economiza" (se ligada). Na vitrine, direct é null: lines = carrinho.
  const barOn = meta?.features?.barra_rodape?.enabled === true && !direct;
  // Oferta "só aparece uma vez" antes de abrir o carrinho (marcada por aparelho)
  const upsellKey = upsellItem ? `live_upsell_${slug}_${upsellItem.id}` : '';
  const [upsellOpen, setUpsellOpen] = useState(false);
  /** Abre o carrinho; antes, mostra uma única vez a oferta de upsell (se ligada e o produto ainda não estiver no carrinho). */
  function goCart() {
    const inCart = cart.some((l) => upsellIds.has(l.product_id));
    if (upsellItem && cart.length > 0 && !inCart && !readLS<string | null>(upsellKey, null)) {
      writeLS(upsellKey, '1');
      setUpsellOpen(true);
      return;
    }
    setScreen('cart');
  }
  /** "Quero" na oferta de upsell: adiciona 1 unidade (ou abre a escolha de variação) e vai para o carrinho. */
  function acceptUpsell() {
    setUpsellOpen(false);
    if (!upsellItem) return;
    if (upsellItem.variants.length > 0) { onAdd(upsellItem, 'cart'); return; }
    if (openOrder) { withCustomer(() => { addLine(upsellItem, null, 1).then((ok) => ok && setScreen('cart')); }); return; }
    addLine(upsellItem, null, 1).then((ok) => ok && setScreen('cart'));
  }
  // Próxima faixa de preço por quantidade e a primeira faixa (para a etiqueta "Leve X por").
  const qtyNext = qtdOn && qtyCalc ? nextQtyTier(qtd!.tiers, qtyCalc.eligibleQty) : null;
  const qtyMinTier = qtdOn ? qtd!.tiers[0] : null;
  // Frete grátis por quantidade de itens (modalidade escolhida pela loja)
  const freeShip = qtd?.free_ship?.enabled ? qtd.free_ship : null;
  const itemCount = rawLines.reduce((n, l) => n + l.qty, 0);
  const cartCount = cart.reduce((n, l) => n + l.qty, 0);
  const subtotal = cartSubtotal(lines);
  // preço "de" vem de antes da faixa: no preço fixo por peça uma peça pode subir, e isso não pode virar economia
  const original = cartOriginal(kitLines);
  // ----- Cupom: o digitado (se válido) ou o automático de maior desconto.
  const coupon: LiveCoupon | undefined = meta?.coupons.find((c) => c.code === couponCode);
  const couponCalc = couponCode ? previewCoupon(coupon, lines) : { ok: false, discount: 0 };
  // Cupom digitado vale primeiro; se não houver, entra sozinho o cupom "automático" de maior desconto.
  const autoCoupon = !couponCalc.ok ? bestAutoCoupon(meta?.coupons, lines) : null;
  const couponIsAuto = !couponCalc.ok && !!autoCoupon;
  const effectiveCode = couponCalc.ok ? couponCode : autoCoupon?.coupon.code || null;
  const couponOff = couponCalc.ok ? couponCalc.discount : autoCoupon?.discount || 0;
  // Promoção "leve X pague Y" (se a loja ligou para a live): mesma regra do servidor. Não soma com upsell, kit nem
  // preço por quantidade: só entram as peças com o preço normal.
  const livePromos = meta?.live_promos;
  const promoCalc = useMemo(() => {
    if (!livePromos?.list?.length || !lines.length) return { total: 0, linhas: [] as Array<{ nome?: string; desconto: number; gratis: number }> };
    const itens = lines.map((l, i) => ({
      preco: l.price,
      qtd: l.qty,
      categoria: i !== upsellCalc?.index && !kitCalc?.kitted[i] && !(qtyCalc?.tier && qtyCalc.tiered[i])
        ? (livePromos.cat[String(l.product_id)] ?? null)
        : null,
    }));
    return descontoPromocao(itens, livePromos.list as unknown as Promocao[]);
  }, [livePromos, lines, upsellCalc, kitCalc, qtyCalc]);
  const promoOff = promoCalc.total;
  // Roleta (se ligada): giros previstos do carrinho. O servidor recalcula e sorteia no pagamento.
  const roulette = meta?.features?.roleta;
  const rouletteOn = !!roulette?.enabled;
  // Depois de pagar: a vitrine acompanha o pedido (até 3 h) e abre a roleta sozinha quando o pagamento confirma.
  const watchKey = `live_paid_watch_${slug}`;
  useEffect(() => {
    if (!rouletteOn || !meta) return;
    const w = readLS<{ order_id: number; phone: string; at: number } | null>(watchKey, null);
    if (!w?.order_id || !w.phone || Date.now() - Number(w.at || 0) > 3 * 3600_000) { if (w) writeLS(watchKey, null); return; }
    let stop = false;
    let tries = 0;
    const check = async () => {
      if (stop || document.visibilityState !== 'visible') return;
      tries += 1;
      if (tries > 80) { stop = true; return; }
      const r: any = await liveApi('roulette_watch', slug, { order_id: w.order_id, phone: w.phone }).catch(() => null);
      if (!r || stop) return;
      if (!r.ok) { if (r.code === 'NOT_FOUND') { stop = true; writeLS(watchKey, null); } return; }
      if (r.status === 'cancelled') { stop = true; writeLS(watchKey, null); return; }
      if (r.status !== 'paid') return;
      stop = true;
      writeLS(watchKey, null);
      const prizes: string[] = Array.isArray(r.prizes) ? r.prizes : [];
      if (!prizes.length) return;
      const seen = Number(readLS<number>(`live_roulette_seen_${slug}_${w.order_id}`, 0)) || 0;
      setSpinData({ orderId: Number(w.order_id), prizes, wheel: Array.isArray(r.wheel) ? r.wheel : [], celebrate: seen === 0 });
      if (seen < prizes.length) setSpinOpen(true);
    };
    check();
    const t = setInterval(check, 15_000);
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { stop = true; clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rouletteOn, !!meta, slug]);
  // Giros previstos para o carrinho atual e o valor que conta para a roleta (descontando cupom e promoção).
  const spinLines = lines.map((l) => ({ price: l.price, qty: l.qty, extraSpins: meta?.roulette_extra?.[String(l.product_id)] || 0 }));
  const spins = rouletteOn ? spinsFor(roulette, spinLines, couponOff + promoOff) : 0;
  const spinBaseValue = rouletteOn ? spinBase(spinLines, couponOff + promoOff) : 0;
  // Avisa quando a cliente sobe de faixa. Começa a comparar só depois que a vitrine carregou
  // (carrinho salvo não dispara aviso ao abrir a página).
  const prevSpins = useRef<number | null>(null);
  useEffect(() => {
    if (!meta) return;
    if (rouletteOn && prevSpins.current != null && spins > prevSpins.current) toast(`${spins} ${spins > 1 ? 'rodadas garantidas' : 'rodada garantida'} na roleta!`);
    prevSpins.current = spins;
  }, [spins, rouletteOn, toast, meta]);
  // ===== Seção: Presente, frete grátis, frete escolhido e cartão =====
  /** Presente ganho: o de maior valor mínimo que o subtotal já alcança. */
  const gift = useMemo(() => {
    const eligible = (meta?.gifts || []).filter((g) => subtotal >= g.minimum_purchase_amount);
    return eligible.sort((a, b) => b.minimum_purchase_amount - a.minimum_purchase_amount)[0] || null;
  }, [meta, subtotal]);
  /** Menor valor para frete grátis (das regras de frete da loja ou da afiliada). */
  const freeMin = useMemo(() => {
    const mins = (meta?.shipping_hints || []).filter((h) => h.free_min != null).map((h) => h.free_min as number);
    if (meta?.affiliate?.free_ship_min != null) mins.push(meta.affiliate.free_ship_min);
    return mins.length ? Math.min(...mins) : null;
  }, [meta]);
  // Opções de frete (com "Juntar com pedido anterior" quando a cliente pode) e se o frete escolhido é retirada.
  const allShipOptions = mergeOk ? [MERGE_SHIP_OPTION, ...shipOptions] : shipOptions;
  const selectedShip = allShipOptions.find((o) => o.id === shipId) || null;
  const shipIsPickup = !!selectedShip && (selectedShip.company === 'Retirada' || /retir/.test(String(selectedShip.name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
  const pickupAvailable = !!meta?.payment.pay_on_pickup && shipIsPickup;
  const pickupOn = pickupAvailable && pickupPay;
  useEffect(() => {
    if (pickupPay && !pickupAvailable) setPickupPay(false);
  }, [pickupPay, pickupAvailable]);
  const shipPrice = selectedShip ? selectedShip.price : 0;
  /** Texto das parcelas do cartão (sem juros, com juros e parcela mínima). */
  const cardInfoText = useMemo(() => {
    const ci = meta?.payment.card_installments;
    if (!ci || ci.max <= 1) return 'Pagamento no cartão de crédito';
    const free = Math.min(ci.max_without_interest, ci.max);
    const base = free > 1 ? `Até ${free}x sem juros` : `Até ${ci.max}x`;
    const withInterest = free > 1 && ci.max > free ? ` · até ${ci.max}x com juros` : '';
    const min = ci.min_value > 0 ? ` · parcela mínima R$ ${ci.min_value.toFixed(2).replace('.', ',')}` : '';
    return base + withInterest + min;
  }, [meta]);
  // ===== Seção: Totais =====
  // P-09 (decisão do Rafael, 19/11): o desconto Pix é sobre o subtotal cheio dos produtos, igual ao servidor
  // (_shared/pix-discount.ts); o cupom é abatido à parte. Assim a tela mostra exatamente o que será cobrado.
  // Etapa 4.3: a conta do total é a mesma da cobrança (_shared/order-totals.ts).
  const pixPctMeta = meta?.payment.pix_discount_percent || 0;
  const totalsFor = (method: string) => computeOrderTotals({ orderSubtotals: [subtotal], method, pixPercent: pixPctMeta, couponDiscount: couponOff, promoDiscount: promoOff, shipping: shipPrice });
  const totalFinal = totalsFor(pay).total;
  // Tela de finalizar: cada botão de pagar mostra o seu valor (Pix com desconto, cartão sem).
  const baseTotal = totalsFor('card').total;
  const pixTotal = totalsFor('pix').total;
  const reserveLeft = expiresAt ? Math.max(0, Math.round((expiresAt - tick) / 1000)) : null;

  // ------------------------------------------------ carrinho
  /** Cria uma linha de carrinho a partir de um produto (ou variação) e da quantidade. */
  const makeLine = (p: LiveProduct, v: LiveVariant | null, qty: number): CartLine => ({
    product_id: v ? v.id : p.id, qty, code: p.code, name: p.name, label: v ? v.label : '',
    image_url: v?.image_url || p.image_url, price: v ? v.price : p.price, was: v ? v.was : p.was, stock: v ? v.stock : p.stock,
  });

  customerRef.current = customer;
  couponRef.current = couponCode;

  // Manda o carrinho inteiro para o servidor (ele cria, atualiza ou apaga o pedido aberto). Uma chamada por vez; se a cliente
  // mexer de novo enquanto uma vai, só a última versão é enviada em seguida.
  function queueSync(next: CartLine[]): Promise<boolean> {
    const st = syncRef.current;
    st.queued = next;
    if (st.running) return st.running;
    st.running = (async () => {
      let ok = true;
      try {
        while (st.queued) {
          const items = st.queued;
          st.queued = null;
          const phone = customerRef.current ? normalizeLocalPhone(customerRef.current.phone) : '';
          if (!phone) { ok = false; break; }
          let r: any;
          try {
            r = await liveApi('cart_sync', slug, {
              phone, session_id: sessionId, coupon_code: couponRef.current,
              items: items.map((l) => ({ product_id: l.product_id, qty: l.qty })),
            });
          } catch {
            toast('Sem conexão. Seu carrinho não foi salvo.');
            setCart(st.confirmed);
            ok = false;
            continue;
          }
          if (r?.ok) {
            st.confirmed = items;
            ok = true;
            writeLS(`live_order_${slug}`, r.order_id ?? null);
            continue;
          }
          ok = false;
          toast(r?.error || 'Não foi possível atualizar seu carrinho.');
          if (Array.isArray(r?.items_state)) {
            // o servidor diz o que ficou no pedido: o carrinho local passa a espelhar isso
            const qtyOf = new Map<number, number>(r.items_state.map((x: any) => [Number(x.product_id), Number(x.qty)]));
            const fixed = items.flatMap((l) => (qtyOf.get(l.product_id) ? [{ ...l, qty: qtyOf.get(l.product_id) as number }] : []));
            st.confirmed = fixed;
            setCart(fixed);
          } else if (r?.code === 'NOT_AVAILABLE' && r?.product_id) {
            const fixed = st.confirmed.filter((l) => l.product_id !== Number(r.product_id));
            st.confirmed = fixed;
            setCart(fixed);
            loadCatalog({ q: query });
          } else {
            setCart(st.confirmed);
          }
        }
      } finally {
        st.running = null;
      }
      return ok;
    })();
    return st.running;
  }

  // Ação que precisa do celular da cliente (pedido aberto): pede a identificação e retoma logo depois
  function withCustomer(action: () => void) {
    if (customerRef.current) { action(); return; }
    pendingAction.current = action;
    pendingNext.current = null;
    setPhoneInput('');
    setModal({ type: 'phone' });
  }
  function resumePending() {
    const next = pendingAction.current;
    if (!next) return;
    pendingAction.current = null;
    setTimeout(next, 0);
  }

  /** Reserva a peça no servidor (só no modo "reservar no carrinho"); devolve false se não tiver estoque. */
  async function syncReserve(productId: number, qty: number): Promise<boolean> {
    if (openOrder) return true; // o próprio pedido aberto segura a peça
    if (meta?.settings.reserve_mode !== 'cart') return true;
    try {
      const r: any = await liveApi('reserve', slug, { session_id: sessionId, product_id: productId, qty });
      if (!r?.ok) { toast(r?.error || 'Estoque insuficiente.'); return false; }
      if (r.expires_at) setExpiresAt(new Date(r.expires_at).getTime());
      return true;
    } catch {
      toast('Sem conexão. Tente novamente.');
      return false;
    }
  }

  /** Adiciona peças ao carrinho conferindo o estoque. Com pedido aberto, manda o carrinho para o servidor; senão, reserva. */
  async function addLine(p: LiveProduct, v: LiveVariant | null, qty: number) {
    const id = v ? v.id : p.id;
    const stock = v ? v.stock : p.stock;
    const current = cart.find((l) => l.product_id === id)?.qty || 0;
    if (current + qty > stock) { toast(`Só temos ${stock} em estoque.`); return false; }
    if (openOrder) {
      cartTouched.current = true;
      const found = cart.find((l) => l.product_id === id);
      const next = found ? cart.map((l) => (l.product_id === id ? { ...l, qty: l.qty + qty } : l)) : [...cart, makeLine(p, v, qty)];
      setCart(next);
      return await queueSync(next);
    }
    if (!(await syncReserve(id, current + qty))) return false;
    setCart((prev) => {
      const found = prev.find((l) => l.product_id === id);
      return found ? prev.map((l) => (l.product_id === id ? { ...l, qty: l.qty + qty } : l)) : [...prev, makeLine(p, v, qty)];
    });
    return true;
  }

  // Várias peças de uma vez (kit): confere o estoque de tudo antes e faz uma só atualização do carrinho.
  async function addMany(picks: KitPick[]): Promise<boolean> {
    for (const x of picks) {
      const id = x.variant ? x.variant.id : x.product.id;
      const stock = x.variant ? x.variant.stock : x.product.stock;
      const current = cart.find((l) => l.product_id === id)?.qty || 0;
      if (current + x.qty > stock) { toast(`Só temos ${stock} de ${x.product.name}${x.variant ? ` ${x.variant.label}` : ''} em estoque.`); return false; }
    }
    const merge = (base: CartLine[]) => picks.reduce((acc, x) => {
      const id = x.variant ? x.variant.id : x.product.id;
      return acc.some((l) => l.product_id === id)
        ? acc.map((l) => (l.product_id === id ? { ...l, qty: l.qty + x.qty } : l))
        : [...acc, makeLine(x.product, x.variant, x.qty)];
    }, base);
    if (openOrder) {
      return await new Promise<boolean>((resolve) => {
        withCustomer(() => {
          cartTouched.current = true;
          const next = merge(cart);
          setCart(next);
          queueSync(next).then(resolve);
        });
      });
    }
    for (const x of picks) {
      const id = x.variant ? x.variant.id : x.product.id;
      const current = cart.find((l) => l.product_id === id)?.qty || 0;
      if (!(await syncReserve(id, current + x.qty))) return false;
    }
    setCart((prev) => merge(prev));
    return true;
  }

  /** Muda a quantidade de uma linha do carrinho (0 = remove), respeitando estoque e reserva. */
  async function changeQty(productId: number, qty: number) {
    const line = cart.find((l) => l.product_id === productId);
    if (!line) return;
    if (qty > line.stock) { toast(`Só temos ${line.stock} em estoque.`); return; }
    if (openOrder) {
      cartTouched.current = true;
      const next = qty <= 0 ? cart.filter((l) => l.product_id !== productId) : cart.map((l) => (l.product_id === productId ? { ...l, qty } : l));
      setCart(next);
      queueSync(next);
      return;
    }
    if (!(await syncReserve(productId, Math.max(0, qty)))) return;
    setCart((prev) => (qty <= 0 ? prev.filter((l) => l.product_id !== productId) : prev.map((l) => (l.product_id === productId ? { ...l, qty } : l))));
  }

  /** Clique em "carrinho" ou "Comprar" num produto: abre a escolha de variação, ou adiciona/compra direto. */
  function onAdd(p: LiveProduct, mode: 'cart' | 'buy') {
    if (p.variants.length > 0) {
      setModal({ type: 'variant', product: p, mode, variantId: null, qty: 1 });
      return;
    }
    if (openOrder) {
      withCustomer(() => { addLine(p, null, 1).then((ok) => { if (ok) { if (mode === 'cart') toast('Adicionado ao carrinho'); else startCheckout(null); } }); });
      return;
    }
    if (mode === 'cart') {
      addLine(p, null, 1).then((ok) => ok && toast('Adicionado ao carrinho'));
    } else {
      startCheckout([makeLine(p, null, 1)]);
    }
  }

  /** Confirma a variação escolhida na janela: adiciona ao carrinho ou vai direto para o pagamento ("Comprar agora"). */
  async function confirmVariant() {
    if (!modal || modal.type !== 'variant') return;
    const v = modal.product.variants.find((x) => x.id === modal.variantId);
    if (!v) { toast('Escolha uma opção'); return; }
    const { product, mode, qty } = modal;
    if (qty > v.stock) { toast(`Só temos ${v.stock} em estoque.`); return; }
    setModal(null);
    if (openOrder) {
      withCustomer(() => { addLine(product, v, qty).then((ok) => { if (ok) { if (mode === 'cart') toast('Adicionado ao carrinho'); else startCheckout(null); } }); });
      return;
    }
    if (mode === 'cart') {
      if (await addLine(product, v, qty)) toast('Adicionado ao carrinho');
    } else {
      startCheckout([makeLine(product, v, qty)]);
    }
  }

  // ------------------------------------------------ identificação
  /** Vai para "Finalizar pedido" (directLines = compra direta de um item, sem mexer no carrinho). Pede o celular se precisar. */
  function startCheckout(directLines: CartLine[] | null) {
    setDirect(directLines);
    // customerRef (e não o estado `customer`): esta função pode rodar logo depois do cadastro, a partir de uma ação guardada
    // em um render antigo, onde `customer` ainda era vazio. Sem isso o celular era pedido de novo depois de salvar o cadastro.
    if (customerRef.current) { goCheckout(); return; }
    pendingNext.current = 'checkout';
    setPhoneInput('');
    setModal({ type: 'phone' });
  }

  /** Troca para a tela de finalizar e sobe a página para o topo. */
  function goCheckout() {
    setScreen('checkout');
    window.scrollTo(0, 0);
  }

  /** Procura a cliente pelo celular: se o cadastro estiver completo segue; senão abre o formulário de entrega. */
  async function submitPhone() {
    const phone = normalizeLocalPhone(phoneInput);
    if (phone.length < 10) { toast('Informe o celular com DDD'); return; }
    setBusy(true);
    try {
      const r: any = await liveApi('customer_lookup', slug, { phone });
      if (!r?.ok) { toast(r?.error || 'Não foi possível continuar.'); return; }
      writeLS(`live_phone_${slug}`, phone);
      if (r.found && r.complete) {
        customerRef.current = { ...EMPTY_CUSTOMER, ...r.customer };
        setCustomer({ ...EMPTY_CUSTOMER, ...r.customer });
        setModal(null);
        toast('Encontramos seu cadastro');
        if (pendingNext.current === 'checkout') goCheckout();
        resumePending();
        return;
      }
      setForm({ ...EMPTY_CUSTOMER, ...(r.found ? r.customer : {}), phone });
      setFormError('');
      setModal({ type: 'signup' });
    } catch {
      toast('Sem conexão. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  /** Com o CEP completo: começa a cotar o frete e preenche rua/bairro/cidade/UF pelo ViaCEP. */
  async function fillCep(cepValue: string) {
    const cep = onlyDigits(cepValue);
    if (cep.length !== 8) return;
    // Começa a cotar o frete assim que o CEP fica completo: enquanto a cliente preenche o resto do cadastro,
    // a cotação já roda e, ao abrir "Finalizar pedido", o valor sai do cache na hora.
    if (meta && lines.length > 0) {
      calculateLiveShipping({ tenantId: meta.tenant.id, cep, lines, cartTotal: cartSubtotal(lines), freeAbove: meta.affiliate?.free_ship_min ?? null, freeShip }).catch(() => undefined);
    }
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const d = await r.json();
      if (!d.erro) {
        setForm((f) => ({ ...f, street: d.logradouro || f.street, neighborhood: d.bairro || f.neighborhood, city: d.localidade || f.city, state: d.uf || f.state }));
      }
    } catch { /* o cliente digita manualmente */ }
  }

  /** Valida e salva o cadastro de entrega da cliente no servidor (customer_save) e continua de onde parou. */
  async function submitSignup() {
    setFormError('');
    if (form.name.trim().length < 2) { setFormError('Digite seu nome completo.'); return; }
    if (!validCpf(form.cpf)) { setFormError('CPF inválido. Confira os números.'); return; }
    if (onlyDigits(form.cep).length !== 8 || !form.street || !form.number || !form.neighborhood || !form.city || form.state.length !== 2) {
      setFormError('Preencha CEP, rua, número, bairro, cidade e estado.');
      return;
    }
    if (meta?.payment.requires_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setFormError('Informe um e-mail válido para o pagamento.');
      return;
    }
    setBusy(true);
    try {
      const r: any = await liveApi('customer_save', slug, { customer: { ...form, phone: normalizeLocalPhone(form.phone) } });
      if (!r?.ok) { setFormError(r?.error || 'Não foi possível salvar seus dados.'); return; }
      writeLS(`live_phone_${slug}`, r.phone);
      customerRef.current = { ...form, phone: r.phone };
      setCustomer({ ...form, phone: r.phone });
      setModal(null);
      setShipOptions([]);
      setShipId('');
      if (pendingNext.current === 'checkout' || screen === 'checkout') goCheckout();
      resumePending();
    } catch {
      setFormError('Sem conexão. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  // ------------------------------------------------ cupom e frete
  /** Valida o cupom digitado no servidor (coupon_check) e aplica se for válido. */
  async function applyCoupon() {
    const code = couponInput.trim().toUpperCase();
    if (!code) { setCouponMsg('Digite o código do cupom.'); return; }
    setBusy(true);
    try {
      const r: any = await liveApi('coupon_check', slug, { code, items: lines.map((l) => ({ product_id: l.product_id, qty: l.qty })) });
      if (r?.ok && r.valid) {
        // o servidor valida; guardamos o cupom (e, se ele não veio na vitrine, montamos a prévia pelo valor)
        if (!meta?.coupons.some((c) => c.code === code)) {
          setMeta((m) => m && ({ ...m, coupons: [...m.coupons, { code, discount_type: 'fixed', discount_value: r.discount, min_purchase_amount: 0, min_items_quantity: 0, progressive_tiers: null, apply_to_promotional: true, expires_at: null }] }));
        }
        setCouponCode(code);
        setCouponMsg('');
      } else {
        setCouponCode(null);
        setCouponMsg(r?.message || 'Cupom inválido ou expirado.');
      }
    } catch {
      setCouponMsg('Sem conexão. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  const cepForShipping = customer?.cep || '';
  const phoneForMerge = customer?.phone || '';
  // No checkout: pergunta ao servidor se a cliente tem pedido pago recente (libera "Juntar com pedido anterior").
  useEffect(() => {
    setMergeOk(false);
    if (screen !== 'checkout' || !meta || !phoneForMerge) return;
    let alive = true;
    liveApi('merge_check', slug, { phone: normalizeLocalPhone(phoneForMerge) })
      .then((r: any) => { if (alive) setMergeOk(!!r?.eligible); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [screen, meta?.tenant.id, phoneForMerge, slug]);
  // No checkout: cota o frete para o CEP da cliente e pré-seleciona a opção mais barata.
  useEffect(() => {
    if (screen !== 'checkout' || !meta || !cepForShipping || lines.length === 0) {
      // sem o que cotar (ex.: o carrinho esvaziou no meio da consulta): não deixa "Calculando frete…" preso
      setShipLoading(false);
      return;
    }
    let alive = true;
    (async () => {
      setShipLoading(true);
      const apply = (options: ShippingOption[]) => {
        if (!alive) return;
        setShipOptions(options);
        // Pré-seleciona a transportadora mais barata; frete cadastrado pela loja (ex.: retirada grátis) só vale se a cliente escolher
        // ou se não houver transportadora.
        setShipId((prev) => {
          if (prev === MERGE_SHIP_OPTION.id || options.some((o) => o.id === prev)) return prev;
          // entram as transportadoras e as entregas cadastradas pela loja (ex.: Log4, que fica grátis acima do mínimo);
          // retirada na loja nunca vem marcada sozinha
          const carriers = options.filter((o) => !String(o.id).startsWith('custom_') || (o as any).company === 'Envio');
          return (carriers.length ? carriers : options).slice().sort((a, b) => a.price - b.price)[0]?.id || '';
        });
      };
      // As opções da própria loja (frete fixo, grátis, retirada) aparecem na hora; as das transportadoras entram quando chegam.
      const res = await calculateLiveShipping({ tenantId: meta.tenant.id, cep: cepForShipping, lines, cartTotal: cartSubtotal(lines), onPartial: apply, freeAbove: meta.affiliate?.free_ship_min ?? null, freeShip });
      if (!alive) return;
      apply(res.options);
      setShipNotice(res.notice || '');
      setShipLoading(false);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, meta?.tenant.id, cepForShipping, JSON.stringify(lines.map((l) => [l.product_id, l.qty]))]);

  // Carrinho vazio na tela de pagamento (peça esgotou, reserva venceu ou foi removida): volta para o carrinho em vez de
  // deixar uma tela com total R$ 0,00. Não age enquanto o pagamento está sendo aberto (o carrinho é limpo de propósito).
  useEffect(() => {
    if (screen !== 'checkout' || busy || leavingRef.current || lines.length > 0) return;
    toast('Seu carrinho ficou vazio. Escolha as peças de novo.');
    setDirect(null);
    setScreen('cart');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, busy, lines.length]);

  // Aquece o frete enquanto a cliente ainda está na vitrine/carrinho: ao abrir "Finalizar pedido" o valor já está em cache.
  useEffect(() => {
    if (screen === 'checkout' || !meta || !cepForShipping || cart.length === 0) return;
    calculateLiveShipping({ tenantId: meta.tenant.id, cep: cepForShipping, lines: cart, cartTotal: cartSubtotal(cart), freeAbove: meta.affiliate?.free_ship_min ?? null, freeShip }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, meta?.tenant.id, cepForShipping, JSON.stringify(cart.map((l) => [l.product_id, l.qty]))]);

  // ------------------------------------------------ pedido e pagamento
  /**
   * Toque em "Pagar com Pix / cartão / na retirada": cria o pedido no servidor (create_order) e abre o pagamento
   * pela função create-payment (gateway da própria loja). Se o pagamento não abrir, desfaz o pedido (fora do pedido aberto).
   */
  async function placeOrder(method: 'pix' | 'card' | 'pay_on_pickup' = pay) {
    if (!meta || !customer) return;
    if (method !== 'pay_on_pickup') setPay(method);
    setDonePickup(false);
    // o desconto Pix depende da forma escolhida agora (o estado `pay` só atualiza no próximo render)
    const pixOff = method === 'pix' ? pixDiscountPerOrder([subtotal], meta.payment.pix_discount_percent || 0)[0] : 0;
    // Precisa de frete escolhido e CPF válido.
    if (!selectedShip) { toast('Escolha uma opção de frete'); return; }
    if (!validCpf(customer.cpf)) { setForm({ ...EMPTY_CUSTOMER, ...customer }); setFormError('Confirme seu CPF para continuar.'); setModal({ type: 'signup' }); return; }
    setBusy(true);
    const phone = normalizeLocalPhone(customer.phone);
    try {
      // Cria (ou substitui) o pedido no servidor; se faltou estoque, corrige o carrinho e recarrega a vitrine.
      const prevOrder = openOrder ? null : readLS<number | null>(`live_order_${slug}`, null);
      const order: any = await liveApi('create_order', slug, {
        phone, session_id: sessionId, items: lines.map((l) => ({ product_id: l.product_id, qty: l.qty })),
        coupon_code: couponCode, note, replace_order_id: prevOrder,
      });
      if (!order?.ok) {
        toast(order?.error || 'Não foi possível criar o pedido.');
        if (order?.code === 'INSUFFICIENT_STOCK' || order?.code === 'NOT_AVAILABLE') {
          const pid = Number(order.product_id);
          const stock = Number(order.max_qty ?? order.stock ?? 0);
          const fix = (arr: CartLine[]) => arr.flatMap((l) => (l.product_id !== pid ? [l] : stock > 0 ? [{ ...l, qty: Math.min(l.qty, stock), stock }] : []));
          setCart(fix);
          setDirect((d) => (d ? fix(d) : d));
          loadCatalog({ q: query });
        }
        return;
      }
      writeLS(`live_order_${slug}`, order.order_id);

      // Abre o pagamento (create-payment) com cliente, endereço, frete e totais.
      const shippingData = {
        service_id: selectedShip.raw_id ?? selectedShip.id, service_name: selectedShip.name, company_name: selectedShip.company,
        provider: selectedShip.provider ?? null,
        price: selectedShip.price, delivery_time: selectedShip.delivery_time,
      };
      const payTotal = Math.max(0, order.total - pixOff) + selectedShip.price;
      const { data, error: payErr } = await supabase.functions.invoke('create-payment', {
        body: {
          order_ids: [order.order_id], order_id: order.order_id, cartItems: order.items,
          customerData: { name: customer.name, phone, cpf: customer.cpf, email: customer.email },
          addressData: {
            cep: customer.cep, street: customer.street, number: customer.number, complement: customer.complement,
            neighborhood: customer.neighborhood, city: customer.city, state: customer.state,
          },
          shippingCost: selectedShip.price, shippingData, total: payTotal.toString(),
          coupon_discount: order.coupon_discount || 0, coupon_code: order.coupon_code || null,
          tenant_id: meta.tenant.id, tenant_slug: meta.tenant.slug,
          merge_observation: selectedShip.id === MERGE_SHIP_OPTION.id ? 'Cliente Possui outro Pedido' : null,
          payment_method: method, pix_discount: pixOff,
          return_to: 'live', // a volta do pagamento leva de novo à vitrine da live (onde a roleta abre)
        },
      });

      const fail = async (msg: string) => {
        // Pedido aberto: o carrinho continua no pedido (a cliente pode tentar pagar de novo). Fora disso, desfaz o pedido criado.
        if (!openOrder) {
          await liveApi('cancel_order', slug, { order_id: order.order_id, phone }).catch(() => null);
          writeLS(`live_order_${slug}`, null);
        }
        toast(msg);
      };
      if (payErr) { await fail('Não foi possível iniciar o pagamento. Tente novamente.'); return; }
      if (data?.success === false && data?.error) { await fail(String(data.error)); return; }

      // Resultado: pagar na retirada, link do gateway (sai da página) ou pedido grátis.
      if (data?.pay_on_pickup) {
        // Pedido confirmado sem link de pagamento: o pagamento é concluído na loja
        leavingRef.current = true;
        if (!direct) { setCart([]); writeLS(`live_cart_${slug}`, []); }
        writeLS(`live_order_${slug}`, null);
        rememberPaidWatch(order.order_id, phone);
        setDonePickup(true);
        setScreen('done');
        return;
      }
      const url = data?.init_point || data?.sandbox_init_point;
      if (url) {
        leavingRef.current = true; // o carrinho é limpo de propósito: não é "carrinho vazio"
        if (!direct) { setCart([]); writeLS(`live_cart_${slug}`, []); }
        rememberPaidWatch(order.order_id, phone);
        window.location.href = url;
        return;
      }
      if (data?.free_order) {
        rememberPaidWatch(order.order_id, phone);
        if (!direct) setCart([]);
        setScreen('done');
        return;
      }
      await fail('Resposta inválida do pagamento. Tente novamente.');
    } catch {
      toast('Sem conexão. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  // ------------------------------------------------ vistas
  // Cor da loja aplicada no CSS (--accent).
  const accent = meta?.tenant.primary_color && /^#[0-9a-f]{6}$/i.test(meta.tenant.primary_color) ? meta.tenant.primary_color : null;
  const rootStyle = accent ? ({ '--accent': accent, '--accent-soft': `color-mix(in srgb, ${accent} 12%, white)` } as React.CSSProperties) : undefined;

  /** Percentual de desconto entre o preço atual e o "de". */
  const pct = (price: number, was: number | null) => (was ? Math.round((1 - price / was) * 100) : 0);

  /** Tela da vitrine: cabeçalho, saudação, cupons/fretes/presentes, busca, roleta, kits, "mostrando agora", ofertas e lista. */
  const shopView = () => (
    <div className="panel" style={{ marginTop: 0, borderRadius: 0 }}>
      <div className="phead">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          {meta?.tenant.logo_url ? (
            <img src={meta.tenant.logo_url} alt="" style={{ width: 38, height: 38, borderRadius: '50%', objectFit: 'cover' }} />
          ) : (
            <div className="av">{(meta?.tenant.name || 'L').slice(0, 1)}</div>
          )}
          <div style={{ minWidth: 0 }}>
            <h1>Vitrine da {meta?.tenant.name || 'loja'}</h1>
            <small>{total} peça(s) na live</small>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {rouletteOn && (
            <button className="cartbtn" onClick={() => (spinData ? setSpinOpen(true) : setPrizeOpen(true))} aria-label="Roleta: girar ou consultar meu prêmio" type="button">
              <span aria-hidden="true" style={{ fontSize: 18 }}>🎁</span>
            </button>
          )}
          <button className="cartbtn" onClick={goCart} aria-label="Abrir carrinho" type="button">
            <CartIcon />
            {cartCount > 0 && <span className="badge">{cartCount}</span>}
          </button>
        </div>
      </div>

      {/* Saudação da cliente reconhecida + "Não sou eu" */}
      {customer && (
        <div className="bene ship" style={{ margin: '10px 16px 0', justifyContent: 'space-between' }}>
          <span>Olá, <b>{customer.name.split(' ')[0]}</b>! Já temos seus dados.</span>
          <button className="link" onClick={notMe} type="button" style={{ fontSize: 13 }}>Não sou eu</button>
        </div>
      )}

      {/* Cupom em destaque com botão Copiar e contagem */}
      {featured && (() => {
        const d = describeCoupon(featured);
        return (
          <div className="cp off fcoupon">
            <span className="ic" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9V7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2a2.5 2.5 0 0 0 0 5v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a2.5 2.5 0 0 0 0-5zM9 15l6-6M9.5 9.5h.01M14.5 14.5h.01" /></svg>
            </span>
            <div className="tx">
              <b>{d.title}</b>
              <small>{featured.description || d.rule || 'Cupom da live'}</small>
            </div>
            <div className="fc-act">
              <span className="code">{featured.code}</span>
              <button type="button" className="fc-btn" onClick={() => copyFeatured(featured.code)}>{copyLeft > 0 ? 'Copiado ✓' : 'Copiar'}</button>
            </div>
            {copyLeft > 0 && (
              <div className="fc-note" role="timer" aria-live="off">
                Cupom copiado — <span className="fc-clock">{Math.floor(copyLeft / 60)}:{String(copyLeft % 60).padStart(2, '0')}</span> para usar
              </div>
            )}
          </div>
        );
      })()}

      {/* Faixa de benefícios: frete grátis, frete fixo, cupons e presentes */}
      {meta && (meta.coupons.some((c) => c.code !== featured?.code) || meta.shipping_hints.length > 0 || meta.gifts.length > 0 || meta.affiliate?.free_ship_min != null) && (() => {
        const freeShip = meta.shipping_hints.filter((h) => h.free_min != null).slice(0, 1);
        const fixedShip = meta.shipping_hints.filter((h) => h.free_min == null && !h.pickup && h.price > 0).slice(0, 1);
        // o cupom em destaque já aparece no cartão de cima: não repete na faixa
        const coupons = meta.coupons.filter((c) => c.code !== featured?.code).slice(0, 6);
        const gifts = meta.gifts.slice(0, 3);
        const affShip = meta.affiliate?.free_ship_min != null ? meta.affiliate.free_ship_min : null;
        const count = freeShip.length + fixedShip.length + coupons.length + gifts.length + (affShip != null ? 1 : 0);
        const svg = (d: string) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
        const TRUCK = 'M3 7h11v9H3zM14 10h4l3 3v3h-7zM7 19a1.5 1.5 0 1 0 0-.01M17 19a1.5 1.5 0 1 0 0-.01';
        const TICKET = 'M3 9V7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2a2.5 2.5 0 0 0 0 5v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a2.5 2.5 0 0 0 0-5zM9 15l6-6M9.5 9.5h.01M14.5 14.5h.01';
        const GIFT = 'M4 11h16v9H4zM3 8h18v3H3zM12 8v12M12 8c-1-3-5-3-5-1s3 1 5 1zM12 8c1-3 5-3 5-1s-3 1-5 1z';
        return (
          <div className={`chips${count === 1 ? ' one' : ''}`}>
            {freeShip.map((h) => (
              <div className="cp ship" key={'fs' + h.name}>
                <span className="ic">{svg(TRUCK)}</span>
                <div className="tx"><b>Frete grátis</b><small>em pedidos acima de {brl(h.free_min as number)}</small></div>
              </div>
            ))}
            {affShip != null && (
              <div className="cp ship" key="aff-ship">
                <span className="ic">{svg(TRUCK)}</span>
                <div className="tx"><b>Frete grátis</b><small>em pedidos acima de {brl(affShip)}</small></div>
              </div>
            )}
            {fixedShip.map((h) => (
              <div className="cp ship" key={'ff' + h.name}>
                <span className="ic">{svg(TRUCK)}</span>
                <div className="tx"><b>Frete fixo {brl(h.price)}</b><small>{h.name}</small></div>
              </div>
            ))}
            {coupons.map((c) => {
              const d = describeCoupon(c);
              // título + descrição (editável pelo lojista; sem descrição usa a regra do cupom)
              return (
                <div className="cp off" key={c.code}>
                  <span className="ic">{svg(TICKET)}</span>
                  <div className="tx">
                    <b>{d.title}</b>
                    <small>{c.description || d.rule}</small>
                  </div>
                  <span className="code">{c.auto_apply ? 'automático' : c.code}</span>
                </div>
              );
            })}
            {gifts.map((g) => (
              <div className="cp gift" key={g.name}>
                {g.image_url
                  ? <img className="ic" src={g.image_url} alt={g.name} style={{ objectFit: 'cover', borderRadius: 8 }} />
                  : <span className="ic">{svg(GIFT)}</span>}
                <div className="tx"><b>{g.name}</b><small>em compras acima de {brl(g.minimum_purchase_amount)}{g.left != null ? ` · restam ${g.left}` : ''}</small></div>
              </div>
            ))}
          </div>
        );
      })()}

      {/* Busca (aparece com mais de 12 peças) */}
      {total > 12 || query ? (
        <div style={{ padding: '4px 16px 8px' }}>
          <input
            type="text" value={query} placeholder="Buscar por código ou nome" aria-label="Buscar peça"
            onChange={(e) => { setQuery(e.target.value); loadCatalog({ q: e.target.value }); }}
          />
        </div>
      ) : null}

      {/* Trilha da roleta e cartões "Monte seu kit" */}
      {rouletteOn && roulette && <RouletteTrail cfg={roulette} base={spinBaseValue} spins={spins} />}

      {!query && kits.map((k) => (
        <div className="kitcard" key={k.id}>
          <div className="kc-tx"><small>Monte seu kit</small><b>{k.name}</b><span>{k.pieces} peças por {brl(k.price)} · {k.all ? 'qualquer peça da live' : 'escolha os modelos'}</span></div>
          <button type="button" className="buy" onClick={() => setKitOpen(k)}>Montar</button>
        </div>
      ))}

      {/* "Mostrando agora na live" */}
      {!query && meta?.features?.mostrando_agora?.enabled && meta.showing?.item && (() => {
        const f = meta.showing.item;
        const off = pct(f.price, f.was);
        return (
          <div className="shownow" key={`now-${f.key}-${meta.showing.since || ''}`} role="region" aria-label="Mostrando agora na live">
            <div className="sn-h"><span className="dot" aria-hidden="true" />Mostrando agora</div>
            <div className="sn-b">
              {f.image_url ? (
                <button className="zt" onClick={() => setZoomPhoto({ src: f.image_url as string, alt: f.name })} aria-label={`Ampliar foto: ${f.name}`} type="button">
                  <img src={f.image_url} alt={f.name} width={64} height={64} /><ZoomGlyph />
                </button>
              ) : <div className="sn-i" />}
              <div className="sn-t">
                <div className="t">{f.name}</div>
                {f.was ? <s>{brl(f.was)}</s> : null}
                <strong>{f.price_from ? 'a partir de ' : ''}{brl(f.price)}</strong>
                {off > 0 ? <span className="pc">-{off}%</span> : null}
              </div>
              <div className="sn-a">
                <button className="sq" onClick={() => onAdd(f, 'cart')} aria-label="Adicionar ao carrinho" type="button"><CartIcon plus /></button>
                <button className="buy" onClick={() => onAdd(f, 'buy')} type="button">Comprar</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Ofertas relâmpago com contagem */}
      {!query && flashes.map((flash) => {
        const flashLeft = Math.floor((Date.parse(flash.ends_at) - (tick + clockOffset.current)) / 1000);
        if (flashLeft <= 0) return null;
        const f = flash.item;
        const off = pct(f.price, f.was);
        const hh = String(Math.floor(flashLeft / 3600)).padStart(2, '0');
        const mm = String(Math.floor((flashLeft % 3600) / 60)).padStart(2, '0');
        const ss = String(flashLeft % 60).padStart(2, '0');
        return (
          <div className={`flash${flashLeft <= 60 ? ' urgent' : ''}`} key={`${f.key}|${flash.ends_at}`}>
            <div className="fh">
              <span>Oferta relâmpago{flashLeft <= 60 ? <em>Acaba já!</em> : null}</span>
              <div className="clk" role="timer" aria-label="Tempo restante da oferta">
                <div className="u"><b>{hh}</b><i>h</i></div>
                <div className="u"><b>{mm}</b><i>min</i></div>
                <div className="u sec"><b>{ss}</b><i>seg</i></div>
              </div>
            </div>
            <div className="fb">
              {f.image_url ? (
                <button className="zt fl" onClick={() => setZoomPhoto({ src: f.image_url as string, alt: f.name })} aria-label={`Ampliar foto: ${f.name}`} type="button">
                  <img src={f.image_url} alt={f.name} width={46} height={46} /><ZoomGlyph />
                </button>
              ) : <div className="fi" />}
              <div className="ft">
                <div className="t">{f.name}</div>
                {f.was ? <s>{brl(f.was)}</s> : null}
                <strong>{f.price_from ? 'a partir de ' : ''}{brl(f.price)}</strong>
                {off > 0 ? <span className="pc">-{off}%</span> : null}
              </div>
              <button className="buy" onClick={() => onAdd(f, 'buy')} type="button">Comprar</button>
            </div>
          </div>
        );
      })}

      {/* Lista de produtos */}
      <div className="list">
        {products.map((p, i) => {
          const off = pct(p.price, p.was);
          return (
            <div className="item it" key={p.key}>
              <div className="ph">
                {p.image_url ? (
                  <button className="zt" onClick={() => setZoomPhoto({ src: p.image_url as string, alt: p.name })} aria-label={`Ampliar foto: ${p.name}`} type="button">
                    <img src={p.image_url} alt={p.name} loading={i < 4 ? 'eager' : 'lazy'} decoding="async" width={92} height={92} /><ZoomGlyph />
                  </button>
                ) : null}
                <span className="n">{i + 1}</span>
                {p.is_live && <span className="live">Em LIVE agora</span>}
              </div>
              <div>
                <div className="t">{p.name}</div>
                <div className="tags">
                  {freeMin != null && p.price >= freeMin && <span className="tag ship">Frete grátis</span>}
                  {p.stock > 0 && p.stock <= 5 && <span className="tag stock">Restam {p.stock}</span>}
                  {meta?.features?.selos?.enabled && (meta.badges?.[String(p.id)] || []).map((b) => (
                    <span className="tag" key={b.name} style={{ background: b.color, color: b.text }}>{b.name}</span>
                  ))}
                  {qtyMinTier && (isQtyEligible(p.id) || p.variants.some((v) => isQtyEligible(v.id))) && (
                    <span className="tag qty">Leve {qtyMinTier.qty} por {qtyTierPrice(qtyMinTier, qtd!.unit, brl)}</span>
                  )}
                  {rouletteOn && (() => {
                    const ex = meta?.roulette_extra || {};
                    const n = Math.max(ex[String(p.id)] || 0, ...p.variants.map((v) => ex[String(v.id)] || 0));
                    return n > 0 ? <span className="tag spin">+{n} {n > 1 ? 'giros' : 'giro'}</span> : null;
                  })()}
                </div>
                <div className="bot">
                  <div className="pr">
                    {p.was ? <s>{brl(p.was)}</s> : null}
                    <strong>{p.price_from ? 'a partir de ' : ''}{brl(p.price)}</strong>
                    {off > 0 ? <span className="pc">-{off}%</span> : null}
                  </div>
                  <div className="acts">
                    <button className="sq" onClick={() => onAdd(p, 'cart')} aria-label="Adicionar ao carrinho" type="button"><CartIcon plus /></button>
                    <button className="buy" onClick={() => onAdd(p, 'buy')} type="button">Comprar</button>
                  </div>
                </div>
              </div>
              {/* Tamanhos e cores disponíveis do produto */}
              {(() => {
                // Só as variações que o produto tem (com estoque): tamanho e/ou cor; sem nenhuma, não mostra nada.
                const uniq = (xs: Array<string | null | undefined>) => Array.from(new Set(xs.map((x) => String(x || '').trim()).filter(Boolean)));
                const sizes = uniq(p.variants.length ? p.variants.map((v) => v.size) : [p.size]);
                const colors = uniq(p.variants.length ? p.variants.map((v) => v.color) : [p.color]);
                if (!sizes.length && !colors.length) return null;
                return (
                  <div className="vars">
                    {sizes.length > 0 && <div className="vr"><b>Tam:</b> {sizes.join(' · ')}</div>}
                    {colors.length > 0 && <div className="vr"><b>Cor:</b> {colors.join(' · ')}</div>}
                  </div>
                );
              })()}
            </div>
          );
        })}
        {!loading && products.length === 0 && (
          <div className="center" style={{ padding: '40px 0' }}>
            <h3>Nenhuma peça disponível agora</h3>
            <p className="note">Assim que o lojista liberar peças para a live, elas aparecem aqui.</p>
          </div>
        )}
      </div>

      {/* Marcador da rolagem infinita (carrega mais peças ao aparecer) */}
      {hasMore && (
        <div ref={moreRef} className="center note" style={{ padding: '18px 16px' }}>Carregando mais peças…</div>
      )}
    </div>
  );

  /** Linha de um item no carrinho/resumo (editable = mostra os botões − e +). */
  const lineRow = (l: CartLine, editable: boolean) => {
    const off = pct(l.price, l.was);
    return (
      <div className="ci" key={l.product_id}>
        <div className="ph">{l.image_url ? <img src={l.image_url} alt="" /> : null}</div>
        <div>
          <div className="t" style={{ fontSize: 14 }}>{l.name}</div>
          {l.label ? <div className="var">{l.label}</div> : null}
          <div className="bot" style={{ marginTop: 4 }}>
            <div className="pr">
              <strong>{brl(l.price)}</strong>
              {l.was ? <s>{brl(l.was)}</s> : null}
              {off > 0 ? <span className="pc">-{off}%</span> : null}
            </div>
            {editable ? (
              <div className="qty">
                <button onClick={() => changeQty(l.product_id, l.qty - 1)} aria-label="Diminuir" type="button">−</button>
                <span>{l.qty}</span>
                <button onClick={() => changeQty(l.product_id, l.qty + 1)} aria-label="Aumentar" type="button">+</button>
              </div>
            ) : <span className="note">x{l.qty}</span>}
          </div>
        </div>
      </div>
    );
  };

  /** Linha do presente ganho (R$ 0,00). */
  const giftRow = gift ? (
    <div className="gift-row">
      {gift.image_url
        ? <img className="ph" src={gift.image_url} alt={gift.name} style={{ objectFit: 'cover' }} />
        : <div className="ph" style={{ display: 'grid', placeItems: 'center', fontSize: 28 }}>🎁</div>}
      <div>
        <div className="t" style={{ fontSize: 14 }}>{gift.name}</div>
        <div className="note" style={{ marginTop: 6 }}>R$ 0,00 · x1</div>
      </div>
    </div>
  ) : null;

  /** Bloco do cupom: mostra o cupom aplicado ou o campo para digitar. */
  const couponBlock = () => {
    if (couponOff > 0 && effectiveCode) {
      return (
        <div className="line">
          <span>🏷 Cupom {effectiveCode} {couponIsAuto ? 'aplicado automaticamente' : 'aplicado'}</span>
          <span className="v">-{brl(couponOff)}</span>
        </div>
      );
    }
    return (
      <div className="line" style={{ display: 'block' }}>
        <span>Cupom de desconto</span>
        <div className="cupom-in">
          <input id="ls-cupom" type="text" value={couponInput} onChange={(e) => setCouponInput(e.target.value)} placeholder="Digite o código" autoCapitalize="characters" aria-label="Código do cupom" />
          <button className="mini" onClick={applyCoupon} disabled={busy} type="button">Aplicar</button>
        </div>
        {(couponMsg || (couponCode && !couponCalc.ok)) && <div className="msg bad">{couponMsg || couponCalc.message}</div>}
      </div>
    );
  };

  /** Tela do carrinho: avisos (reserva, frete grátis, presente, kits, faixas), itens, cupom e rodapé com total. */
  const cartView = () => (
    <>
      <div className="hdr">
        <button onClick={() => { setDirect(null); setScreen('shop'); }} aria-label="Voltar" type="button"><BackIcon /></button>
        <div className="c">Carrinho ({cartCount})<small>{customer ? `Entrega em ${customer.city}` : 'Endereço será pedido ao finalizar'}</small></div>
        <span />
      </div>
      <div className="full">
        {cart.length === 0 ? (
          <div className="sec center" style={{ marginTop: 40, padding: '40px 16px' }}>
            <div style={{ fontSize: 40 }}>🛍</div>
            <h3 style={{ marginTop: 8 }}>Seu carrinho está vazio</h3>
            <p className="note">Toque no carrinho com + em qualquer peça da vitrine.</p>
            <button className="cta" onClick={() => setScreen('shop')} type="button" style={{ marginTop: 14 }}>Ver a vitrine</button>
          </div>
        ) : (
          <div className="sec">
            <div className="store">{meta?.tenant.name}</div>
            {/* Avisos de benefícios e do que falta para ganhar */}
            {reserveLeft !== null && reserveLeft > 0 && meta?.settings.reserve_mode === 'cart' && (
              <div className="bene gift" style={{ marginTop: 10 }}>⏱ Peças reservadas por {mmss(reserveLeft)}</div>
            )}
            {freeMin != null && (subtotal - couponOff >= freeMin
              ? <div className="bene ship">🚚 Você ganhou frete grátis!</div>
              : <div className="bene ship" style={{ background: 'var(--bg)', color: 'var(--muted)' }}>🚚 Faltam {brl(freeMin - (subtotal - couponOff))} para o frete grátis</div>)}
            {gift && <div className="bene gift">🎁 Você ganhou {gift.name}</div>}
            {kitCalc?.applied.map((a) => (
              <div className="bene qty" key={a.kit_id}>🧩 {a.count > 1 ? `${a.count}× ` : ''}{a.name} aplicado</div>
            ))}
            {kits.map((k) => {
              const pr = kitProgress(baseLines.map((l, i) => ({ product_id: l.product_id, price: l.price, qty: l.qty, blocked: i === upsellCalc?.index })), k as Kit);
              return pr.have > 0 && pr.missing > 0
                ? <div className="bene qty" key={`p-${k.id}`} style={{ background: 'var(--bg)', color: 'var(--muted)' }}>🧩 Falta{pr.missing > 1 ? 'm' : ''} {pr.missing} {pr.missing > 1 ? 'peças' : 'peça'} do {k.name}</div>
                : null;
            })}
            {qtyCalc?.tier && <div className="bene qty">🏷 {qtd!.unit === 'piece' || qtd!.unit === 'order' ? `${qtyCalc.eligibleQty} peças por ${qtyTierPrice(qtyCalc.tier, qtd!.unit, brl)}` : `${qtyCalc.tier.qty} peças por ${qtyTierPrice(qtyCalc.tier, qtd!.unit, brl)}`}{qtyCalc.saving > 0 ? `: você economiza ${brl(qtyCalc.saving)}` : ''}</div>}
            {qtyNext && <div className="bene qty" style={{ background: 'var(--bg)', color: 'var(--muted)' }}>🏷 Falta{qtyNext.missing > 1 ? 'm' : ''} {qtyNext.missing} {qtyNext.missing > 1 ? 'peças' : 'peça'} para levar {qtyNext.tier.qty} por {qtyTierPrice(qtyNext.tier, qtd!.unit, brl)}</div>}
            {freeShip && (itemCount >= freeShip.min_items
              ? <div className="bene ship">🚚 Você ganhou frete grátis ({freeShip.service_name})!</div>
              : <div className="bene ship" style={{ background: 'var(--bg)', color: 'var(--muted)' }}>🚚 Falta{freeShip.min_items - itemCount > 1 ? 'm' : ''} {freeShip.min_items - itemCount} {freeShip.min_items - itemCount > 1 ? 'itens' : 'item'} para o frete grátis</div>)}
            {/* preço por peça já com faixa, kit e upsell (mesma conta do total); o carrinho guardado continua com o preço cheio */}
            {(direct ? cart : lines).map((l) => lineRow(l, true))}
            {giftRow}
            {couponBlock()}
          </div>
        )}
      </div>
      {/* Rodapé: economia, total e "Finalizar compra" */}
      {cart.length > 0 && (
        <div className="foot"><div className="in">
          {(original - subtotal + couponOff + promoOff) > 0 && <div className="save">Você está economizando {brl(original - subtotal + couponOff + promoOff)}</div>}
          <div className="row">
            <div><div className="tot">{brl(Math.max(0, subtotal - couponOff - promoOff))}</div>{((freeMin != null && subtotal - couponOff >= freeMin) || (freeShip && itemCount >= freeShip.min_items)) && <div className="sub">Frete grátis</div>}</div>
            <button className="cta" onClick={() => startCheckout(null)} type="button">Finalizar compra ({cartCount})</button>
          </div>
        </div></div>
      )}
    </>
  );

  /** Tela de finalizar pedido: monta as linhas do resumo e entrega tudo para o componente FinalizarPedido. */
  const checkoutView = () => {
    if (!customer) return null;
    const linhasResumo: LinhaResumo[] = [];
    if (original > subtotal) linhasResumo.push({ chave: 'orig', rotulo: 'Preço original', valor: brl(original), sb: true });
    if (original > subtotal) linhasResumo.push({ chave: 'descprod', rotulo: 'Desconto no produto', valor: <>- {brl(original - subtotal)}</>, neg: true, sb: true });
    if (couponOff > 0) linhasResumo.push({ chave: 'cupom', rotulo: <>Cupom {effectiveCode}</>, valor: <>- {brl(couponOff)}</>, neg: true });
    promoCalc.linhas.forEach((l, i) => linhasResumo.push({ chave: `promo${i}`, rotulo: l.nome || 'Promoção', valor: <>- {brl(l.desconto)}</>, neg: true }));
    if (rouletteOn && spins > 0) linhasResumo.push({ chave: 'roleta', rotulo: '🎡 Rodadas na roleta', valor: spins, sb: true });
    return (
      <FinalizarPedido
        onVoltar={() => { setScreen(direct ? 'shop' : 'cart'); }}
        aviso={reserveLeft !== null && reserveLeft > 0 && meta?.settings.reserve_mode === 'cart' && !direct && (
          <div className="hold" style={{ margin: '8px 16px 0' }}>⏱ Peças reservadas por <b>{mmss(reserveLeft)}</b></div>
        )}
        endereco={customer}
        onAtualizarEndereco={() => { setForm({ ...EMPTY_CUSTOMER, ...customer }); setFormError(''); pendingNext.current = null; setModal({ type: 'signup' }); }}
        onNaoSouEu={recognizedBy ? notMe : null}
        nomeLoja={meta?.tenant.name}
        nota={note}
        onNota={() => { setNoteDraft(note); setModal({ type: 'note' }); }}
        itens={<>{lines.map((l) => lineRow(l, false))}{giftRow}</>}
        freteCarregando={shipLoading}
        opcoesFrete={allShipOptions}
        freteAviso={shipNotice}
        freteEscolhido={shipId}
        onEscolherFrete={setShipId}
        cupom={couponBlock()}
        subtotal={subtotal}
        linhasResumo={linhasResumo}
        freteTexto={selectedShip ? (shipPrice ? brl(shipPrice) : 'Grátis') : '—'}
        total={baseTotal}
        pix={{ ativo: !!meta?.payment.pix, percentual: pixPctMeta, total: pixTotal }}
        cartao={{ ativo: !!meta?.payment.card, total: baseTotal, info: cardInfoText }}
        economia={original - subtotal + couponOff + promoOff}
        retirada={{ disponivel: !!pickupAvailable, marcada: pickupPay, onMarcar: setPickupPay, ativa: !!pickupOn }}
        ocupado={busy}
        podePagar={!!selectedShip && lines.length > 0}
        onPagar={(m) => placeOrder(m)}
      />
    );
  };

  /** Tela de pedido concluído (mensagem diferente para "pagar na retirada"). */
  const doneView = () => (
    <div className="center" style={{ padding: '0 16px' }}>
      <div className="ok-badge">✓</div>
      <h2 style={{ fontSize: 24 }}>Pedido confirmado!</h2>
      {/* ATENÇÃO: no "pagar na retirada" aparece o selo "✓ Pago", mas o pagamento ainda vai ser feito na loja. */}
      {donePickup && (
        <div style={{ margin: '10px 0 0' }}>
          <span style={{ display: 'inline-block', padding: '4px 12px', borderRadius: 999, background: '#fef9c3', color: '#dc2626', border: '2px solid #eab308', fontWeight: 700 }}>✓ Pago</span>
          <p style={{ color: '#b45309', fontWeight: 600, margin: '8px 0 0' }}>Pagar na retirada: o pagamento deverá ser concluído na loja.</p>
        </div>
      )}
      <p style={{ color: 'var(--muted)', margin: '8px 0 22px' }}>{donePickup ? 'Retire seu pedido na loja e pague no balcão.' : 'Enviaremos os detalhes no seu WhatsApp. Pode voltar para a live.'}</p>
      <button className="cta block" onClick={() => { setDirect(null); setScreen('shop'); }} type="button">Voltar para a live</button>
    </div>
  );

  /** Campo de formulário simples (rótulo + caixa de texto). */
  const field = (id: string, label: string, value: string, onChange: (v: string) => void, extra: Record<string, unknown> = {}) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="text" value={value} onChange={(e) => onChange(e.target.value)} {...extra} />
    </div>
  );

  // ===== Seção: Janelas (variação, celular, cadastro, nota) =====
  /** Desenha a janela aberta no momento (modal). Fechar a de celular/cadastro cancela a ação que estava esperando. */
  const sheets = () => {
    if (!modal) return null;
    const close = () => { if (modal.type === 'phone' || modal.type === 'signup') pendingAction.current = null; setModal(null); };
    // Janela de variação: escolha por cor/tamanho (quando a variação tem) ou por lista de opções; depois a quantidade.
    if (modal.type === 'variant') {
      const p = modal.product;
      const vs = p.variants;
      const colors = Array.from(new Set(vs.map((x) => x.color).filter(Boolean))) as string[];
      const sizes = Array.from(new Set(vs.map((x) => x.size).filter(Boolean))) as string[];
      const needC = colors.length > 0;
      const needS = sizes.length > 0;
      const grouped = needC || needS;
      // dimensão com uma única opção já vem escolhida
      const selColor = needC ? (modal.color ?? (colors.length === 1 ? colors[0] : null)) : null;
      const selSize = needS ? (modal.size ?? (sizes.length === 1 ? sizes[0] : null)) : null;
      const v = grouped
        ? ((!needC || selColor) && (!needS || selSize)
            ? vs.find((x) => (!needC || x.color === selColor) && (!needS || x.size === selSize)) || null
            : null)
        : vs.find((x) => x.id === modal.variantId) || null;
      const price = v ? v.price : p.price;
      const was = v ? v.was : p.was;
      const colorImg = (col: string) => vs.find((x) => x.color === col && x.image_url)?.image_url || p.image_url;
      const headImg = v?.image_url || (selColor ? colorImg(selColor) : null) || p.image_url;
      const maxQty = Math.min(9, Math.max(1, v?.stock ?? 9));

      /** Marca cor/tamanho e acha a variação correspondente (limpa o tamanho se não existir na nova cor). */
      const pick = (color: string | null, size: string | null) => {
        const c = needC ? color : null;
        let s2 = needS ? size : null;
        // se o tamanho já escolhido não existe (ou está esgotado) na nova cor, limpa o tamanho
        if (needC && needS && c && s2 && !vs.some((x) => x.color === c && x.size === s2 && x.stock > 0)) s2 = null;
        const done = (!needC || c) && (!needS || s2);
        const found = done ? vs.find((x) => (!needC || x.color === c) && (!needS || x.size === s2)) : null;
        setModal({ ...modal, color: c, size: s2, variantId: found?.id ?? null, qty: Math.min(modal.qty, Math.max(1, found?.stock ?? 9)) });
      };
      const colorOk = (col: string) => vs.some((x) => x.color === col && x.stock > 0 && (!selSize || x.size === selSize));
      const sizeOk = (sz: string) => vs.some((x) => x.size === sz && x.stock > 0 && (!selColor || x.color === selColor));
      const missing = [!selColor && needC ? 'a cor' : '', !selSize && needS ? 'o tamanho' : ''].filter(Boolean).join(' e ');

      return (
        <>
          <div className="scrim" onClick={close} />
          <div className="sheet" role="dialog" aria-modal="true" aria-label="Escolha a opção do produto">
            <div className="top">
              <div className="ph">{headImg ? (
                <button className="zt" onClick={() => setZoomPhoto({ src: headImg, alt: p.name })} aria-label={`Ampliar foto: ${p.name}`} type="button">
                  <img src={headImg} alt="" /><ZoomGlyph />
                </button>
              ) : null}</div>
              <div style={{ minWidth: 0 }}>
                <div className="pr">
                  {!v && p.price_from ? <small style={{ marginRight: 4 }}>a partir de</small> : null}
                  <strong>{brl(price)}</strong>{was ? <s style={{ display: 'inline', marginLeft: 6 }}>{brl(was)}</s> : null}{pct(price, was) > 0 ? <span className="pc">-{pct(price, was)}%</span> : null}
                </div>
                <div className="note" style={{ marginTop: 6 }}>{p.name}</div>
                {v && v.stock > 0 && v.stock <= 5 ? <div className="stock-hint">Restam {v.stock}</div> : null}
              </div>
              <button className="x" onClick={close} aria-label="Fechar" type="button">×</button>
            </div>

            {/* Botões de cor e tamanho, ou lista de opções */}
            {grouped ? (
              <>
                {needC && (
                  <>
                    <h3 className="og-title">Cor ({colors.length})</h3>
                    <div className="cgrid">
                      {colors.map((col) => (
                        <button className="ct" key={col} aria-pressed={selColor === col} disabled={!colorOk(col)} onClick={() => pick(col, selSize)} type="button">
                          <span className="im">{colorImg(col) ? <img src={colorImg(col) as string} alt="" decoding="async" /> : null}</span>
                          <span className="nm">{col}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {needS && (
                  <>
                    <h3 className="og-title">Tamanho</h3>
                    <div className="sgrid">
                      {sizes.map((sz) => (
                        <button className="st" key={sz} aria-pressed={selSize === sz} disabled={!sizeOk(sz)} onClick={() => pick(selColor, sz)} type="button">{sz}</button>
                      ))}
                    </div>
                  </>
                )}
              </>
            ) : (
              <>
                <h3 className="og-title">Escolha uma opção ({vs.length})</h3>
                <div className="vgrid">
                  {vs.map((x) => (
                    <button className="vt" key={x.id} aria-pressed={modal.variantId === x.id} disabled={x.stock <= 0} onClick={() => setModal({ ...modal, variantId: x.id })} type="button">
                      {x.label}{x.stock <= 0 ? <><br /><small>esgotado</small></> : null}
                    </button>
                  ))}
                </div>
              </>
            )}

            {/* Quantidade e botão de confirmar */}
            <div className="qrow" style={{ marginTop: 16 }}>
              <span>Quantidade</span>
              <div className="qty">
                <button onClick={() => setModal({ ...modal, qty: Math.max(1, modal.qty - 1) })} aria-label="Diminuir" type="button">−</button>
                <span>{modal.qty}</span>
                <button onClick={() => setModal({ ...modal, qty: Math.min(maxQty, modal.qty + 1) })} aria-label="Aumentar" type="button">+</button>
              </div>
            </div>
            <button className="cta block" onClick={confirmVariant} disabled={!v || v.stock <= 0} type="button">
              {!v ? (grouped && missing ? `Escolha ${missing}` : 'Escolha uma opção') : modal.mode === 'buy' ? 'Comprar agora' : 'Adicionar ao carrinho'}
            </button>
          </div>
        </>
      );
    }
    // Janela "Qual é o seu celular?".
    if (modal.type === 'phone') {
      return (
        <>
          <div className="scrim" onClick={close} />
          <div className="sheet" role="dialog" aria-modal="true">
            <div className="top">
              <div><h3>Qual é o seu celular?</h3><p className="note">Se você já comprou com a gente, trazemos seu endereço. Só pedimos uma vez.</p></div>
              <button className="x" onClick={close} aria-label="Fechar" type="button">×</button>
            </div>
            <div className="field">
              <label htmlFor="ls-phone">Celular (WhatsApp)</label>
              <input id="ls-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="(11) 90000-0000" value={phoneInput} onChange={(e) => setPhoneInput(formatPhone(e.target.value))} onKeyDown={(e) => e.key === 'Enter' && submitPhone()} autoFocus />
            </div>
            <button className="cta block" onClick={submitPhone} disabled={busy} type="button">{busy ? 'Buscando…' : 'Continuar'}</button>
          </div>
        </>
      );
    }
    // Janela "Seus dados de entrega" (cadastro).
    if (modal.type === 'signup') {
      const set = (k: keyof LiveCustomer) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
      return (
        <>
          <div className="scrim" onClick={close} />
          <div className="sheet" role="dialog" aria-modal="true">
            <div className="top">
              <div><h3>Seus dados de entrega</h3><p className="note">Salvamos para as próximas compras. Você não precisa digitar de novo.</p></div>
              <button className="x" onClick={close} aria-label="Fechar" type="button">×</button>
            </div>
            <div className="field"><label htmlFor="ls-s-tel">Celular</label><input id="ls-s-tel" type="tel" value={formatPhone(form.phone)} readOnly /></div>
            {field('ls-s-nome', 'Nome completo', form.name, set('name'), { autoComplete: 'name' })}
            {field('ls-s-cpf', 'CPF', formatCpf(form.cpf), (v) => set('cpf')(onlyDigits(v)), { inputMode: 'numeric', placeholder: '000.000.000-00' })}
            {meta?.payment.requires_email && field('ls-s-email', 'E-mail', form.email, set('email'), { type: 'email', autoComplete: 'email' })}
            <div className="g2">
              {field('ls-s-cep', 'CEP', formatCep(form.cep), (v) => { set('cep')(onlyDigits(v)); if (onlyDigits(v).length === 8) fillCep(v); }, { inputMode: 'numeric', placeholder: '00000-000', autoComplete: 'postal-code' })}
              {field('ls-s-num', 'Número', form.number, set('number'), { inputMode: 'numeric' })}
            </div>
            {field('ls-s-rua', 'Rua', form.street, set('street'))}
            <div className="g31">
              {field('ls-s-bairro', 'Bairro', form.neighborhood, set('neighborhood'))}
              {field('ls-s-comp', 'Complemento', form.complement, set('complement'))}
            </div>
            <div className="g31">
              {field('ls-s-cid', 'Cidade', form.city, set('city'))}
              {field('ls-s-uf', 'UF', form.state, (v) => set('state')(v.toUpperCase().slice(0, 2)), { maxLength: 2 })}
            </div>
            {formError && <div className="msg bad" style={{ marginBottom: 10 }}>{formError}</div>}
            <button className="cta block" onClick={submitSignup} disabled={busy} type="button">{busy ? 'Salvando…' : 'Salvar e continuar'}</button>
          </div>
        </>
      );
    }
    // Janela "Nota para a loja".
    return (
      <>
        <div className="scrim" onClick={close} />
        <div className="sheet" role="dialog" aria-modal="true">
          <div className="top"><h3>Nota para a loja</h3><button className="x" onClick={close} aria-label="Fechar" type="button">×</button></div>
          <div className="field"><textarea value={noteDraft} maxLength={300} onChange={(e) => setNoteDraft(e.target.value)} placeholder="Ex.: presente, embrulhar para presente" aria-label="Nota" /></div>
          <button className="cta block" onClick={() => { setNote(noteDraft.trim()); close(); }} type="button">Salvar nota</button>
        </div>
      </>
    );
  };

  // ===== Seção: Tela final (escolhe a tela atual + janelas e pop-ups por cima) =====
  return (
    <div className="ls-root" style={rootStyle}>
      <div className="wrap" style={{ minHeight: '100vh', paddingBottom: cartCount > 0 && screen === 'shop' ? `calc(${barOn ? 136 : 110}px + env(safe-area-inset-bottom, 0px))` : undefined }}>
        {loading ? (
          <ShopSkeleton />
        ) : error ? (
          <div className="center" style={{ padding: '80px 16px' }}><h3>Ops</h3><p className="note" style={{ marginTop: 6 }}>{error}</p></div>
        ) : screen === 'shop' ? shopView()
          : screen === 'cart' ? cartView()
          : screen === 'checkout' ? checkoutView()
          : doneView()}
      </div>
      {/* Janelas e pop-ups: pré-cadastro, consulta de prêmio, roleta, prova social, kit, upsell, foto ampliada, barra do carrinho e aviso */}
      {sheets()}
      {meta?.features?.precadastro && !leadDone && !loading && !error && (
        <LeadGate
          slug={slug}
          storeName={meta.tenant.name}
          onDone={(lead) => { writeLS(`live_lead_${slug}`, lead.phone); if (lead.lucky_number != null) writeLS(`live_lucky_${slug}`, lead.lucky_number); setLeadDone(true); }}
        />
      )}
      {prizeOpen && (
        <PrizeLookup
          slug={slug}
          defaultOrder={String(readLS<number | string | null>(`live_order_${slug}`, null) ?? '')}
          defaultPhone={customer?.phone || ''}
          onClose={() => setPrizeOpen(false)}
          onPaid={(orderId, prizes, wheel) => {
            if (!prizes.length) return;
            setPrizeOpen(false);
            setSpinData({ orderId, prizes, wheel, celebrate: false });
            setSpinOpen(true);
          }}
        />
      )}
      {spinOpen && spinData && (
        <RouletteSpin
          orderId={spinData.orderId}
          prizes={spinData.prizes}
          wheel={spinData.wheel}
          colors={roulette?.colors}
          ring={roulette?.ring}
          celebrate={spinData.celebrate}
          seen={Number(readLS<number>(`live_roulette_seen_${slug}_${spinData.orderId}`, 0)) || 0}
          onSeen={(n) => writeLS(`live_roulette_seen_${slug}_${spinData.orderId}`, n)}
          onClose={() => { setSpinOpen(false); setSpinData((d) => (d ? { ...d, celebrate: false } : d)); }}
        />
      )}
      {meta?.features?.prova_social?.enabled && screen === 'shop' && !loading && !error && (meta.features.precadastro ? leadDone : true) && (
        <SocialProof slug={slug} intervalSec={meta.features.prova_social.interval_sec} />
      )}
      {kitOpen && (
        <KitBuilder kit={kitOpen} busy={busy} onClose={() => setKitOpen(null)}
          onConfirm={(picks) => { setKitOpen(null); addMany(picks).then((ok) => ok && toast('Kit adicionado ao carrinho')); }} />
      )}
      {upsellOpen && upsellItem && upsellCfg && (() => {
        const off = upsellCfg.discount_pct;
        const c = Math.round(upsellItem.price * 100);
        const price = (c - Math.round((c * off) / 100)) / 100; // mesma conta de applyUpsell para 1 unidade
        return (
          <>
            <div className="scrim" onClick={() => { setUpsellOpen(false); setScreen('cart'); }} />
            <div className="sheet upsell" role="dialog" aria-modal="true" aria-labelledby="ls-up-title">
              <div className="up-tag">Só aparece uma vez</div>
              <h3 id="ls-up-title">Leve também {upsellItem.name} com {off}% OFF</h3>
              {upsellItem.image_url && <img src={upsellItem.image_url} alt="" className="up-img" />}
              <div className="up-pr"><s>{brl(upsellItem.price)}</s> <strong>{upsellItem.price_from ? 'a partir de ' : ''}{brl(price)}</strong></div>
              <p className="note">Desconto em 1 unidade, junto com as peças do seu carrinho.</p>
              <button className="cta block" type="button" onClick={acceptUpsell}>Quero com {off}% OFF</button>
              <button className="link block" type="button" style={{ marginTop: 10, width: '100%' }} onClick={() => { setUpsellOpen(false); setScreen('cart'); }}>Não, obrigada</button>
            </div>
          </>
        );
      })()}
      {zoomPhoto && <ImageLightbox key={zoomPhoto.src} src={zoomPhoto.src} alt={zoomPhoto.alt} onClose={() => setZoomPhoto(null)} />}
      {cartCount > 0 && screen === 'shop' && !loading && !error && (
        <div className="foot"><div className="in">
          {barOn && (original - subtotal + couponOff + promoOff) > 0 && (
            <div className="save" style={{ marginBottom: 6 }}>Você economiza {brl(original - subtotal + couponOff + promoOff)}</div>
          )}
          <button className="cta block" onClick={goCart} type="button" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Ver carrinho · {cartCount} {cartCount > 1 ? 'peças' : 'peça'}</span><span>{brl(barOn ? Math.max(0, subtotal - couponOff - promoOff) : cartSubtotal(cart))}</span>
          </button>
        </div></div>
      )}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </div>
  );
}
