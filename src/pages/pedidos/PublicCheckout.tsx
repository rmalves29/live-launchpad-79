/**
 * Checkout público da loja (rota /t/:slug/checkout). Componente padrão exportado: PublicCheckout.
 * Quem usa: a cliente final, sem login, pelo link da loja.
 * O que faz:
 * 1) Carrega a loja pelo slug da URL (view tenants_public).
 * 2) A cliente busca os pedidos em aberto pelo telefone ou pelo @ do Instagram/TikTok (edge function public-checkout-orders).
 * 3) Marca os pedidos, preenche dados e endereço, escolhe o frete, a forma de pagamento e aplica cupom ou presente.
 * 4) Paga: a edge function create-payment gera a cobrança no gateway da PRÓPRIA loja (InfinitePay > Pagar.me > Mercado Pago)
 *    e a tela redireciona para o link. A confirmação do pagamento vem só pelos webhooks, nunca por esta tela.
 * Também mostra o histórico de pedidos pagos e pede permissão de notificações (push) do navegador.
 * Totais: a conta local usa o mesmo arquivo da cobrança (supabase/functions/_shared/order-totals.ts) e o total final
 * mostrado vem do servidor (edge function checkout-resumo).
 * Tabelas lidas direto: tenants_public, gifts, product_promotions, app_settings, integration_pagarme, integration_mp,
 * integration_infinitepay, tenant_shipping_defaults, coupons e customers.
 * Frete: ViaCEP para o endereço, fretes cadastrados pela loja e as edge functions das integrações de frete ativas.
 * Partes da tela ficam em src/components/checkout (busca, seleção, frete, pagamento, resumo e histórico).
 */
import { useState, useEffect, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Progress } from '@/components/ui/progress';
import { Checkbox } from '@/components/ui/checkbox';
import { Loader2, User, MapPin, Search, ShoppingCart, Package, Store, Phone, AlertTriangle, Truck, CreditCard, Percent, Gift, Eye, History, CheckCircle2, Ban, Merge } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { formatPhoneForDisplay, normalizeForStorage } from '@/lib/phone-utils';
import { cleanHandle, missingFieldsForHandleCheckout, type CheckoutLookupType } from '@/lib/social-handle';
import { formatBrasiliaDate, formatBrasiliaDateLong } from '@/lib/date-utils';
import { formatCurrency, formatCPF } from '@/lib/utils';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import { fetchCustomShippingOptions } from '@/hooks/useCustomShippingOptions';
import { buildFreteBaratoCheckoutPackage } from '@/lib/fretebarato-checkout';
import { useOrderMerge, MERGE_ORDER_SHIPPING_OPTION } from '@/hooks/useOrderMerge';
import { getActiveShippingIntegrations, shippingProviderLabel, ShippingProvider, type ActiveShippingIntegration } from '@/lib/shipping-utils';
import { addDeliveryDays, loadExtraDeliveryDays } from '@/lib/shipping-days';
import { PushOptInDialog } from '@/components/push/PushOptInDialog';
import { getExistingSubscription, isPushSupported } from '@/lib/push-client';
import { BuscaPedidosCard } from '@/components/checkout/BuscaPedidosCard';
import { SelecaoPedidosCard } from '@/components/checkout/SelecaoPedidosCard';
import { OpcoesFrete } from '@/components/checkout/OpcoesFrete';
import { FormaPagamento } from '@/components/checkout/FormaPagamento';
import { ResumoValores } from '@/components/checkout/ResumoValores';
import { HistoricoPedidosCard } from '@/components/checkout/HistoricoPedidosCard';
import { isPickupAwaitingPayment, type Order } from '@/components/checkout/tipos';
import { computeOrderTotals, round2 } from '../../../supabase/functions/_shared/order-totals.ts';


// ===== Seção: Tipos e funções de apoio =====
/** Dados públicos da loja usados na tela (nome, slug, logo e cor). */
interface Tenant {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  primary_color: string | null;
  phone: string | null;
}

/** Lê a mensagem de erro real que a edge function devolveu (texto, JSON ou fluxo de dados); se não achar, usa uma mensagem padrão. */
async function getEdgeFunctionErrorMessage(err: any): Promise<string> {
  // Supabase FunctionsError geralmente vem com `context` contendo status + body.
  // Em alguns ambientes o `body` pode vir como ReadableStream, então precisamos consumi-lo.
  try {
    const body = err?.context?.body;

    const tryParseJsonString = (s: string) => {
      const parsed = JSON.parse(s);
      if (typeof parsed?.error === 'string' && parsed.error.trim()) return parsed.error;
      if (typeof parsed?.message === 'string' && parsed.message.trim()) return parsed.message;
      if (typeof parsed?.details?.message === 'string' && parsed.details.message.trim()) return parsed.details.message;
      return null;
    };

    if (typeof body === 'string' && body.trim()) {
      const msg = tryParseJsonString(body);
      if (msg) return msg;
    }

    // ReadableStream
    if (body && typeof body?.getReader === 'function') {
      const reader = body.getReader();
      const chunks: Uint8Array[] = [];
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) chunks.push(value);
      }
      const text = new TextDecoder().decode(concatUint8(chunks));
      if (text.trim()) {
        try {
          const msg = tryParseJsonString(text);
          if (msg) return msg;
        } catch {
          // ignore
        }
        return text;
      }
    }
  } catch {
    // ignore
  }

  return err?.message || 'Não foi possível processar o pagamento.';
}

/** Junta vários pedaços de bytes em um só (usado para ler o corpo do erro em fluxo). */
function concatUint8(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

// ===== Seção: Componente da tela =====
/** Tela do checkout público. Tudo é filtrado pela loja do slug; não há login. */
const PublicCheckout = () => {
  const { slug: rawSlug } = useParams<{ slug: string }>();
  // Limpa o slug da URL: decodifica, tira caracteres invisíveis e espaços e deixa em minúsculas.
  const slug = (() => {
    if (!rawSlug) return rawSlug;
    try { return decodeURIComponent(rawSlug).replace(/[\u200B-\u200D\uFEFF\u2060\u00AD]/g, '').trim().toLowerCase(); }
    catch { return rawSlug.replace(/[\u200B-\u200D\uFEFF\u2060\u00AD]/g, '').trim().toLowerCase(); }
  })();
  const { toast } = useToast();
  
  // Estados da loja (dados, carregando e erro).
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loadingTenant, setLoadingTenant] = useState(true);
  const [tenantError, setTenantError] = useState<string | null>(null);
  
  // Estados da busca de pedidos e do contato digitado (no modo @, telefone e Instagram vêm do formulário).
  const [phone, setPhone] = useState('');
  // Como a cliente buscou os pedidos: telefone, @ do Instagram ou @ do TikTok
  const [lookupType, setLookupType] = useState<CheckoutLookupType>('phone');
  const [handleInput, setHandleInput] = useState('');
  // Modo da última busca feita (o que vale para o formulário de pagamento)
  const [searchedBy, setSearchedBy] = useState<CheckoutLookupType>('phone');
  const [contactPhone, setContactPhone] = useState('');
  const [contactInstagram, setContactInstagram] = useState('');
  const byHandle = searchedBy !== 'phone';
  // Janela de permissão de notificações (push) do navegador.
  const [pushDialogOpen, setPushDialogOpen] = useState(false);
  const pushAutoAskedRef = useRef(false);

  // Abrir o popup de notificações assim que a cliente entra no checkout,
  // para TODAS as clientes — sem depender da busca por telefone.
  useEffect(() => {
    if (!tenant || pushAutoAskedRef.current) return;
    pushAutoAskedRef.current = true;
    (async () => {
      let alreadySubscribed = false;
      try {
        if (isPushSupported() && typeof Notification !== 'undefined') {
          const existing = await getExistingSubscription();
          alreadySubscribed = !!existing && Notification.permission === 'granted';
        }
      } catch {}
      if (alreadySubscribed) return;
      try {
        const deviceKey = `push_optin_done:${tenant.id}`;
        const dismissedKey = `push_optin_dismissed:${tenant.id}`;
        const localDone = window.localStorage.getItem(deviceKey) === '1';
        const localDismissed = window.localStorage.getItem(dismissedKey);
        const dismissedRecently = localDismissed && (Date.now() - Number(localDismissed)) < 24 * 60 * 60 * 1000;
        if (!localDone && !dismissedRecently) setPushDialogOpen(true);
      } catch {
        setPushDialogOpen(true);
      }
    })();
  }, [tenant]);
  // Para qual telefone ou @ o pedido de notificações já foi aberto nesta visita.
  const [pushAskedFor, setPushAskedFor] = useState<string | null>(null);
  const [historyPhone, setHistoryPhone] = useState('');
  // Pedidos em aberto encontrados, seleção, pedidos expandidos, etapa de pagamento e erro de CPF.
  const [orders, setOrders] = useState<Order[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [searched, setSearched] = useState(false);
  const [selectedOrderIds, setSelectedOrderIds] = useState<number[]>([]);
  const [expandedOrders, setExpandedOrders] = useState<number[]>([]);
  const [showCheckout, setShowCheckout] = useState(false);
  const [cpfError, setCpfError] = useState(false);
  
  // Histórico de pedidos pagos
  const [paidOrders, setPaidOrders] = useState<Order[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [selectedHistoryOrder, setSelectedHistoryOrder] = useState<Order | null>(null);
  const [historySearched, setHistorySearched] = useState(false);
  
  // Dados da cliente preenchidos no formulário (nome, e-mail, CPF e endereço).
  const [customerData, setCustomerData] = useState({
    name: '',
    email: '',
    cpf: '',
    cep: '',
    street: '',
    number: '',
    complement: '',
    neighborhood: '',
    city: '',
    state: ''
  });

  // Frete
  const [shippingOptions, setShippingOptions] = useState<any[]>([]);
  const [selectedShipping, setSelectedShipping] = useState('');
  const [selectedShippingData, setSelectedShippingData] = useState<any>(null);
  const [loadingShipping, setLoadingShipping] = useState(false);
  const [handlingDays, setHandlingDays] = useState<number>(3);

  // Pagamento
  const [loadingPayment, setLoadingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'pix' | 'card' | 'pay_on_pickup'>('pix');
  // "Pagar na retirada": ligado pelo dono da loja (Configurações > Fretes); só aparece com frete Retirada
  const [payOnPickupEnabled, setPayOnPickupEnabled] = useState(false);
  // Retirada = opção "retirada", empresa "Retirada" (prazo 0) ou opção cadastrada com nome de retirada (ex.: "Retirar na Loja", mesmo com prazo de 1 dia)
  const selectedShippingOption = shippingOptions.find((o) => o.id === selectedShipping);
  const looksLikePickup = (name: unknown) =>
    /retir/.test(String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  const isPickupShipping =
    selectedShipping === 'retirada' ||
    selectedShippingOption?.company === 'Retirada' ||
    looksLikePickup(selectedShippingOption?.name);
  const showPayOnPickup = payOnPickupEnabled && !!isPickupShipping;
  // Desconto do Pix (percentual da integração de pagamento ativa), qual gateway está ativo e quais formas a loja aceita.
  const [pixDiscountPercent, setPixDiscountPercent] = useState<number | null>(null);
  const [pixDiscountLoading, setPixDiscountLoading] = useState(true);
  const [pixDiscountValue, setPixDiscountValue] = useState(0);
  const [activePaymentProvider, setActivePaymentProvider] = useState<'infinitepay' | 'mp' | 'pagarme' | null>(null);
  const [acceptPix, setAcceptPix] = useState(true);
  const [acceptCard, setAcceptCard] = useState(true);

  // Cupom
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<any>(null);
  const [loadingCoupon, setLoadingCoupon] = useState(false);
  const [couponDiscount, setCouponDiscount] = useState(0);
  const [couponPreApplied, setCouponPreApplied] = useState(false);
  // Brindes
  const [activeGifts, setActiveGifts] = useState<any[]>([]);
  const [eligibleGift, setEligibleGift] = useState<any>(null);
  const [progressGift, setProgressGift] = useState<any>(null);

  // Promoções BOGO (Compre X Ganhe Y)
  const [activePromotions, setActivePromotions] = useState<any[]>([]);

  // Hook para verificar pedidos pagos recentes (juntar pedidos)
  const { hasPaidOrderWithinPeriod, mergeableOrders, orderMergeDays } = useOrderMerge(
    tenant?.id || null,
    byHandle
      ? (contactPhone.replace(/\D/g, '').length >= 10 ? normalizeForStorage(contactPhone) : null)
      : (phone ? normalizeForStorage(phone) : null)
  );

  // Pagar na retirada só vale com frete Retirada: ao trocar o frete, volta para uma forma online
  useEffect(() => {
    if (paymentMethod === 'pay_on_pickup' && !showPayOnPickup) {
      setPaymentMethod(acceptPix ? 'pix' : 'card');
    }
  }, [paymentMethod, showPayOnPickup, acceptPix]);

  // Carregar tenant pelo slug
  // Lê a loja pela view pública tenants_public (só loja ativa), incluindo se ela aceita "pagar na retirada".
  useEffect(() => {
    const loadTenant = async () => {
      if (!slug) {
        setTenantError('Loja não especificada');
        setLoadingTenant(false);
        return;
      }

      try {
        // Buscar diretamente da tabela para obter todos os campos incluindo logo_url
        const { data: tenantData, error } = await (supabase as any)
          .from('tenants_public')
          .select('id, name, slug, logo_url, primary_color, is_active, pay_on_pickup_enabled')
          .eq('slug', slug)
          .eq('is_active', true)
          .maybeSingle();

        if (error) throw error;

        if (!tenantData) {
          setTenantError('Loja não encontrada');
        } else {
          setPayOnPickupEnabled(!!tenantData.pay_on_pickup_enabled);
          setTenant({
            id: tenantData.id,
            name: tenantData.name,
            slug: tenantData.slug,
            logo_url: tenantData.logo_url,
            primary_color: tenantData.primary_color,
            phone: null,
          });
        }
      } catch (error) {
        console.error('Erro ao carregar loja:', error);
        setTenantError('Erro ao carregar dados da loja');
      } finally {
        setLoadingTenant(false);
      }
    };

    loadTenant();
  }, [slug]);

  // Carregar brindes ativos filtrados pelo tenant
  // Tabela gifts: presentes ativos da loja (os do canal "live" ficam de fora), do menor valor mínimo para o maior.
  useEffect(() => {
    const loadActiveGifts = async () => {
      if (!tenant?.id) return;
      
      try {
        const { data, error } = await supabase
          .from("gifts")
          .select("*")
          .eq("tenant_id", tenant.id)
          .eq("is_active", true)
          .neq('channel', 'live')
          .order("minimum_purchase_amount", { ascending: true });

        if (error) throw error;
        setActiveGifts(data || []);
      } catch (error) {
        console.error("Erro ao carregar brindes:", error);
      }
    };
    loadActiveGifts();
  }, [tenant?.id]);

  // Carregar promoções BOGO ativas (Compre X Ganhe Y) por categoria
  // Tabela product_promotions: mantém só as promoções ativas que estão dentro do período de início e fim.
  useEffect(() => {
    const loadActivePromotions = async () => {
      if (!tenant?.id) { setActivePromotions([]); return; }
      try {
        const nowIso = new Date().toISOString();
        const { data, error } = await (supabase as any)
          .from('product_promotions')
          .select('id, name, category_id, promotion_type, buy_qty, get_qty, discount_percent, tiers, starts_at, ends_at, is_active')
          .eq('tenant_id', tenant.id)
          .eq('is_active', true);
        if (error) throw error;
        const filtered = (data || []).filter((p: any) =>
          (!p.starts_at || p.starts_at <= nowIso) && (!p.ends_at || p.ends_at >= nowIso)
        );
        setActivePromotions(filtered);
      } catch (e) {
        console.error('Erro ao carregar promoções:', e);
        setActivePromotions([]);
      }
    };
    loadActivePromotions();
  }, [tenant?.id]);

  // Carregar handling days
  // Dias para postagem vêm de app_settings (configuração geral do sistema); se não houver, fica 3.
  useEffect(() => {
    const loadHandlingDays = async () => {
      try {
        const { data } = await supabase
          .from('app_settings')
          .select('handling_days')
          .single();

        if (data?.handling_days) {
          setHandlingDays(data.handling_days);
        }
      } catch (error) {
        console.error('Error loading handling days:', error);
      }
    };
    loadHandlingDays();
  }, []);

  // Carregar configuração de desconto PIX da integração de pagamento ativa
  // - Lê primeiro do sessionStorage (cache 10min) para resposta instantânea
  // - Em paralelo, revalida no backend (4 integrações de uma vez via Promise.all)
  // - Bloqueia o botão "Continuar" enquanto não houver valor confiável
  // ATENÇÃO: o comentário acima fala em 4 integrações, mas o código consulta 3 (Pagar.me, Mercado Pago e InfinitePay).
  useEffect(() => {
    if (!tenant?.id) return;

    const cacheKey = `pix_discount_${tenant.id}`;
    const CACHE_TTL_MS = 10 * 60 * 1000;

    // 1) Tentar cache (resposta instantânea)
    try {
      const raw = sessionStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { value: number; ts: number };
        if (parsed && typeof parsed.value === 'number' && Date.now() - parsed.ts < CACHE_TTL_MS) {
          console.log('[PublicCheckout] Desconto PIX (cache):', parsed.value + '%');
          setPixDiscountPercent(parsed.value);
          setPixDiscountLoading(false);
        }
      }
    } catch { /* ignore */ }

    // 2) Revalidar do backend em paralelo (mesmo se já temos cache)
    const loadPixDiscount = async () => {
      try {
        const [pagarmeRes, mpRes, infRes] = await Promise.all([
          supabase.from('integration_pagarme').select('pix_discount_percent, is_active, enable_pix, enable_credit_card').eq('tenant_id', tenant.id).maybeSingle(),
          supabase.from('integration_mp').select('pix_discount_percent, is_active, enable_pix, enable_credit_card').eq('tenant_id', tenant.id).maybeSingle(),
          supabase.from('integration_infinitepay').select('pix_discount_percent, is_active, enable_pix, enable_credit_card').eq('tenant_id', tenant.id).maybeSingle(),
        ]);

        let discount = 0;
        let provider: 'infinitepay' | 'mp' | 'pagarme' | null = null;
        let pixEnabled = true;
        let cardEnabled = true;
        const pick = (row: any) => {
          if (row?.pix_discount_percent) discount = Number(row.pix_discount_percent);
          pixEnabled = row?.enable_pix !== false;
          cardEnabled = row?.enable_credit_card !== false;
        };
        // Mesma ordem da cobrança (create-payment): InfinitePay > Pagar.me > Mercado Pago
        if (infRes.data?.is_active) { provider = 'infinitepay'; pick(infRes.data); }
        else if (pagarmeRes.data?.is_active) { provider = 'pagarme'; pick(pagarmeRes.data); }
        else if (mpRes.data?.is_active) { provider = 'mp'; pick(mpRes.data); }

        setActivePaymentProvider(provider);
        setAcceptPix(pixEnabled);
        setAcceptCard(cardEnabled);
        // Auto-seleciona método disponível
        if (provider === 'infinitepay') {
          setPaymentMethod('pix');
        } else if (!pixEnabled && cardEnabled) {
          setPaymentMethod('card');
        } else if (pixEnabled && !cardEnabled) {
          setPaymentMethod('pix');
        }

        console.log('[PublicCheckout] Desconto PIX (backend):', discount + '%');
        setPixDiscountPercent(discount);

        try {
          sessionStorage.setItem(cacheKey, JSON.stringify({ value: discount, ts: Date.now() }));
        } catch { /* ignore */ }
      } catch (error) {
        console.error('Erro ao carregar desconto PIX:', error);
        // Falhou: deixar 0 para não travar o checkout (backend recalcula de qualquer jeito)
        setPixDiscountPercent((prev) => (prev == null ? 0 : prev));
      } finally {
        setPixDiscountLoading(false);
      }
    };
    loadPixDiscount();
  }, [tenant?.id]);

  // Calcular brinde elegível quando pedidos selecionados mudam
  // Pedidos que a cliente marcou para pagar.
  const selectedOrders = orders.filter(o => selectedOrderIds.includes(o.id));
  
  // Escolhe o maior presente cujo valor mínimo foi atingido; se nenhum, mostra a barra de progresso para o próximo.
  useEffect(() => {
    if (activeGifts.length === 0 || selectedOrders.length === 0) return;

    const productsTotal = selectedOrders.reduce((total, order) => {
      return total + order.items.reduce((sum: number, item: any) => {
        return sum + (parseFloat(String(item.unit_price)) * item.qty);
      }, 0);
    }, 0);

    const eligible = activeGifts
      .filter(gift => productsTotal >= gift.minimum_purchase_amount)
      .sort((a, b) => b.minimum_purchase_amount - a.minimum_purchase_amount)[0];

    if (eligible) {
      setEligibleGift(eligible);
      setProgressGift(null);
    } else {
      const nextGift = activeGifts
        .filter(gift => productsTotal < gift.minimum_purchase_amount)
        .sort((a, b) => a.minimum_purchase_amount - b.minimum_purchase_amount)[0];

      if (nextGift) {
        const percentageAchieved = (productsTotal / nextGift.minimum_purchase_amount) * 100;
        setProgressGift({
          ...nextGift,
          percentageAchieved: Math.min(percentageAchieved, 100),
          percentageMissing: Math.max(100 - percentageAchieved, 0)
        });
      } else {
        setProgressGift(null);
      }
      setEligibleGift(null);
    }
  }, [selectedOrderIds, orders, activeGifts]);

  // Auto-calcular frete quando o checkout abre / CEP muda / pedidos selecionados mudam
  useEffect(() => {
    if (!showCheckout) return;
    if (!tenant) return;
    if (!customerData.cep || customerData.cep.replace(/[^0-9]/g, '').length !== 8) return;
    if (selectedOrderIds.length === 0) return;
    // Só dispara se ainda não houver opções "reais" (transportadora) de frete
    const hasCarrierOptions = shippingOptions.some(
      opt => opt.id !== 'merge_order' && !String(opt.id).startsWith('custom_') && opt.id !== 'retirada'
    );
    if (hasCarrierOptions || loadingShipping) return;
    const ordersToCalc = orders.filter(o => selectedOrderIds.includes(o.id));
    const t = setTimeout(() => calculateShipping(customerData.cep, ordersToCalc), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showCheckout, customerData.cep, selectedOrderIds, tenant?.id]);

  // Pré-carregar opções de frete CUSTOMIZADAS assim que o checkout abre
  // (independente de CEP — garante que "Retirada" e fretes manuais apareçam sempre)
  useEffect(() => {
    if (!showCheckout || !tenant) return;
    let cancelled = false;
    (async () => {
      const customs = await fetchCustomShippingOptions(
        tenant.id,
        customerData.state || undefined,
        customerData.city || undefined,
        combinedSubtotal,
        'bazar',
        customerData.cep || undefined
      );
      if (cancelled || customs.length === 0) return;
      setShippingOptions(prev => {
        // Manter merge + transportadora; substituir os custom_* por novos
        const nonCustom = prev.filter(
          opt => opt.id === 'merge_order' || (!String(opt.id).startsWith('custom_') && opt.id !== 'retirada')
        );
        const mergeOpt = nonCustom.find(o => o.id === 'merge_order');
        const others = nonCustom.filter(o => o.id !== 'merge_order');
        // fretes cadastrados pela loja (retirada, frete fixo...) ficam por ÚLTIMO, depois das transportadoras
        return mergeOpt ? [mergeOpt, ...others, ...customs] : [...others, ...customs];
      });
    })();
    return () => { cancelled = true; };
  }, [showCheckout, tenant?.id, customerData.state, customerData.city, customerData.cep]);

  // Adicionar opção de merge quando há pedido pago recente
  useEffect(() => {
    if (hasPaidOrderWithinPeriod && mergeableOrders.length > 0) {
      setShippingOptions(prev => {
        // Verificar se já tem a opção de merge
        if (prev.some(opt => opt.id === 'merge_order')) return prev;
        // Adicionar a opção de merge no início
        console.log(`🎁 Adicionando opção de frete grátis - cliente tem ${mergeableOrders.length} pedido(s) pago(s) nos últimos ${orderMergeDays} dias`);
        return [MERGE_ORDER_SHIPPING_OPTION, ...prev];
      });
    } else {
      setShippingOptions(prev => prev.filter(opt => opt.id !== 'merge_order'));
    }
  }, [hasPaidOrderWithinPeriod, mergeableOrders, orderMergeDays]);

  // ===== Seção: Frete =====
  /**
   * Texto do prazo de entrega: soma os dias para postagem ao prazo da transportadora.
   * Não mexe no texto de Frete Barato com data prevista, de Retirada e dos fretes cadastrados pela loja.
   */
  const formatDeliveryTime = (originalTime: string, companyName: string, optionId?: string) => {
    if (companyName === 'Frete Barato' && originalTime.startsWith('Entrega prevista')) return originalTime;
    if (companyName === 'Retirada') return originalTime;
    // Custom shipping options with custom descriptions should not be reformatted
    if (optionId?.startsWith('custom_')) return originalTime;
    const timeMatch = originalTime.match(/(\d+(?:-\d+)?)/);
    if (timeMatch) {
      return `${handlingDays} dias para postagem + ${timeMatch[1]} dias úteis`;
    }
    return `${handlingDays} dias para postagem + ${originalTime}`;
  };

  /**
   * Filtra as opções que a transportadora devolveu conforme a integração ativa:
   * Frete Barato e Melhor Envio mostram todas; Correios, Manda Bem e SuperFrete só os serviços delas;
   * serviços da Mandaê só aparecem quando a integração ativa é a Mandaê.
   */
  const filterShippingOptions = (options: any[], activeProvider: ShippingProvider) => {
    const normalizeText = (value: unknown) =>
      String(value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    return options.filter(option => {
      // Frete Barato returns the carriers enabled for the merchant account.
      if (activeProvider === 'fretebarato') return true;
      const companyName = normalizeText(option.company);
      const serviceName = normalizeText(option.name);
      
      // Allow pickup option
      if (option.id === 'retirada') return true;

      // Para Melhor Envio, exibir TODAS as opções retornadas (Correios, Jadlog,
      // Loggi, Azul Cargo, LATAM, Buslog, Total Express etc). O tenant que
      // escolheu Melhor Envio quer todas as transportadoras disponíveis.
      if (activeProvider === 'melhor_envio') return true;

      // For meuscorreios/correios, allow all Correios services
      if (activeProvider === 'meuscorreios' || activeProvider === 'correios') {
        return (
          companyName.includes('correios') ||
          serviceName.includes('pac') ||
          serviceName.includes('sedex') ||
          serviceName.includes('mini')
        );
      }

      // SuperFrete pode retornar Correios, Mini Envios e Jadlog
      // Manda Bem entrega via Correios (PAC, SEDEX, Mini Envios)
      if (activeProvider === 'mandabem') {
        return (
          companyName.includes('correios') ||
          serviceName.includes('pac') ||
          serviceName.includes('sedex') ||
          serviceName.includes('mini')
        );
      }

      if (activeProvider === 'superfrete') {
        return (
          companyName.includes('superfrete') ||
          companyName.includes('correios') ||
          companyName.includes('jadlog') ||
          serviceName.includes('pac') ||
          serviceName.includes('sedex') ||
          serviceName.includes('mini') ||
          serviceName.includes('jadlog') ||
          serviceName.includes('package')
        );
      }
      
      // IMPORTANTE: só permitir serviços "Mandae" quando a integração ativa do tenant for Mandae.
      const isMandaeService =
        companyName.includes('mandae') ||
        serviceName.includes('economico') ||
        serviceName.includes('rapido');
      if (isMandaeService) return activeProvider === 'mandae';
      
      // Filter for J&T and Correios services
      return (
        companyName.includes('j&t') ||
        companyName.includes('correios') ||
        serviceName.includes('pac') ||
        serviceName.includes('sedex') ||
        serviceName.includes('j&t')
      );
    });
  };

  /**
   * Calcula o frete para o CEP: busca o endereço no ViaCEP (e preenche rua, bairro, cidade e estado),
   * carrega os fretes cadastrados pela loja e consulta em paralelo as integrações de frete ativas (até 2)
   * com um pacote único. No fim junta: opção de juntar pedidos, transportadoras e fretes da loja.
   */
  const calculateShipping = async (cep: string, ordersToCalc: Order[]) => {
    if (!cep || ordersToCalc.length === 0 || !tenant) return;
    if (cep.replace(/[^0-9]/g, '').length !== 8) return;

    setLoadingShipping(true);

    try {
      // 1. Buscar endereço pelo CEP PRIMEIRO para saber estado/cidade
      let customerState = '';
      let customerCity = '';
      const cepResponse = await fetch(`https://viacep.com.br/ws/${cep.replace(/[^0-9]/g, '')}/json/`);
      const cepData = await cepResponse.json();
      
      if (!cepData.erro && cepData.localidade) {
        customerState = cepData.uf || '';
        customerCity = cepData.localidade || '';
        setCustomerData(prev => ({
          ...prev,
          street: cepData.logradouro || prev.street,
          neighborhood: cepData.bairro || prev.neighborhood,
          city: customerCity || prev.city,
          state: customerState || prev.state
        }));
      }

      // 2. Buscar opções de frete customizadas FILTRADAS por cobertura geográfica e valor mínimo
      const customOptions = await fetchCustomShippingOptions(tenant.id, customerState, customerCity, combinedSubtotal, 'bazar', cep);
    
      // Usar opções customizadas do banco ou fallback padrão
      const fallbackShipping = customOptions;

      // Preservar opção de merge se existir
      const mergeOption = hasPaidOrderWithinPeriod ? MERGE_ORDER_SHIPPING_OPTION : null;
      setShippingOptions(mergeOption ? [mergeOption, ...fallbackShipping] : fallbackShipping);

      // Integrações de frete ativas (até 2): consulta todas em paralelo e junta as opções
      const activeIntegrations = await getActiveShippingIntegrations(tenant.id);
      console.log('[PublicCheckout] Integrações de frete ativas:', activeIntegrations.map(i => i.provider));

      if (activeIntegrations.length === 0) {
        console.log('[PublicCheckout] Nenhuma integração de frete ativa, usando apenas opções customizadas');
        return;
      }

      // Buscar dimensões/peso padrão do app_settings
      const { data: appSettings } = await supabase
        .from('app_settings')
        .select('default_weight_kg, default_width_cm, default_height_cm, default_length_cm')
        .limit(1)
        .single();

      // Pacote padrão da própria empresa (Integrações > Frete Barato > Pacote padrão); sem ele vale o padrão global
      const { data: tenantPkg } = await supabase
        .from('tenant_shipping_defaults' as any)
        .select('weight_kg, width_cm, height_cm, length_cm')
        .eq('tenant_id', tenant.id)
        .maybeSingle();
      const tp: any = tenantPkg;
      const defWeight = Number(tp?.weight_kg) || appSettings?.default_weight_kg || 0.01;
      const defWidth = Number(tp?.width_cm) || appSettings?.default_width_cm || 13;
      const defHeight = Number(tp?.height_cm) || appSettings?.default_height_cm || 6;
      const defLength = Number(tp?.length_cm) || appSettings?.default_length_cm || 16;

      // Consolidar todos os itens em um único pacote para cálculo de frete
      const allItems = ordersToCalc.flatMap(order => order.items);
      const totalQty = allItems.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
      const totalInsurance = allItems.reduce((sum, item) => sum + (Number(item.unit_price) || 1) * (Number(item.qty) || 1), 0);
      const totalWeight = totalQty * defWeight;

      // Enviar como pacote único com peso e valor total
      const products = [{
        id: 'consolidated',
        width: defWidth,
        height: defHeight,
        length: defLength,
        weight: totalWeight > 0.01 ? totalWeight : 0.01,
        insurance_value: totalInsurance,
        quantity: 1
      }];

      // Com 2 integrações, os ids levam o nome do provedor; os dias extras de entrega da loja são carregados em paralelo.
      const multiProvider = activeIntegrations.length > 1;
      const extraDaysP = loadExtraDeliveryDays(tenant.id);

      // Consulta uma integração. Se falhar, só ela some: a outra continua aparecendo.
      const quoteIntegration = async (integ: ActiveShippingIntegration): Promise<{ options: any[]; reason?: string }> => {
        try {
          // Se for Melhor Envio, testar token primeiro
          if (integ.testFunctionName) {
            const tokenTestResponse = await supabase.functions.invoke(integ.testFunctionName, {
              body: { tenant_id: tenant.id }
            });
            if (tokenTestResponse.error || !tokenTestResponse.data?.valid) {
              console.log(`[PublicCheckout] Token inválido (${integ.provider})`);
              return { options: [] };
            }
          }

          console.log(`[PublicCheckout] Chamando ${integ.functionName}...`);
          const shippingResponse = await supabase.functions.invoke(integ.functionName, {
            body: {
              to_postal_code: cep.replace(/[^0-9]/g, ''),
              tenant_id: tenant.id,
              products: integ.provider === 'fretebarato' ? buildFreteBaratoCheckoutPackage(allItems, appSettings) : products
            }
          });

          if (shippingResponse.error) {
            console.error(`[PublicCheckout] Erro na função de frete (${integ.provider}):`, shippingResponse.error);
            return { options: [], reason: 'Não foi possível consultar a transportadora para este CEP.' };
          }

          const data = shippingResponse.data;
          if (data && data.success === false) {
            console.warn(`[PublicCheckout] Frete não disponível (${integ.provider}):`, data.error, data.details);
            return { options: [], reason: data.error || 'A transportadora não retornou opções para este CEP.' };
          }

          if (!(data?.success && Array.isArray(data.shipping_options))) {
            return { options: [], reason: 'Apenas opções de frete configuradas manualmente estão disponíveis para este CEP.' };
          }

          // SEMPRE exibe o nome da integração do tenant, não da transportadora
          const displayCompany = shippingProviderLabel(integ.provider);
          const extraDays = await extraDaysP; // dias adicionais da empresa, somados ao prazo da transportadora
          const validOptions = data.shipping_options
            .filter((option: any) => option && !option.error && (integ.provider === 'fretebarato' ? Number.isFinite(option.price) && option.price >= 0 : option.price))
            .map((option: any) => {
              const rawId = String(option.service_id || option.id || Math.random());
              return {
                // Com 2 integrações, o id da tela leva o provider para não colidir (ex.: serviço "1" nas duas)
                id: multiProvider ? `${integ.provider}:${rawId}` : rawId,
                raw_id: rawId,
                provider: integ.provider,
                name: String(option.service_name || option.name || 'Transportadora'),
                company: displayCompany,
                price: parseFloat(option.price || 0).toFixed(2),
                delivery_time: addDeliveryDays(String(option.delivery_time || '5-10 dias'), extraDays),
                custom_price: parseFloat(option.custom_price || option.price || 0).toFixed(2)
              };
            });

          return { options: filterShippingOptions(validOptions, integ.provider) };
        } catch (err) {
          console.error(`[PublicCheckout] Falha ao consultar ${integ.provider}:`, err);
          return { options: [], reason: 'Não foi possível consultar a transportadora para este CEP.' };
        }
      };

      // Consulta todas as integrações juntas; com mais de uma, ordena do frete mais barato para o mais caro.
      const results = await Promise.all(activeIntegrations.map(quoteIntegration));
      let carrierOptions = results.flatMap(r => r.options);
      if (multiProvider) {
        carrierOptions = [...carrierOptions].sort(
          (a, b) => parseFloat(a.custom_price || a.price) - parseFloat(b.custom_price || b.price)
        );
      }

      if (carrierOptions.length > 0) {
        // Preservar opção de merge + opções customizadas + opções da(s) transportadora(s)
        const allOptions = mergeOption
          ? [mergeOption, ...carrierOptions, ...fallbackShipping]
          : [...carrierOptions, ...fallbackShipping];
        setShippingOptions(allOptions);
        toast({
          title: 'Frete calculado',
          description: `${allOptions.length} opções de frete encontradas`,
        });
      } else {
        const firstReason = results.find(r => r.reason)?.reason;
        toast({
          title: 'Frete não disponível',
          description: firstReason || 'A transportadora não retornou opções para este CEP.',
          variant: firstReason ? 'destructive' : undefined,
        });
      }
    } catch (error) {
      console.error('Erro no cálculo de frete:', error);
    } finally {
      setLoadingShipping(false);
    }
  };

  /** Guarda o frete escolhido e um resumo dele (nome, empresa, preço e prazo). */
  const handleShippingChange = (shippingId: string) => {
    setSelectedShipping(shippingId);
    // Buscar a opção selecionada das opções disponíveis
    const selectedOption = shippingOptions.find(opt => opt.id === shippingId);
    if (selectedOption) {
      setSelectedShippingData({
        id: selectedOption.id,
        name: selectedOption.name,
        company: selectedOption.company,
        price: selectedOption.custom_price || selectedOption.price,
        delivery_time: selectedOption.delivery_time
      });
    }
  };

  // ===== Seção: Cupom e presente =====
  /**
   * Aplica o código digitado. Primeiro procura cupom de desconto da loja (fora do canal live): confere datas,
   * limite de uso, valor e peças mínimas e calcula o desconto só sobre os produtos dos pedidos criados no período.
   * Se não for cupom, procura presente pelo nome e confere o valor mínimo (presente não dá desconto em dinheiro).
   */
  const applyCouponToOrders = async (ordersToApply: Order[]) => {
    if (!couponCode.trim()) {
      toast({ title: 'Erro', description: 'Digite um código de cupom ou brinde', variant: 'destructive' });
      return;
    }

    setLoadingCoupon(true);
    try {
      const codeToSearch = couponCode.toUpperCase().trim();

      // Primeiro, tentar buscar como cupom de desconto (filtrado por tenant)
      const { data: coupon, error } = await supabase
        .from('coupons')
        .select('*')
        .eq('tenant_id', tenant.id)
        .eq('code', codeToSearch)
        .eq('is_active', true)
        .neq('channel', 'live')
        .maybeSingle();

      if (error) throw error;

      if (coupon) {
        const nowMs = Date.now();
        if ((coupon as any).starts_at && new Date((coupon as any).starts_at).getTime() > nowMs) {
          toast({ title: 'Cupom Indisponível', description: 'Este cupom ainda não está válido', variant: 'destructive' });
          return;
        }
        if (coupon.expires_at && new Date(coupon.expires_at).getTime() < nowMs) {
          toast({ title: 'Cupom Expirado', description: 'Este cupom já expirou', variant: 'destructive' });
          return;
        }

        if (coupon.usage_limit && coupon.used_count >= coupon.usage_limit) {
          toast({ title: 'Cupom Esgotado', description: 'Este cupom atingiu o limite de uso', variant: 'destructive' });
          return;
        }

        // O cupom só vale para pedidos criados DENTRO do período de validade
        const startsMs = (coupon as any).starts_at ? new Date((coupon as any).starts_at).getTime() : null;
        const expiresMs = coupon.expires_at ? new Date(coupon.expires_at).getTime() : null;
        const isOrderEligible = (order: Order) => {
          if (!order.created_at) return true;
          const t = new Date(order.created_at).getTime();
          if (Number.isNaN(t)) return true;
          if (startsMs !== null && t < startsMs) return false;
          if (expiresMs !== null && t > expiresMs) return false;
          return true;
        };
        const eligibleOrders = ordersToApply.filter(isOrderEligible);
        const excludedCount = ordersToApply.length - eligibleOrders.length;

        if (eligibleOrders.length === 0) {
          toast({
            title: 'Cupom não aplicável',
            description: 'Nenhum dos pedidos selecionados foi criado dentro do período de validade deste cupom.',
            variant: 'destructive'
          });
          return;
        }

        const productsTotal = eligibleOrders.reduce((total, order) => {
          return total + order.items.reduce((sum, item) => sum + (Number(item.unit_price) * item.qty), 0);
        }, 0);
        const itemsCount = eligibleOrders.reduce(
          (total, order) => total + order.items.reduce((sum, item) => sum + Number(item.qty || 0), 0),
          0
        );


        // Condição mínima (não vale para progressivo) — aplica só sobre produtos
        const minAmount = (coupon as any).min_purchase_amount;
        const minQty = (coupon as any).min_items_quantity;
        if (coupon.discount_type !== 'progressive') {
          if (minAmount != null && Number(minAmount) > 0 && productsTotal < Number(minAmount)) {
            const falta = Number(minAmount) - productsTotal;
            toast({
              title: 'Valor Mínimo não Atingido',
              description: `Este cupom exige R$ ${Number(minAmount).toFixed(2)} em produtos. Faltam R$ ${falta.toFixed(2)}.`,
              variant: 'destructive'
            });
            return;
          }
          if (minQty != null && Number(minQty) > 0 && itemsCount < Number(minQty)) {
            const falta = Number(minQty) - itemsCount;
            toast({
              title: 'Quantidade Mínima não Atingida',
              description: `Este cupom exige ${minQty} peças. Faltam ${falta}.`,
              variant: 'destructive'
            });
            return;
          }
        }

        // Desconto conforme o tipo do cupom: progressivo (faixa de valor), porcentagem ou valor fixo (no máximo o total dos produtos).
        let discount = 0;

        if (coupon.discount_type === 'progressive') {
          const tiers = coupon.progressive_tiers as Array<{min_value: number, max_value: number | null, discount: number}>;
          const applicableTier = tiers?.find(tier => {
            if (tier.max_value === null) return productsTotal >= tier.min_value;
            return productsTotal >= tier.min_value && productsTotal <= tier.max_value;
          });
          if (applicableTier) discount = (productsTotal * applicableTier.discount) / 100;
        } else if (coupon.discount_type === 'percentage') {
          discount = (productsTotal * coupon.discount_value) / 100;
        } else if (coupon.discount_type === 'fixed') {
          discount = Math.min(coupon.discount_value, productsTotal);
        }

        setAppliedCoupon({ ...coupon, appliedType: 'coupon' });
        setCouponDiscount(discount);
        toast({
          title: 'Cupom Aplicado!',
          description: excludedCount > 0
            ? `Desconto de ${formatCurrency(discount)} aplicado. ${excludedCount} pedido(s) ficaram de fora por terem sido criados fora do período do cupom.`
            : `Desconto de ${formatCurrency(discount)} aplicado`
        });
        return;
      }

      // Se não encontrou cupom, tentar buscar como brinde pelo nome (filtrado por tenant)
      const { data: gifts, error: giftError } = await supabase
        .from('gifts')
        .select('*')
        .eq('tenant_id', tenant.id)
        .eq('is_active', true)
        .neq('channel', 'live');

      if (giftError) throw giftError;

      // Buscar brinde pelo nome (comparação case insensitive)
      const gift = gifts?.find(g => 
        g.name.toUpperCase().replace(/\s+/g, '') === codeToSearch.replace(/\s+/g, '') ||
        g.name.toUpperCase() === codeToSearch
      );

      if (gift) {
        const productsTotal = ordersToApply.reduce((total, order) => {
          return total + order.items.reduce((sum, item) => sum + (Number(item.unit_price) * item.qty), 0);
        }, 0);

        // Verificar se o cliente atingiu o valor mínimo
        if (productsTotal < gift.minimum_purchase_amount) {
          toast({
            title: 'Valor Mínimo não Atingido',
            description: `Para ganhar "${gift.name}", você precisa de ${formatCurrency(gift.minimum_purchase_amount)} em compras. Faltam ${formatCurrency(gift.minimum_purchase_amount - productsTotal)}`,
            variant: 'destructive'
          });
          return;
        }

        // Aplicar brinde (não dá desconto monetário)
        setAppliedCoupon({ 
          code: gift.name.toUpperCase(), 
          name: gift.name,
          description: gift.description,
          appliedType: 'gift',
          id: gift.id
        });
        setCouponDiscount(0);

        toast({
          title: 'Brinde Aplicado! 🎁',
          description: `Você ganhou: ${gift.name}`,
        });
        return;
      }

      // Não encontrou nem cupom nem brinde
      toast({ title: 'Código Inválido', description: 'Cupom ou brinde não encontrado', variant: 'destructive' });

    } catch (error: any) {
      console.error('Erro ao aplicar código:', error);
      toast({ title: 'Erro', description: error?.message || 'Erro ao aplicar código', variant: 'destructive' });
    } finally {
      setLoadingCoupon(false);
    }
  };

  /** Tira o cupom ou presente aplicado e zera o desconto. */
  const removeCoupon = () => {
    setAppliedCoupon(null);
    setCouponDiscount(0);
    setCouponCode('');
    toast({ title: 'Cupom Removido', description: 'O cupom foi removido do pedido' });
  };

  /** Confere se o CPF é válido: 11 dígitos, não todos iguais e os dois dígitos verificadores certos. */
  const isValidCPF = (cpf: string): boolean => {
    const digits = cpf.replace(/\D/g, '');
    if (digits.length !== 11) return false;
    // Rejeitar CPFs com todos os dígitos iguais
    if (digits.split('').every(d => d === digits[0])) return false;
    // Validar primeiro dígito verificador
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += parseInt(digits[i]) * (10 - i);
    let d1 = 11 - (sum % 11);
    if (d1 >= 10) d1 = 0;
    if (d1 !== parseInt(digits[9])) return false;
    // Validar segundo dígito verificador
    sum = 0;
    for (let i = 0; i < 10; i++) sum += parseInt(digits[i]) * (11 - i);
    let d2 = 11 - (sum % 11);
    if (d2 >= 10) d2 = 0;
    if (d2 !== parseInt(digits[10])) return false;
    return true;
  };

  // ===== Seção: Pagamento =====
  /**
   * Fecha o pagamento dos pedidos marcados: valida CPF, frete, campos obrigatórios e e-mail (InfinitePay),
   * calcula o total com a mesma conta da cobrança, chama a edge function create-payment e redireciona para o link.
   * "Pagar na retirada" e pedido gratuito não redirecionam: confirmam na própria tela.
   */
  const processMultipleOrdersPayment = async (ordersToProcess: Order[]) => {
    if (!tenant) {
      toast({ title: 'Erro', description: 'Loja não identificada', variant: 'destructive' });
      return;
    }

    // Validação específica para CPF primeiro
    const cpfDigits = customerData.cpf?.replace(/\D/g, '') || '';
    if (!cpfDigits || cpfDigits.length !== 11) {
      setCpfError(true);
      toast({ title: 'CPF obrigatório', description: 'Informe um CPF válido (11 dígitos) para finalizar o pedido', variant: 'destructive' });
      return;
    }
    if (!isValidCPF(cpfDigits)) {
      setCpfError(true);
      toast({ title: 'CPF inválido', description: 'O CPF informado não é válido. Verifique os números digitados.', variant: 'destructive' });
      return;
    }
    setCpfError(false);

    // Validação: frete deve ser selecionado (não pode ficar sem seleção)
    if (!selectedShipping || selectedShipping === '') {
      toast({ title: 'Selecione o frete', description: 'Escolha uma opção de frete antes de prosseguir com o pagamento.', variant: 'destructive' });
      return;
    }

    // Validação dos outros campos obrigatórios
    const missingFields: string[] = [];
    if (!customerData.name) missingFields.push('Nome');
    else if (/^[\d\s\-.\/()+]+$/.test(customerData.name.trim())) {
      toast({ title: 'Nome inválido', description: 'Digite seu nome completo no campo Nome (não use números ou CEP).', variant: 'destructive' });
      return;
    }
    if (!customerData.cep) missingFields.push('CEP');
    if (!customerData.street) missingFields.push('Rua');
    if (!customerData.number) missingFields.push('Número');
    if (!customerData.neighborhood) missingFields.push('Bairro');
    if (!customerData.city) missingFields.push('Cidade');
    if (!customerData.state) missingFields.push('Estado');

    if (byHandle) {
      for (const f of missingFieldsForHandleCheckout({ ...customerData, phone: contactPhone })) {
        if (!missingFields.includes(f)) missingFields.push(f);
      }
    }

    if (missingFields.length > 0) {
      toast({ title: 'Dados incompletos', description: `Campos obrigatórios faltando: ${missingFields.join(', ')}`, variant: 'destructive' });
      return;
    }

    // InfinitePay exige e-mail real válido — sem isso o checkout retorna "Algo deu errado"
    if (activePaymentProvider === 'infinitepay' && paymentMethod !== 'pay_on_pickup') {
      const email = (customerData.email || '').trim();
      const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
      if (!isValidEmail) {
        toast({
          title: 'E-mail obrigatório',
          description: 'Informe um e-mail válido para concluir o pagamento via InfinitePay.',
          variant: 'destructive',
        });
        return;
      }
    }

    setLoadingPayment(true);
    setPaymentError(null);
    let redirecting = false;

    try {
      // Valor do frete escolhido (retirada = zero).
      let shippingCost = 0;
      if (selectedShipping && selectedShipping !== 'retirada') {
        const selectedOption = shippingOptions.find(opt => opt.id === selectedShipping);
        shippingCost = selectedOption ? parseFloat(selectedOption.custom_price || selectedOption.price) : 0;
      }

      // Calcular total combinado de todos os pedidos
      const allItems = ordersToProcess.flatMap(order => order.items);
      const productsTotal = allItems.reduce((sum, item) => sum + (Number(item.unit_price) * item.qty), 0);

      // Recalcular BOGO somente com os pedidos selecionados (alinhado ao backend)
      const bogoCalc = computeBogoDiscount(allItems, activePromotions);
      const bogoDiscountValue = bogoCalc.total;

      // Etapa 4.3: mesma conta da cobrança (_shared/order-totals.ts). Pix sobre o subtotal CHEIO de cada pedido
      // (antes descontava a promoção "leve X pague Y" da base e a tela mostrava um total maior do que o cobrado).
      const effectivePixPercentForPayment = typeof pixDiscountPercent === 'number' ? pixDiscountPercent : 0;
      const payTotals = computeOrderTotals({
        orderSubtotals: ordersToProcess.map((o) => o.items.reduce((s, it) => s + Number(it.unit_price) * it.qty, 0)),
        method: paymentMethod, pixPercent: effectivePixPercentForPayment,
        couponDiscount, promoDiscount: bogoDiscountValue, shipping: shippingCost,
      });
      const pixDiscount = payTotals.pixDiscount;
      // Soma BOGO ao coupon_discount para reaproveitar a distribuição proporcional dos gateways
      const totalCouponDiscount = Math.round((couponDiscount + bogoDiscountValue) * 100) / 100;
      const totalAmount = payTotals.total;

      // ATENÇÃO: o uso do cupom é contado aqui, antes de o pagamento ser confirmado e somando ao valor que a tela tem (não atômico).
      // ATENÇÃO: com presente aplicado, o id usado é o do presente (tabela gifts) e não há contador; com cupom do vendedor não há id.
      // Contador do cupom não precisa travar o pagamento
      if (appliedCoupon) {
        void supabase
          .from('coupons')
          .update({ used_count: appliedCoupon.used_count + 1 })
          .eq('id', appliedCoupon.id)
          .then(({ error: couponErr }) => {
            if (couponErr) console.error('Erro ao atualizar uso do cupom:', couponErr);
          });
      }

      // Dados do frete enviados para a cobrança (id do serviço, nome, empresa, provedor, preço e prazo).
      let shippingData = null;
      if (selectedShipping && selectedShipping !== 'retirada') {
        const selectedOption = shippingOptions.find(opt => opt.id === selectedShipping);
        if (selectedOption) {
          shippingData = {
            service_id: selectedOption.raw_id ?? selectedOption.id,
            service_name: selectedOption.name,
            company_name: selectedOption.company,
            provider: selectedOption.provider ?? null,
            price: parseFloat(selectedOption.custom_price || selectedOption.price),
            delivery_time: selectedOption.delivery_time
          };
        }
      }

      // Adicionar observação se for merge de pedidos
      const mergeObservation = selectedShipping === 'merge_order' 
        ? 'Cliente Possui outro Pedido' 
        : null;

      // Tudo o que a edge function create-payment recebe: pedidos, itens, cliente, endereço, frete, descontos e forma de pagamento.
      // O código do cupom ganha "+BOGO" quando há desconto de promoção "leve X ganhe Y".
      const paymentData = {
        order_ids: ordersToProcess.map(o => o.id),
        order_id: ordersToProcess[0].id, // Primary order for backwards compatibility
        cartItems: allItems.map(item => ({
          product_name: item.product_name,
          product_code: item.product_code,
          qty: item.qty,
          unit_price: item.unit_price
        })),
        customerData: {
          name: customerData.name,
          phone: byHandle ? normalizeForStorage(contactPhone) : ordersToProcess[0].customer_phone,
          cpf: customerData.cpf,
          email: customerData.email,
          ...(byHandle && cleanHandle(contactInstagram) ? { instagram: cleanHandle(contactInstagram) } : {}),
        },
        addressData: {
          cep: customerData.cep,
          street: customerData.street,
          number: customerData.number,
          complement: customerData.complement,
          neighborhood: customerData.neighborhood,
          city: customerData.city,
          state: customerData.state
        },
        shippingCost: shippingCost,
        shippingData: shippingData,
        total: totalAmount.toString(),
        coupon_discount: totalCouponDiscount,
        coupon_code: bogoDiscountValue > 0
          ? (appliedCoupon?.code ? `${appliedCoupon.code}+BOGO` : 'BOGO')
          : (appliedCoupon?.code || null),
        tenant_id: tenant.id,
        tenant_slug: tenant.slug || undefined,
        merge_observation: mergeObservation,
        payment_method: paymentMethod,
        pix_discount: pixDiscount,
      };

      const { data, error } = await supabase.functions.invoke('create-payment', {
        body: paymentData
      });

      if (error) throw error;

      // Resposta: erro tratado, link de pagamento (redireciona), pagar na retirada (atualiza as listas) ou pedido gratuito.
      if (data?.success === false && data?.error) {
        setPaymentError(data.error);
        toast({ title: 'Não foi possível processar o pagamento', description: data.error, variant: 'destructive' });
        return;
      }

      if (data && (data.init_point || data.sandbox_init_point)) {
        const paymentUrl = data.init_point || data.sandbox_init_point;
        // Mantém o botão travado até a página trocar (evita clique duplo gerando outro link)
        redirecting = true;
        window.location.href = paymentUrl;
      } else if (data?.pay_on_pickup) {
        toast({ title: 'Pedido confirmado!', description: 'Você escolheu pagar na retirada. Pague na loja quando retirar o pedido.' });
        setPaymentMethod(acceptPix ? 'pix' : 'card');
        await searchOrders();
        // o pedido sai dos "em aberto" e aparece no histórico como Pago (a concluir na loja)
        const historyFrom = byHandle ? contactPhone : phone;
        setHistoryPhone(historyFrom);
        setHistorySearched(true);
        await loadPaidOrdersHistory(normalizeForStorage(historyFrom));
      } else if (data?.free_order) {
        toast({ title: 'Pedido confirmado', description: 'Pedido gratuito processado com sucesso!' });
      } else {
        throw new Error('Resposta inválida do servidor');
      }
    // Erro: lê a mensagem real que a edge function devolveu e mostra na tela.
    } catch (error: any) {
      console.error('Error processing payment:', error);
      const msg = await getEdgeFunctionErrorMessage(error);
      toast({
        title: 'Erro no pagamento',
        description: msg,
        variant: 'destructive'
      });
    } finally {
      if (!redirecting) setLoadingPayment(false);
    }
  };

  // ===== Seção: Buscar pedidos =====
  /**
   * Busca os pedidos em aberto pelo telefone ou pelo @ (edge function public-checkout-orders), pré-aplica cupom ou
   * presente que o vendedor colocou no pedido e, na busca por telefone, preenche o formulário com o cadastro
   * (tabela customers ou, se não houver, edge function public-checkout-customer-address).
   */
  const searchOrders = async () => {
    const mode = lookupType;
    const handle = cleanHandle(handleInput);
    if (mode === 'phone' && !phone) {
      toast({ title: 'Erro', description: 'Informe seu telefone', variant: 'destructive' });
      return;
    }
    if (mode !== 'phone' && !handle) {
      toast({ title: 'Erro', description: `Informe seu @ do ${mode === 'tiktok' ? 'TikTok' : 'Instagram'}`, variant: 'destructive' });
      return;
    }

    if (!tenant) {
      toast({ title: 'Erro', description: 'Loja não identificada', variant: 'destructive' });
      return;
    }

    // No modo @ a chave do aviso de notificações é o próprio @
    const normalizedPhone = mode === 'phone' ? normalizeForStorage(phone) : `${mode}:${handle.toLowerCase()}`;
    setLoadingOrders(true);
    setSearched(true);
    setSearchedBy(mode);
    setSelectedOrderIds([]);
    setShowCheckout(false);

    // Perguntar sobre notificações push — cadastro por device.
    // Não bloqueia por isPushSupported aqui: o próprio dialog mostra as
    // instruções corretas (iOS/Safari precisa "Adicionar à Tela de Início").
    if (tenant) {
      let alreadySubscribed = false;
      try {
        if (isPushSupported() && typeof Notification !== 'undefined') {
          const existing = await getExistingSubscription();
          alreadySubscribed = !!existing && Notification.permission === 'granted';
        }
      } catch {}
      try {
        const deviceKey = `push_optin_done:${tenant.id}`;
        const dismissedKey = `push_optin_dismissed:${tenant.id}`;
        const localDone = typeof window !== 'undefined' && window.localStorage.getItem(deviceKey) === '1';
        const localDismissed = typeof window !== 'undefined' && window.localStorage.getItem(dismissedKey);
        // Reperguntar após 1 dia se dispensou (antes eram 7)
        const dismissedRecently = localDismissed && (Date.now() - Number(localDismissed)) < 24 * 60 * 60 * 1000;
        if (alreadySubscribed) {
          window.localStorage.setItem(deviceKey, '1');
        } else if (!localDone && !dismissedRecently && pushAskedFor !== normalizedPhone) {
          setPushDialogOpen(true);
        }
      } catch {
        // Fallback: se localStorage falhar (modo privado etc), tenta abrir mesmo assim
        if (!alreadySubscribed && pushAskedFor !== normalizedPhone) setPushDialogOpen(true);
      }
      setPushAskedFor(normalizedPhone);
    }


    // Busca na edge function; ficam só os pedidos não pagos, não cancelados e que não estão aguardando pagamento na retirada.
    try {
      const { data: checkoutOrders, error: checkoutOrdersError } = await supabase.functions.invoke('public-checkout-orders', {
        body: mode === 'phone'
          ? { tenant_slug: slug!, customer_phone: normalizedPhone }
          : { tenant_slug: slug!, lookup_type: mode, handle }
      });

      if (checkoutOrdersError) throw checkoutOrdersError;
      if (checkoutOrders?.success === false) throw new Error(checkoutOrders.error || 'Erro ao buscar seus pedidos');

      const allOrders = checkoutOrders?.orders || [];

      // Filtrar apenas pedidos não pagos E não cancelados para seleção
      const ordersWithItems = (allOrders || [])
        .filter((o: any) => !o.is_paid && !o.is_cancelled && !isPickupAwaitingPayment(o))
        .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      setOrders(ordersWithItems);

      // Pré-carregar cupom/brinde aplicado pelo vendedor
      const orderWithCoupon = ordersWithItems.find((o: any) => o.coupon_code && o.coupon_discount > 0);
      const orderWithGift = ordersWithItems.find((o: any) => o.gift_name);

      if (orderWithCoupon) {
        setAppliedCoupon({
          code: orderWithCoupon.coupon_code,
          appliedType: 'coupon',
          discount_value: orderWithCoupon.coupon_discount,
          discount_type: 'fixed',
        });
        setCouponDiscount(orderWithCoupon.coupon_discount);
        setCouponCode(orderWithCoupon.coupon_code);
        setCouponPreApplied(true);
      } else if (orderWithGift) {
        setAppliedCoupon({
          code: orderWithGift.gift_name.toUpperCase(),
          name: orderWithGift.gift_name,
          appliedType: 'gift',
        });
        setCouponDiscount(0);
        setCouponCode(orderWithGift.gift_name.toUpperCase());
        setCouponPreApplied(true);
      }

      if (mode !== 'phone') {
        // Pelo @ nada do cadastro é preenchido: a cliente digita telefone, e-mail e endereço.
        setCustomerData({ name: '', email: '', cpf: '', cep: '', street: '', number: '', complement: '', neighborhood: '', city: '', state: '' });
        setContactPhone('');
        setContactInstagram(mode === 'instagram' ? handle : '');
        if (checkoutOrders?.handle_found === false) {
          toast({ title: 'Não encontramos esse @', description: 'Tente pelo telefone.', variant: 'destructive' });
        } else if (ordersWithItems.length === 0) {
          toast({ title: 'Nenhum pedido encontrado', description: 'Não há pedidos em aberto para este @' });
        }
        return;
      }

      // Busca por telefone: preenche o formulário com o cadastro da cliente na loja; sem cadastro, tenta o endereço pela edge function.
      let customer: any = null;
      const { data: customerDataDirect } = await supabase
        .from('customers')
        .select('*')
        .eq('phone', normalizedPhone)
        .eq('tenant_id', tenant.id)
        .maybeSingle();

      customer = customerDataDirect;

      if (!customer) {
        const { data: customerAddress } = await supabase.functions.invoke('public-checkout-customer-address', {
          body: { tenant_id: tenant.id, phone: normalizedPhone }
        });
        customer = customerAddress?.address ?? null;
      }

      if (customer) {
        setCustomerData({
          name: customer.name || '',
          email: customer.email || '',
          cpf: customer.cpf || '',
          cep: customer.cep || '',
          street: customer.street || '',
          number: customer.number || '',
          complement: customer.complement || '',
          neighborhood: customer.neighborhood || '',
          city: customer.city || '',
          state: customer.state || ''
        });
      }

      if ((ordersWithItems || []).length === 0) {
        toast({ title: 'Nenhum pedido encontrado', description: 'Não há pedidos em aberto para este telefone' });
      }
    } catch (error: any) {
      console.error('Erro ao buscar pedidos:', error);
      toast({ title: 'Erro', description: error?.message || 'Erro ao buscar seus pedidos', variant: 'destructive' });
    } finally {
      setLoadingOrders(false);
    }
  };

  // ===== Seção: Seleção de pedidos =====
  /** Marca ou desmarca um pedido (pedido cancelado não pode ser marcado). */
  const toggleOrderSelection = (orderId: number) => {
    const order = orders.find(o => o.id === orderId);
    // Não permitir selecionar pedidos cancelados
    if (order?.is_cancelled) return;
    
    setSelectedOrderIds(prev => 
      prev.includes(orderId) 
        ? prev.filter(id => id !== orderId)
        : [...prev, orderId]
    );
  };

  /** Marca todos os pedidos não cancelados ou, se já estavam todos marcados, desmarca todos. */
  const selectAllOrders = () => {
    // Filtrar apenas pedidos não cancelados
    const selectableOrders = orders.filter(o => !o.is_cancelled);
    if (selectedOrderIds.length === selectableOrders.length) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(selectableOrders.map(o => o.id));
    }
  };

  /** Vai para a etapa de pagamento e, se já houver CEP completo, calcula o frete. */
  const proceedToCheckout = () => {
    if (selectedOrderIds.length === 0) {
      toast({ title: 'Selecione pelo menos um pedido', description: 'Marque os pedidos que deseja finalizar', variant: 'destructive' });
      return;
    }
    setShowCheckout(true);
    
    // Calcular frete se tiver CEP
    if (customerData.cep && customerData.cep.replace(/[^0-9]/g, '').length === 8) {
      const ordersToCalc = orders.filter(o => selectedOrderIds.includes(o.id));
      setTimeout(() => {
        calculateShipping(customerData.cep, ordersToCalc);
      }, 300);
    }
  };

  // ===== Seção: Histórico de pedidos pagos =====
  /** Busca o histórico pelo telefone digitado no cartão de histórico. */
  const searchPaidOrdersHistory = async () => {
    if (!historyPhone.trim() || !tenant) return;
    
    const normalizedPhone = normalizeForStorage(historyPhone);
    setHistorySearched(true);
    loadPaidOrdersHistory(normalizedPhone);
  };

  /** Carrega pedidos pagos, cancelados ou aguardando pagamento na retirada (mesma edge function public-checkout-orders). */
  const loadPaidOrdersHistory = async (normalizedPhone: string) => {
    if (!tenant) return;

    setLoadingHistory(true);
    try {
      const { data: checkoutOrders, error: checkoutOrdersError } = await supabase.functions.invoke('public-checkout-orders', {
        body: { tenant_slug: slug!, customer_phone: normalizedPhone }
      });

      if (checkoutOrdersError) throw checkoutOrdersError;
      if (checkoutOrders?.success === false) throw new Error(checkoutOrders.error || 'Erro ao buscar histórico de pedidos');

      const allOrders = checkoutOrders?.orders || [];

      // Filtrar apenas pedidos pagos OU cancelados para o histórico
      const ordersWithItems = (allOrders || [])
        .filter((o: any) => o.is_paid || o.is_cancelled || isPickupAwaitingPayment(o))
        .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      setPaidOrders(ordersWithItems);
    } catch (error) {
      console.error('Erro ao carregar histórico:', error);
    } finally {
      setLoadingHistory(false);
    }
  };

  /** Formata valor em reais. */
  // ATENÇÃO: repete (e esconde dentro da tela) a função de mesmo nome importada de lib/utils.
  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  };

  // ===== Seção: Totais da tela =====
  // Calcular totais combinados dos pedidos selecionados
  const combinedSubtotal = selectedOrders.reduce((total, order) => {
    return total + order.items.reduce((sum, item) => sum + (item.unit_price * item.qty), 0);
  }, 0);
  
  // Todos os itens dos pedidos marcados (usados na contagem e no cálculo das promoções).
  const allSelectedItems = selectedOrders.flatMap(order => order.items);

  // Calcular desconto BOGO (Compre X, Ganhe Y) por categoria
  /**
   * Calcula o desconto das promoções por categoria: progressiva por quantidade (percentual da faixa atingida)
   * ou "leve X ganhe Y" (as unidades mais baratas recebem o desconto). Devolve o total e as linhas para o resumo.
   */
  const computeBogoDiscount = (items: any[], promos: any[]) => {
    if (!items?.length || !promos?.length) return { total: 0, lines: [] as any[] };
    // Expandir itens por unidade
    const byCategory: Record<string, number[]> = {};
    for (const it of items) {
      const catId = it.category_id || it.product_category_id;
      if (!catId) continue;
      const price = Number(it.unit_price) || 0;
      const qty = Number(it.qty) || 0;
      if (!byCategory[catId]) byCategory[catId] = [];
      for (let i = 0; i < qty; i++) byCategory[catId].push(price);
    }
    let total = 0;
    const lines: any[] = [];
    for (const promo of promos) {
      const units = byCategory[promo.category_id];
      if (!units || units.length === 0) continue;

      if (promo.promotion_type === 'progressive_qty') {
        const tiers = Array.isArray(promo.tiers) ? [...promo.tiers].sort((a: any, b: any) => Number(b.qty) - Number(a.qty)) : [];
        if (tiers.length === 0) continue;
        const totalQty = units.length;
        const subtotal = units.reduce((s, v) => s + v, 0);
        const matched = tiers.find((t: any) => totalQty >= Number(t.qty));
        if (!matched) continue;
        const pct = Math.min(100, Math.max(0, Number(matched.percent) || 0)) / 100;
        const promoDiscount = Math.round(subtotal * pct * 100) / 100;
        if (promoDiscount > 0) {
          total += promoDiscount;
          lines.push({ name: `${promo.name} (${totalQty} peças - ${matched.percent}%)`, discount: promoDiscount, freeCount: 0 });
        }
        continue;
      }

      // Leve X ganhe Y: a cada grupo de (compra + ganha) unidades, as mais baratas recebem o desconto (100% se não houver percentual).
      const sorted = [...units].sort((a, b) => a - b); // mais baratos primeiro
      const groupSize = (promo.buy_qty || 1) + (promo.get_qty || 1);
      const groups = Math.floor(sorted.length / groupSize);
      if (groups <= 0) continue;
      const freeCount = groups * (promo.get_qty || 1);
      const pct = Math.min(100, Math.max(0, Number(promo.discount_percent) || 100)) / 100;
      let promoDiscount = 0;
      for (let i = 0; i < freeCount; i++) promoDiscount += sorted[i] * pct;
      promoDiscount = Math.round(promoDiscount * 100) / 100;
      if (promoDiscount > 0) {
        total += promoDiscount;
        lines.push({ name: promo.name, discount: promoDiscount, freeCount });
      }
    }
    return { total: Math.round(total * 100) / 100, lines };
  };

  // Desconto das promoções para os pedidos marcados.
  const bogo = computeBogoDiscount(allSelectedItems, activePromotions);
  const bogoDiscount = bogo.total;

  // Recalcular desconto PIX quando método de pagamento ou subtotal mudam
  // Etapa 4.3: mesma conta da cobrança (_shared/order-totals.ts) — Pix sobre o subtotal cheio de cada pedido.
  const effectivePixPercent = typeof pixDiscountPercent === 'number' ? pixDiscountPercent : 0;
  const selectedShippingPrice = selectedShipping && selectedShipping !== 'retirada'
    ? parseFloat(shippingOptions.find(opt => opt.id === selectedShipping)?.custom_price || shippingOptions.find(opt => opt.id === selectedShipping)?.price || '0')
    : 0;
  const screenTotals = computeOrderTotals({
    orderSubtotals: selectedOrders.map((o) => o.items.reduce((s, it) => s + it.unit_price * it.qty, 0)),
    method: paymentMethod, pixPercent: effectivePixPercent,
    couponDiscount, promoDiscount: bogoDiscount, shipping: selectedShippingPrice,
  });
  const currentPixDiscount = screenTotals.pixDiscount;

  // Fase 2 (06/12/2026): o total mostrado vem do servidor (checkout-resumo), com a MESMA conta da cobrança.
  // A conta local acima fica só enquanto a resposta não chega (ou se o servidor falhar).
  const resumoCodigo = bogoDiscount > 0
    ? (appliedCoupon?.code ? `${appliedCoupon.code}+BOGO` : 'BOGO')
    : (appliedCoupon?.code || null);
  const resumoChave = JSON.stringify([
    tenant?.id ?? null, selectedOrders.map((o) => o.id), resumoCodigo, paymentMethod, round2(selectedShippingPrice),
  ]);
  // Resposta do servidor (checkout-resumo), guardada junto com a chave dos dados usados; só vale se a chave ainda for a mesma.
  const [resumoServidor, setResumoServidor] = useState<{ chave: string; total: number; pix: number; desconto: number } | null>(null);
  const [resumoCarregando, setResumoCarregando] = useState(false);
  // Pede o total ao servidor 300 ms depois da última mudança (cancela o pedido anterior se algo mudar antes).
  useEffect(() => {
    if (!tenant?.id || selectedOrders.length === 0) { setResumoServidor(null); return; }
    const telefone = selectedOrders[0]?.customer_phone;
    if (String(telefone || '').replace(/\D/g, '').length < 8) { setResumoServidor(null); return; }
    let cancelado = false;
    setResumoCarregando(true);
    const t = setTimeout(async () => {
      try {
        const { data, error } = await supabase.functions.invoke('checkout-resumo', {
          body: {
            tenant_id: tenant!.id,
            order_ids: selectedOrders.map((o) => o.id),
            phone: telefone,
            coupon_code: resumoCodigo,
            payment_method: paymentMethod,
            shipping_cost: selectedShippingPrice,
          },
        });
        if (cancelado) return;
        if (!error && data?.ok && typeof data.total === 'number') {
          setResumoServidor({ chave: resumoChave, total: data.total, pix: data.pix, desconto: data.desconto });
        } else {
          setResumoServidor(null);
        }
      } catch {
        if (!cancelado) setResumoServidor(null);
      } finally {
        if (!cancelado) setResumoCarregando(false);
      }
    }, 300);
    return () => { cancelado = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumoChave]);
  // Total mostrado: o do servidor, se ainda vale; senão a conta local.
  const resumoValido = resumoServidor && resumoServidor.chave === resumoChave ? resumoServidor : null;
  const totalNaTela = resumoValido ? resumoValido.total : screenTotals.total;

  // Função para formatar telefone com máscara
  const formatPhoneMask = (value: string) => {
    const digits = value.replace(/\D/g, '');
    if (digits.length <= 2) return digits;
    if (digits.length <= 7) return `(${digits.slice(0, 2)})-${digits.slice(2)}`;
    if (digits.length <= 11) return `(${digits.slice(0, 2)})-${digits.slice(2, 7)}-${digits.slice(7)}`;
    return `(${digits.slice(0, 2)})-${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
  };

  /** Aplica a máscara de telefone e guarda no estado indicado. */
  const handlePhoneChange = (value: string, setter: (val: string) => void) => {
    setter(formatPhoneMask(value));
  };

  // As saídas antecipadas ficam DEPOIS de todos os hooks (React #310: o checkout ficava em branco quando a loja carregava).
  // Loading tenant
  if (loadingTenant) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background to-muted">
        <div className="text-center space-y-4">
          <Loader2 className="h-12 w-12 animate-spin mx-auto text-primary" />
          <p className="text-muted-foreground">Carregando loja...</p>
        </div>
      </div>
    );
  }

  // Tenant error
  if (tenantError || !tenant) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background to-muted p-4">
        <Card className="max-w-md w-full">
          <CardHeader className="text-center">
            <AlertTriangle className="h-12 w-12 text-destructive mx-auto mb-4" />
            <CardTitle className="text-destructive">Loja não encontrada</CardTitle>
            <CardDescription>
              {tenantError || 'A loja que você está procurando não existe ou está inativa.'}
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  // ===== Seção: Tela (JSX) =====
  // Tema especial (rosa) só para a loja amarbiquini.
  const isAmarTheme = tenant.slug === 'amarbiquini';
  return (
    <div
      className={
        isAmarTheme
          ? 'theme-amar min-h-screen bg-gradient-to-b from-pink-100 via-pink-50 to-white'
          : 'min-h-screen bg-gradient-to-b from-slate-50 via-white to-slate-50 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950'
      }
    >

      {/* Header compacto com logo */}
      <div className="w-full py-8 md:py-10 flex justify-center">
        {tenant.logo_url ? (
          <div className="p-2 bg-white dark:bg-slate-800 rounded-xl shadow-lg border border-slate-200/60 dark:border-slate-700/60">
            <img 
              src={tenant.logo_url} 
              alt={tenant.name} 
              className="h-36 md:h-44 lg:h-52 w-auto object-contain max-w-[320px] md:max-w-[400px]" 
            />
          </div>
        ) : (
          <div className="w-20 h-20 md:w-24 md:h-24 rounded-2xl bg-gradient-to-br from-primary to-primary/80 flex items-center justify-center shadow-lg">
            <Store className="h-10 w-10 md:h-12 md:w-12 text-primary-foreground" />
          </div>
        )}
      </div>

      <div className="max-w-3xl mx-auto px-4 md:px-6 pb-12 space-y-8">
        {/* Título da página */}
        <div className="space-y-1 pt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Checkout</h1>
            <p className="text-muted-foreground">
              Localize seus pedidos e finalize o pagamento
            </p>
          </div>
          {/* Botão para pedir de novo a permissão de notificações */}
          {tenant && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-2 border-indigo-200 text-indigo-700 hover:bg-indigo-50"
              onClick={() => {
                try {
                  window.localStorage.removeItem(`push_optin_dismissed:${tenant.id}`);
                  window.localStorage.removeItem(`push_optin_done:${tenant.id}`);
                } catch {}
                setPushDialogOpen(true);
              }}
            >
              🔔 Ativar notificações
            </Button>
          )}
        </div>


        {/* Janela de permissão de notificações; guarda no navegador se a cliente aceitou ou dispensou */}
        <PushOptInDialog
          open={pushDialogOpen}
          onOpenChange={setPushDialogOpen}
          tenantId={tenant.id}
          phone={phone}
          name={customerData.name}
          onDone={(accepted) => {
            try {
              if (accepted) {
                window.localStorage.setItem(`push_optin_done:${tenant.id}`, '1');
                window.localStorage.removeItem(`push_optin_dismissed:${tenant.id}`);
              } else {
                window.localStorage.setItem(`push_optin_dismissed:${tenant.id}`, String(Date.now()));
              }
            } catch {}
          }}
        />




        {/* Card de busca pedidos em aberto */}
        <BuscaPedidosCard
          isAmarTheme={isAmarTheme}
          lookupType={lookupType}
          setLookupType={setLookupType}
          phone={phone}
          onPhoneChange={(v) => handlePhoneChange(v, setPhone)}
          handleInput={handleInput}
          setHandleInput={setHandleInput}
          searchOrders={searchOrders}
          loadingOrders={loadingOrders}
          searched={searched}
        />

        {/* Resultados */}
        {searched && (
          <>
            {orders.length === 0 ? (
              <Alert>
                <ShoppingCart className="h-4 w-4" />
                <AlertDescription>
                  {byHandle ? 'Nenhum pedido em aberto encontrado para este @.' : 'Nenhum pedido em aberto encontrado para este telefone.'}
                </AlertDescription>
              </Alert>
            ) : !showCheckout ? (
              // Seleção de pedidos com checkboxes
              <SelecaoPedidosCard
                orders={orders}
                selectedOrderIds={selectedOrderIds}
                expandedOrders={expandedOrders}
                setExpandedOrders={setExpandedOrders}
                toggleOrderSelection={toggleOrderSelection}
                selectAllOrders={selectAllOrders}
                combinedSubtotal={combinedSubtotal}
                proceedToCheckout={proceedToCheckout}
              />
            ) : selectedOrders.length > 0 ? (
              // Checkout dos pedidos selecionados
              <Card className="overflow-hidden border-0 shadow-xl shadow-slate-200/50 dark:shadow-slate-900/50 bg-white dark:bg-slate-800/50 backdrop-blur-sm">
                <CardHeader className="bg-gradient-to-r from-emerald-500/10 to-teal-500/10 border-b border-slate-100 dark:border-slate-700/50">
                  <div className="flex justify-between items-start">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2">
                        Finalizar {selectedOrders.length} Pedido(s)
                        <Button variant="ghost" size="sm" onClick={() => setShowCheckout(false)} className="ml-2">
                          ← Voltar
                        </Button>
                      </CardTitle>
                      <CardDescription>
                        Pedidos: {selectedOrders.map(o => `#${o.id}`).join(', ')}
                      </CardDescription>
                    </div>
                    <Badge variant="secondary" className="text-lg px-3 py-1">
                      Total: {formatCurrency(combinedSubtotal)}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="p-6 space-y-6">
                  {/* Itens de todos os pedidos */}
                  <div>
                    <h4 className="font-medium mb-3 flex items-center gap-2">
                      <Package className="h-4 w-4" />
                      Produtos ({allSelectedItems.length} itens)
                    </h4>
                    <div className="space-y-2 max-h-[300px] overflow-y-auto">
                      {selectedOrders.map((order) => (
                        <div key={order.id} className="space-y-2">
                          {selectedOrders.length > 1 && (
                            <div className="text-xs font-medium text-muted-foreground bg-slate-100 dark:bg-slate-800 px-3 py-1 rounded">
                              Pedido #{order.id}
                            </div>
                          )}
                          {order.items.map((item) => (
                            <div key={item.id} className="flex items-center justify-between p-3 bg-muted/50 rounded-lg">
                              <div className="flex items-center gap-3">
                                {item.image_url && (
                                  <ZoomableImage src={item.image_url} alt={item.product_name} className="h-12 w-12" containerClassName="h-12 w-12 rounded" />
                                )}
                                <div>
                                  <p className="font-medium">{item.product_name}</p>
                                  <p className="text-sm text-muted-foreground">
                                    Código: {item.product_code} | Qtd: {item.qty}
                                    {(item.color || item.size) && (
                                      <> | {item.color && `Cor: ${item.color}`}{item.color && item.size && ' | '}{item.size && `Tam: ${item.size}`}</>
                                    )}
                                  </p>
                                </div>
                              </div>
                              <span className="font-bold">{formatCurrency(item.unit_price * item.qty)}</span>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Brinde Elegível */}
                  {eligibleGift && (
                    <div className="p-4 bg-green-50 dark:bg-green-950/30 border-2 border-green-500 rounded-lg">
                      <div className="flex items-center gap-3">
                        {eligibleGift.image_url ? (
                          <img src={eligibleGift.image_url} alt={eligibleGift.name} className="w-16 h-16 rounded-lg object-cover border border-green-500" />
                        ) : (
                          <div className="w-12 h-12 rounded-full bg-green-500 flex items-center justify-center">
                            <Gift className="w-6 h-6 text-white" />
                          </div>
                        )}
                        <div>
                          <h4 className="font-semibold text-green-700 dark:text-green-400">
                            🎉 Parabéns! Você ganhou um presente
                          </h4>
                          <p className="text-sm font-medium text-green-900 dark:text-green-300">{eligibleGift.name}</p>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Progresso para Próximo Presente */}
                  {progressGift && (
                    <div className="p-4 bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800 rounded-lg">
                      <div className="flex items-center gap-3 mb-3">
                        {progressGift.image_url
                          ? <img src={progressGift.image_url} alt={progressGift.name} className="w-12 h-12 rounded-md object-cover border" />
                          : <Gift className="w-5 h-5 text-purple-600" />}
                        <span className="font-medium">Falta pouco para ganhar: {progressGift.name}</span>
                      </div>
                      <Progress value={progressGift.percentageAchieved} className="h-2" />
                      <p className="text-xs text-muted-foreground mt-2">
                        Faltam {formatCurrency(progressGift.minimum_purchase_amount - combinedSubtotal)} para ganhar
                      </p>
                    </div>
                  )}

                  <Separator />

                  {/* Dados do Cliente */}
                  <div>
                    <h4 className="font-medium mb-4 flex items-center gap-2">
                      <User className="h-4 w-4 text-indigo-600" />
                      Dados do Cliente
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="text-sm font-medium mb-1 block">Nome Completo *</label>
                        <Input
                          placeholder="Seu nome completo"
                          value={customerData.name}
                          onChange={(e) => setCustomerData({...customerData, name: e.target.value})}
                        />
                      </div>
                      <div>
                        <label className="text-sm font-medium mb-1 block">CPF *</label>
                        <Input
                          placeholder="000.000.000-00"
                          value={customerData.cpf}
                          onChange={(e) => {
                            setCustomerData({...customerData, cpf: formatCPF(e.target.value)});
                            if (cpfError) setCpfError(false);
                          }}
                          onBlur={() => {
                            const digits = (customerData.cpf || '').replace(/\D/g, '');
                            if (digits.length === 11 && !isValidCPF(digits)) {
                              setCpfError(true);
                            } else if (digits.length > 0 && digits.length < 11) {
                              setCpfError(true);
                            }
                          }}
                          maxLength={14}
                          className={cpfError ? 'border-red-500 focus-visible:ring-red-500' : ''}
                        />
                        {cpfError && (
                          <p className="text-xs text-red-500 mt-1">
                            {(customerData.cpf?.replace(/\D/g, '') || '').length === 11
                              ? 'CPF inválido. Verifique os números digitados.'
                              : 'CPF obrigatório (11 dígitos) para gerar etiqueta de envio'}
                          </p>
                        )}
                      </div>
                      <div>
                        <label className="text-sm font-medium mb-1 block">Email{byHandle ? ' *' : ''}</label>
                        <Input
                          type="email"
                          placeholder="seu@email.com"
                          value={customerData.email}
                          onChange={(e) => setCustomerData({...customerData, email: e.target.value})}
                        />
                      </div>
                      {/* Busca pelo @: pede telefone (obrigatório) e @ do Instagram (opcional) */}
                      {byHandle && (
                        <>
                          <div>
                            <label className="text-sm font-medium mb-1 block">Telefone *</label>
                            <Input
                              type="tel"
                              placeholder="(11) 98765-4321"
                              value={contactPhone}
                              onChange={(e) => handlePhoneChange(e.target.value, setContactPhone)}
                            />
                          </div>
                          <div>
                            <label className="text-sm font-medium mb-1 block">@ do Instagram (opcional)</label>
                            <Input
                              placeholder="@seuusuario"
                              value={contactInstagram}
                              autoCapitalize="none"
                              maxLength={61}
                              onChange={(e) => setContactInstagram(e.target.value)}
                            />
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  <Separator />

                  {/* Endereço */}
                  <div>
                    <h4 className="font-medium mb-4 flex items-center gap-2">
                      <MapPin className="h-4 w-4 text-indigo-600" />
                      Endereço de Entrega
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="text-sm font-medium mb-1 block">CEP</label>
                        <div className="flex gap-2">
                          <Input
                            placeholder="00000-000"
                            value={customerData.cep}
                            onChange={(e) => {
                              const newCep = e.target.value;
                              setCustomerData({...customerData, cep: newCep});
                              // Com 8 dígitos já calcula o frete.
                              if (newCep.replace(/[^0-9]/g, '').length === 8) {
                                calculateShipping(newCep, selectedOrders);
                              }
                            }}
                          />
                          <Button 
                            variant="outline" 
                            size="sm"
                            onClick={() => calculateShipping(customerData.cep, selectedOrders)}
                            disabled={loadingShipping}
                          >
                            {loadingShipping ? <Loader2 className="h-4 w-4 animate-spin" /> : <Truck className="h-4 w-4" />}
                          </Button>
                        </div>
                      </div>
                      <div>
                        <label className="text-sm font-medium mb-1 block">Rua</label>
                        <Input
                          placeholder="Nome da rua"
                          value={customerData.street}
                          onChange={(e) => setCustomerData({...customerData, street: e.target.value})}
                        />
                      </div>
                      <div>
                        <label className="text-sm font-medium mb-1 block">Número</label>
                        <Input
                          placeholder="123"
                          value={customerData.number}
                          onChange={(e) => setCustomerData({...customerData, number: e.target.value})}
                        />
                      </div>
                      <div>
                        <label className="text-sm font-medium mb-1 block">Complemento</label>
                        <Input
                          placeholder="Apto, bloco, etc."
                          value={customerData.complement}
                          onChange={(e) => setCustomerData({...customerData, complement: e.target.value})}
                        />
                      </div>
                      <div>
                        <label className="text-sm font-medium mb-1 block">Bairro</label>
                        <Input
                          placeholder="Bairro"
                          value={customerData.neighborhood}
                          onChange={(e) => setCustomerData({...customerData, neighborhood: e.target.value})}
                        />
                      </div>
                      <div>
                        <label className="text-sm font-medium mb-1 block">Cidade</label>
                        <Input
                          placeholder="Cidade"
                          value={customerData.city}
                          onChange={(e) => setCustomerData({...customerData, city: e.target.value})}
                        />
                      </div>
                      <div>
                        <label className="text-sm font-medium mb-1 block">Estado</label>
                        <Input
                          placeholder="UF"
                          value={customerData.state}
                          onChange={(e) => setCustomerData({...customerData, state: e.target.value})}
                        />
                      </div>
                    </div>
                  </div>

                  <Separator />

                  {/* Opções de Frete */}
                  <OpcoesFrete
                    shippingOptions={shippingOptions}
                    selectedShipping={selectedShipping}
                    handleShippingChange={handleShippingChange}
                    formatDeliveryTime={formatDeliveryTime}
                  />

                  {/* Forma de pagamento: Pix, cartão ou pagar na retirada */}
                  <FormaPagamento
                    activePaymentProvider={activePaymentProvider}
                    acceptPix={acceptPix}
                    acceptCard={acceptCard}
                    paymentMethod={paymentMethod}
                    setPaymentMethod={setPaymentMethod}
                    pixDiscountLoading={pixDiscountLoading}
                    effectivePixPercent={effectivePixPercent}
                    currentPixDiscount={currentPixDiscount}
                    showPayOnPickup={showPayOnPickup}
                  />
                  <Separator />

                  {/* Cupom de Desconto ou Brinde */}
                  <div className="p-4 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800 rounded-lg">
                    <h4 className="font-medium mb-3 flex items-center gap-2">
                      <Percent className="h-4 w-4 text-green-600" />
                      Cupom de Desconto ou Brinde
                    </h4>
                    
                    {!appliedCoupon ? (
                      <div className="flex gap-2">
                        <Input
                          placeholder="Digite o código do cupom ou nome do brinde"
                          value={couponCode}
                          onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                          className="flex-1"
                        />
                        <Button
                          onClick={() => applyCouponToOrders(selectedOrders)}
                          disabled={loadingCoupon || !couponCode.trim()}
                          className="bg-green-600 hover:bg-green-700"
                        >
                          {loadingCoupon ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Aplicar'}
                        </Button>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between p-3 bg-white dark:bg-background border border-green-300 rounded">
                          <div className="flex items-center gap-2">
                            {appliedCoupon.appliedType === 'gift' ? (
                              <Gift className="h-5 w-5 text-purple-600" />
                            ) : (
                              <Percent className="h-5 w-5 text-green-600" />
                            )}
                            <div>
                              <Badge className={appliedCoupon.appliedType === 'gift' ? 'bg-purple-600' : 'bg-green-600'}>
                                {appliedCoupon.appliedType === 'gift' ? '🎁 ' : ''}{appliedCoupon.code}
                              </Badge>
                              <p className="text-sm text-muted-foreground mt-1">
                                {appliedCoupon.appliedType === 'gift' ? (
                                  `Brinde: ${appliedCoupon.name}`
                                ) : appliedCoupon.discount_type === 'progressive' ? 'Desconto Progressivo' :
                                 appliedCoupon.discount_type === 'percentage' ? `${appliedCoupon.discount_value}% de desconto` :
                                 `${formatCurrency(appliedCoupon.discount_value || 0)} de desconto`}
                              </p>
                            </div>
                          </div>
                          {/* Cupom aplicado pelo vendedor não pode ser removido pela cliente */}
                          {!couponPreApplied && (
                            <Button variant="outline" size="sm" onClick={removeCoupon} className="text-red-600">
                              Remover
                            </Button>
                          )}
                          {couponPreApplied && (
                            <Badge variant="outline" className="text-xs">Aplicado pelo vendedor</Badge>
                          )}
                        </div>
                        {couponDiscount > 0 && (
                          <div className="flex justify-between items-center text-green-700 font-semibold">
                            <span>Desconto Aplicado:</span>
                            <span>- {formatCurrency(couponDiscount)}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <Separator />

                  {/* Resumo */}
                  <ResumoValores
                    quantidadeItens={allSelectedItems.length}
                    combinedSubtotal={combinedSubtotal}
                    pixDiscountLoading={pixDiscountLoading}
                    paymentMethod={paymentMethod}
                    currentPixDiscount={currentPixDiscount}
                    effectivePixPercent={effectivePixPercent}
                    selectedShipping={selectedShipping}
                    shippingOptions={shippingOptions}
                    couponDiscount={couponDiscount}
                    bogoDiscount={bogoDiscount}
                    bogo={bogo}
                    carregandoTotal={!!(resumoCarregando && !resumoValido)}
                    totalNaTela={totalNaTela}
                  />

                  {/* Erro devolvido pela cobrança */}
                  {paymentError && (
                    <Alert variant="destructive">
                      <AlertTriangle className="h-4 w-4" />
                      <AlertDescription>{paymentError}</AlertDescription>
                    </Alert>
                  )}

                  {/* Botão final: travado enquanto paga ou enquanto o desconto do Pix carrega */}
                  <Button
                    className="w-full bg-green-600 hover:bg-green-700 text-white font-bold py-3 text-lg shadow-md"
                    onClick={() => processMultipleOrdersPayment(selectedOrders)}
                    disabled={loadingPayment || (paymentMethod === 'pix' && pixDiscountLoading)}
                  >
                    {loadingPayment || (paymentMethod === 'pix' && pixDiscountLoading) ? (
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    ) : (
                      <CreditCard className="h-4 w-4 mr-2" />
                    )}
                    {paymentMethod === 'pix' && pixDiscountLoading ? 'Carregando desconto…' : paymentMethod === 'pay_on_pickup' ? 'Confirmar pedido (pagar na retirada)' : 'Fazer Pagamento Agora'}
                  </Button>
                </CardContent>
              </Card>
            ) : null}
          </>
        )}

        {/* Histórico de Pedidos Pagos - Card com busca separada */}
        <HistoricoPedidosCard
          isAmarTheme={isAmarTheme}
          historyPhone={historyPhone}
          onHistoryPhoneChange={(v) => handlePhoneChange(v, setHistoryPhone)}
          searchPaidOrdersHistory={searchPaidOrdersHistory}
          loadingHistory={loadingHistory}
          historySearched={historySearched}
          paidOrders={paidOrders}
          selectedHistoryOrder={selectedHistoryOrder}
          setSelectedHistoryOrder={setSelectedHistoryOrder}
        />

        {/* Footer */}
        <div className="text-center pt-6 pb-4">
          <p className="text-sm text-muted-foreground/60">
            Powered by <span className="font-semibold text-primary">Cartzy</span>
          </p>
        </div>
      </div>
    </div>
  );
};

export default PublicCheckout;
