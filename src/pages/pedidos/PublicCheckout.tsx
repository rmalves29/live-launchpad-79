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
import { computeOrderTotals, round2 } from '../../../supabase/functions/_shared/order-totals.ts';


interface Tenant {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  primary_color: string | null;
  phone: string | null;
}

interface OrderItem {
  id: number;
  product_name: string;
  product_code: string;
  qty: number;
  unit_price: number;
  image_url?: string;
  color?: string;
  size?: string;
  category_id?: string | null;
}

interface Order {
  id: number;
  customer_phone: string;
  customer_name: string | null;
  event_type: string;
  event_date: string;
  total_amount: number;
  is_paid: boolean;
  is_cancelled?: boolean;
  payment_method?: string | null;
  payment_link: string | null;
  cart_id: number | null;
  created_at?: string | null;
  items: OrderItem[];
  coupon_code?: string;
  coupon_discount?: number;
  gift_name?: string;
  melhor_envio_tracking_code?: string | null;
  order_status?: 'em_separacao' | 'envio_pendente' | 'enviado' | 'liberado_retirada' | null;
}

// "Pagar na retirada": pedido confirmado pelo cliente, com o pagamento a ser feito na loja
const isPickupAwaitingPayment = (o: { is_paid?: boolean; is_cancelled?: boolean; payment_method?: string | null }) =>
  !o.is_paid && !o.is_cancelled && o.payment_method === 'pay_on_pickup';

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

const PublicCheckout = () => {
  const { slug: rawSlug } = useParams<{ slug: string }>();
  const slug = (() => {
    if (!rawSlug) return rawSlug;
    try { return decodeURIComponent(rawSlug).replace(/[\u200B-\u200D\uFEFF\u2060\u00AD]/g, '').trim().toLowerCase(); }
    catch { return rawSlug.replace(/[\u200B-\u200D\uFEFF\u2060\u00AD]/g, '').trim().toLowerCase(); }
  })();
  const { toast } = useToast();
  
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loadingTenant, setLoadingTenant] = useState(true);
  const [tenantError, setTenantError] = useState<string | null>(null);
  
  const [phone, setPhone] = useState('');
  // Como a cliente buscou os pedidos: telefone, @ do Instagram ou @ do TikTok
  const [lookupType, setLookupType] = useState<CheckoutLookupType>('phone');
  const [handleInput, setHandleInput] = useState('');
  // Modo da última busca feita (o que vale para o formulário de pagamento)
  const [searchedBy, setSearchedBy] = useState<CheckoutLookupType>('phone');
  const [contactPhone, setContactPhone] = useState('');
  const [contactInstagram, setContactInstagram] = useState('');
  const byHandle = searchedBy !== 'phone';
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
  const [pushAskedFor, setPushAskedFor] = useState<string | null>(null);
  const [historyPhone, setHistoryPhone] = useState('');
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
  const selectedOrders = orders.filter(o => selectedOrderIds.includes(o.id));
  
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

  const removeCoupon = () => {
    setAppliedCoupon(null);
    setCouponDiscount(0);
    setCouponCode('');
    toast({ title: 'Cupom Removido', description: 'O cupom foi removido do pedido' });
  };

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

  const selectAllOrders = () => {
    // Filtrar apenas pedidos não cancelados
    const selectableOrders = orders.filter(o => !o.is_cancelled);
    if (selectedOrderIds.length === selectableOrders.length) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(selectableOrders.map(o => o.id));
    }
  };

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

  const searchPaidOrdersHistory = async () => {
    if (!historyPhone.trim() || !tenant) return;
    
    const normalizedPhone = normalizeForStorage(historyPhone);
    setHistorySearched(true);
    loadPaidOrdersHistory(normalizedPhone);
  };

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

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  };

  // Calcular totais combinados dos pedidos selecionados
  const combinedSubtotal = selectedOrders.reduce((total, order) => {
    return total + order.items.reduce((sum, item) => sum + (item.unit_price * item.qty), 0);
  }, 0);
  
  const allSelectedItems = selectedOrders.flatMap(order => order.items);

  // Calcular desconto BOGO (Compre X, Ganhe Y) por categoria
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
  const [resumoServidor, setResumoServidor] = useState<{ chave: string; total: number; pix: number; desconto: number } | null>(null);
  const [resumoCarregando, setResumoCarregando] = useState(false);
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
            tenant_id: tenant.id,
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

  const handlePhoneChange = (value: string, setter: (val: string) => void) => {
    setter(formatPhoneMask(value));
  };

  // As saídas antecipadas ficam DEPOIS de todos os hooks (useState/useEffect): antes delas o
  // React quebra com "Rendered more hooks than during the previous render" quando a loja termina de carregar.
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
        <Card className="overflow-hidden border-0 shadow-xl shadow-slate-200/50 dark:shadow-slate-900/50 bg-white dark:bg-slate-800/50 backdrop-blur-sm">
          <CardHeader className="border-b border-slate-100 dark:border-slate-700/50 pb-5">
            <CardTitle className={`flex items-center gap-3 text-lg ${isAmarTheme ? 'text-pink-500' : ''}`}>
              <Search className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
              Buscar Pedidos em Aberto
            </CardTitle>
          </CardHeader>
          <CardContent className="p-6">
            <div className="grid grid-cols-3 gap-2 mb-4" role="radiogroup" aria-label="Buscar pedidos por">
              {([
                { value: 'phone', label: 'Telefone' },
                { value: 'instagram', label: '@ Instagram' },
                { value: 'tiktok', label: '@ TikTok' },
              ] as const).map((opt) => (
                <Button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={lookupType === opt.value}
                  variant={lookupType === opt.value ? 'default' : 'outline'}
                  className="h-10"
                  onClick={() => setLookupType(opt.value)}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
            <label className="text-sm font-medium mb-2 block">
              {lookupType === 'phone' ? 'Telefone do cliente' : lookupType === 'tiktok' ? 'Seu @ do TikTok' : 'Seu @ do Instagram'}
            </label>
            <div className="flex gap-3">
              <div className="relative flex-1">
                {lookupType === 'phone' ? (
                  <>
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="(11) 98765-4321"
                      value={phone}
                      onChange={(e) => handlePhoneChange(e.target.value, setPhone)}
                      onKeyPress={(e) => e.key === 'Enter' && searchOrders()}
                      className="pl-10 h-12 text-base border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </>
                ) : (
                  <>
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">@</span>
                    <Input
                      placeholder="seuusuario"
                      value={handleInput}
                      autoCapitalize="none"
                      autoCorrect="off"
                      maxLength={61}
                      onChange={(e) => setHandleInput(e.target.value.replace(/^@+/, ''))}
                      onKeyPress={(e) => e.key === 'Enter' && searchOrders()}
                      className="pl-9 h-12 text-base border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </>
                )}
              </div>
              <Button 
                onClick={searchOrders} 
                disabled={loadingOrders} 
                className="h-12 px-6 bg-indigo-600 hover:bg-indigo-700 text-white shadow-md transition-all duration-200"
              >
                {loadingOrders ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />}
                <span className="ml-2 font-medium">Buscar Pedidos</span>
              </Button>
            </div>
            {!searched && (
              <div className="mt-6 text-center py-6 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                <Search className="h-10 w-10 mx-auto text-slate-300 dark:text-slate-600 mb-3" />
                <p className="text-muted-foreground">
                  {lookupType === 'phone' ? 'Digite seu telefone para localizar pedidos pendentes' : 'Digite seu @ para localizar pedidos pendentes'}
                </p>
              </div>
            )}
          </CardContent>
        </Card>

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
              <Card className="overflow-hidden border-0 shadow-xl shadow-slate-200/50 dark:shadow-slate-900/50 bg-white dark:bg-slate-800/50 backdrop-blur-sm">
                <CardHeader className="bg-gradient-to-r from-violet-500/10 to-purple-500/10 border-b border-slate-100 dark:border-slate-700/50">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-lg">
                        <CheckCircle2 className="h-5 w-5 text-violet-600" />
                        Selecione os Pedidos
                      </CardTitle>
                      <CardDescription className="mt-1">
                        Você possui {orders.length} pedido(s) em aberto. Selecione quais deseja finalizar juntos:
                      </CardDescription>
                    </div>
                    <Button 
                      variant="outline" 
                      size="sm"
                      onClick={selectAllOrders}
                      className="shrink-0"
                    >
                      {selectedOrderIds.length === orders.length ? 'Desmarcar Todos' : 'Selecionar Todos'}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-6">
                  <div className="space-y-3">
                    {orders.map((order) => {
                      const isSelected = selectedOrderIds.includes(order.id);
                      const isCancelled = order.is_cancelled;
                      return (
                        <div 
                          key={order.id} 
                          className={`relative border-2 rounded-xl p-4 transition-all duration-200 ${
                            isCancelled 
                              ? 'border-slate-300 dark:border-slate-600 bg-slate-100/50 dark:bg-slate-800/30 opacity-60 cursor-not-allowed'
                              : isSelected 
                                ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/20 cursor-pointer' 
                                : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer'
                          }`}
                          onClick={() => !isCancelled && toggleOrderSelection(order.id)}
                        >
                          <div className="flex items-start gap-4">
                            <div className="pt-1">
                              <Checkbox 
                                checked={isSelected}
                                onClick={(e) => e.stopPropagation()}
                                onCheckedChange={() => toggleOrderSelection(order.id)}
                                disabled={isCancelled}
                                className={`h-5 w-5 ${isCancelled ? 'opacity-50' : 'data-[state=checked]:bg-emerald-500 data-[state=checked]:border-emerald-500'}`}
                              />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap mb-2">
                                <Badge variant="secondary" className="font-medium">Pedido #{order.id}</Badge>
                                <Badge variant="outline">{order.event_type}</Badge>
                                {isCancelled && (
                                  <Badge variant="destructive" className="flex items-center gap-1">
                                    <Ban className="h-3 w-3" />
                                    Cancelado
                                  </Badge>
                                )}
                                {isSelected && !isCancelled && (
                                  <Badge className="bg-emerald-500 text-white">Selecionado</Badge>
                                )}
                              </div>
                              <div className="grid grid-cols-2 gap-2 text-sm text-muted-foreground mb-3">
                                <div><span className="font-medium">Data:</span> {formatBrasiliaDate(order.event_date)}</div>
                                <div><span className="font-medium">Itens:</span> {order.items.length} produto(s)</div>
                              </div>
                              {/* Lista de produtos */}
                              <div className="space-y-1.5">
                              {(expandedOrders.includes(order.id) ? order.items : order.items.slice(0, 3)).map((item) => (
                                  <div key={item.id} className="flex items-center gap-2 text-sm">
                                    {item.image_url && (
                                      <ZoomableImage src={item.image_url} alt={item.product_name} className="h-8 w-8" containerClassName="h-8 w-8 rounded" />
                                    )}
                                    <span className={`truncate flex-1 ${isCancelled ? 'line-through text-muted-foreground' : ''}`}>{item.product_name}</span>
                                    <span className="text-muted-foreground">x{item.qty}</span>
                                  </div>
                                ))}
                                {order.items.length > 3 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExpandedOrders(prev => 
                                        prev.includes(order.id) 
                                          ? prev.filter(id => id !== order.id) 
                                          : [...prev, order.id]
                                      );
                                    }}
                                    className="text-xs text-primary hover:underline font-medium mt-1"
                                  >
                                    {expandedOrders.includes(order.id) 
                                      ? 'Ver menos' 
                                      : `Ver todos (+${order.items.length - 3} produtos)`}
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className={`text-xl font-bold ${isCancelled ? 'text-muted-foreground line-through' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                {isCancelled ? 'R$ 0,00' : formatCurrency(order.total_amount)}
                              </div>
                              {isCancelled && (
                                <p className="text-xs text-destructive mt-1">Pedido cancelado</p>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Resumo da seleção */}
                  {selectedOrderIds.length > 0 && (
                    <div className="mt-6 p-4 bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-950/30 dark:to-teal-950/30 rounded-xl border border-emerald-200 dark:border-emerald-800">
                      <div className="flex items-center justify-between mb-3">
                        <span className="font-medium text-emerald-800 dark:text-emerald-300">
                          {selectedOrderIds.length} pedido(s) selecionado(s)
                        </span>
                        <span className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                          {formatCurrency(combinedSubtotal)}
                        </span>
                      </div>
                      <Button 
                        className="w-full bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white font-semibold py-3 shadow-lg shadow-emerald-500/25"
                        onClick={proceedToCheckout}
                      >
                        <CreditCard className="h-5 w-5 mr-2" />
                        Continuar para Finalizar
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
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
                        <div className="w-12 h-12 rounded-full bg-green-500 flex items-center justify-center">
                          <Gift className="w-6 h-6 text-white" />
                        </div>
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
                        <Gift className="w-5 h-5 text-purple-600" />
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
                  <div>
                    <h4 className="font-medium mb-4 flex items-center gap-2">
                      <Truck className="h-4 w-4 text-indigo-600" />
                      Opções de Frete *
                    </h4>
                    {!selectedShipping && (
                      <p className="text-xs text-red-500 mb-2">Selecione uma opção de frete para continuar</p>
                    )}
                    <div className="space-y-2">
                      {shippingOptions.map((option) => {
                        const isSelected = selectedShipping === option.id;
                        const price = parseFloat(option.custom_price || option.price);
                        const isFree = !price;
                        return (
                          <div
                            key={option.id}
                            onClick={() => handleShippingChange(option.id)}
                            className={`flex items-start gap-3 p-3 sm:p-4 border-2 rounded-lg cursor-pointer transition-all ${
                              isSelected
                                ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/20'
                                : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                            }`}
                          >
                            <input
                              type="radio"
                              id={option.id}
                              name="frete"
                              value={option.id}
                              checked={isSelected}
                              onChange={(e) => handleShippingChange(e.target.value)}
                              className="w-4 h-4 mt-1 shrink-0 accent-indigo-600"
                            />
                            <label htmlFor={option.id} className="flex-1 min-w-0 cursor-pointer">
                              <span className="block font-medium leading-snug break-words">{option.name}</span>
                              <p className="mt-1 text-sm text-muted-foreground leading-relaxed break-words">
                                {option.id !== 'retirada' && !String(option.id).startsWith('custom_') && option.company && option.company !== 'Envio'
                                  ? `${option.company} · `
                                  : ''}
                                {formatDeliveryTime(option.delivery_time, option.company, option.id)}
                              </p>
                            </label>
                            <span className={`shrink-0 self-start font-bold whitespace-nowrap ${isFree ? 'text-emerald-600' : ''}`}>
                              {isFree ? 'Grátis' : formatCurrency(price)}
                            </span>
                          </div>

                        );
                      })}
                    </div>
                  </div>

                  {activePaymentProvider !== 'infinitepay' && (
                    <>
                      <Separator />

                      {/* Forma de Pagamento */}
                      <div className="p-4 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-lg">
                        <h4 className="font-medium mb-3 flex items-center gap-2">
                          <CreditCard className="h-4 w-4 text-blue-600" />
                          Forma de Pagamento
                        </h4>
                        <div className="space-y-2">
                          {acceptPix && (
                            <div 
                              className={`flex items-center justify-between p-3 border-2 rounded-lg cursor-pointer transition-all ${
                                paymentMethod === 'pix' 
                                  ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/20' 
                                  : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                              }`}
                              onClick={() => setPaymentMethod('pix')}
                            >
                              <div className="flex items-center gap-3">
                                <input type="radio" checked={paymentMethod === 'pix'} onChange={() => setPaymentMethod('pix')} className="w-4 h-4" />
                                <div>
                                  <span className="font-medium">PIX</span>
                                  {pixDiscountLoading ? (
                                    <Badge variant="secondary" className="ml-2 text-xs">Carregando…</Badge>
                                  ) : effectivePixPercent > 0 ? (
                                    <Badge className="ml-2 bg-emerald-500 text-white text-xs">{effectivePixPercent}% OFF</Badge>
                                  ) : null}
                                </div>
                              </div>
                              {currentPixDiscount > 0 && (
                                <span className="text-emerald-600 font-semibold text-sm">- {formatCurrency(currentPixDiscount)}</span>
                              )}
                            </div>
                          )}
                          {acceptCard && (
                            <div 
                              className={`flex items-center justify-between p-3 border-2 rounded-lg cursor-pointer transition-all ${
                                paymentMethod === 'card' 
                                  ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/20' 
                                  : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                              }`}
                              onClick={() => setPaymentMethod('card')}
                            >
                              <div className="flex items-center gap-3">
                                <input type="radio" checked={paymentMethod === 'card'} onChange={() => setPaymentMethod('card')} className="w-4 h-4" />
                                <span className="font-medium">Cartão de Crédito</span>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                  {showPayOnPickup && (
                    <>
                      <Separator />
                      <div className="p-4 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg">
                        <h4 className="font-medium mb-3 flex items-center gap-2">
                          <Store className="h-4 w-4 text-amber-600" />
                          Pagamento na loja
                        </h4>
                        <div
                          className={`flex items-center justify-between p-3 border-2 rounded-lg cursor-pointer transition-all ${
                            paymentMethod === 'pay_on_pickup'
                              ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
                              : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                          }`}
                          onClick={() => setPaymentMethod((m) => (m === 'pay_on_pickup' ? (acceptPix ? 'pix' : 'card') : 'pay_on_pickup'))}
                        >
                          <div className="flex items-center gap-3">
                            <input
                              type="checkbox"
                              checked={paymentMethod === 'pay_on_pickup'}
                              onChange={() => setPaymentMethod((m) => (m === 'pay_on_pickup' ? (acceptPix ? 'pix' : 'card') : 'pay_on_pickup'))}
                              onClick={(e) => e.stopPropagation()}
                              className="w-4 h-4"
                              aria-label="Pagar na retirada"
                            />
                            <div>
                              <span className="font-medium">Pagar na Retirada</span>
                              <p className="text-xs text-muted-foreground">Você paga na loja na hora de retirar o pedido.</p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </>
                  )}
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
                  <div className="space-y-3">
                    <div className="flex justify-between items-center">
                      <span className="text-muted-foreground">Subtotal ({allSelectedItems.length} itens):</span>
                      <span>{formatCurrency(combinedSubtotal)}</span>
                    </div>

                    {pixDiscountLoading && paymentMethod === 'pix' ? (
                      <div className="flex justify-between items-center text-emerald-600/70">
                        <span>Desconto PIX:</span>
                        <span className="inline-flex items-center gap-1 text-xs">
                          <Loader2 className="h-3 w-3 animate-spin" /> calculando…
                        </span>
                      </div>
                    ) : currentPixDiscount > 0 ? (
                      <div className="flex justify-between items-center text-emerald-600">
                        <span>Desconto PIX ({effectivePixPercent}%):</span>
                        <span>- {formatCurrency(currentPixDiscount)}</span>
                      </div>
                    ) : null}
                    
                    {selectedShipping !== 'retirada' && (
                      <div className="flex justify-between items-center">
                        <span className="text-muted-foreground">Frete:</span>
                        <span>{formatCurrency(parseFloat(shippingOptions.find(opt => opt.id === selectedShipping)?.custom_price || '0'))}</span>
                      </div>
                    )}
                    
                    {couponDiscount > 0 && (
                      <div className="flex justify-between items-center text-green-600">
                        <span>Desconto Cupom:</span>
                        <span>- {formatCurrency(couponDiscount)}</span>
                      </div>
                    )}

                    {bogoDiscount > 0 && (
                      <div className="space-y-1">
                        {bogo.lines.map((l, i) => (
                          <div key={i} className="flex justify-between items-center text-purple-600">
                            <span className="flex items-center gap-1">
                              <Gift className="h-4 w-4" /> {l.name}:
                            </span>
                            <span>- {formatCurrency(l.discount)}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <Separator />
                    
                    <div className="flex justify-between items-center text-xl font-bold">
                      <span>Total:</span>
                      <span className="text-green-600 inline-flex items-center gap-2">
                        {resumoCarregando && !resumoValido && <Loader2 className="h-4 w-4 animate-spin" />}
                        {formatCurrency(totalNaTela)}
                      </span>
                    </div>
                  </div>

                  {paymentError && (
                    <Alert variant="destructive">
                      <AlertTriangle className="h-4 w-4" />
                      <AlertDescription>{paymentError}</AlertDescription>
                    </Alert>
                  )}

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
        <Card className="overflow-hidden border-0 shadow-xl shadow-slate-200/50 dark:shadow-slate-900/50 bg-white dark:bg-slate-800/50 backdrop-blur-sm">
          <CardHeader className="bg-gradient-to-r from-blue-500/10 to-indigo-500/10 border-b border-slate-100 dark:border-slate-700/50 pb-5">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <History className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <CardTitle className={`text-lg ${isAmarTheme ? 'text-pink-500' : ''}`}>Histórico de Pedidos</CardTitle>
                <CardDescription className={`mt-1 ${isAmarTheme ? 'text-pink-500' : ''}`}>Visualize pedidos já finalizados</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-6 space-y-4">
            <div className="flex gap-3">
              <div className="relative flex-1">
                <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="(31) 99999-9999"
                  value={historyPhone}
                  onChange={(e) => handlePhoneChange(e.target.value, setHistoryPhone)}
                  onKeyPress={(e) => e.key === 'Enter' && searchPaidOrdersHistory()}
                  className="pl-10 h-12 text-base border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <Button 
                onClick={searchPaidOrdersHistory} 
                disabled={loadingHistory} 
                className="h-12 px-6 bg-gradient-to-r from-blue-500 to-indigo-500 hover:from-blue-600 hover:to-indigo-600 text-white shadow-lg shadow-blue-500/25 transition-all duration-200"
              >
                {loadingHistory ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />}
                <span className="ml-2 font-medium">Buscar</span>
              </Button>
            </div>

            {historySearched && (
              loadingHistory ? (
                <div className="flex flex-col items-center justify-center py-10">
                  <Loader2 className="h-8 w-8 animate-spin text-blue-500 mb-3" />
                  <p className="text-muted-foreground">Buscando histórico...</p>
                </div>
              ) : paidOrders.length === 0 ? (
                <div className="text-center py-10 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                  <History className="h-12 w-12 mx-auto text-slate-300 dark:text-slate-600 mb-3" />
                  <p className="text-muted-foreground font-medium">Nenhum pedido encontrado</p>
                  <p className="text-sm text-muted-foreground/70 mt-1">Não há pedidos pagos para este telefone</p>
                </div>
              ) : (
                <div className="space-y-4 mt-4">
                  {paidOrders.map((order) => (
                    <div key={order.id} className="group bg-gradient-to-r from-slate-50 to-slate-100/50 dark:from-slate-800 dark:to-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-5 hover:shadow-lg hover:border-blue-200 dark:hover:border-blue-800 transition-all duration-200">
                      <div className="flex justify-between items-start">
                        <div className="space-y-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge variant="secondary" className="bg-slate-200 dark:bg-slate-700 font-medium">
                              Pedido #{order.id}
                            </Badge>
                            {(() => {
                              const hasTracking = !!(order.melhor_envio_tracking_code && order.melhor_envio_tracking_code.trim());
                              if (order.is_cancelled) {
                                return <Badge className="bg-gradient-to-r from-red-500 to-rose-500 text-white border-0">✕ Cancelado</Badge>;
                              }
                              if (order.is_paid && (order.order_status === 'enviado' || hasTracking)) {
                                return <Badge className="bg-gradient-to-r from-blue-500 to-indigo-500 text-white border-0">🚚 Enviado</Badge>;
                              }
                              if (order.is_paid && order.order_status === 'em_separacao') {
                                return <Badge className="bg-gradient-to-r from-amber-500 to-yellow-500 text-white border-0">📦 Em Separação</Badge>;
                              }
                              if (order.is_paid && order.order_status === 'envio_pendente') {
                                return <Badge className="bg-gradient-to-r from-orange-500 to-amber-500 text-white border-0">⏱ Envio Pendente</Badge>;
                              }
                              if (order.is_paid && order.order_status === 'liberado_retirada') {
                                return <Badge className="bg-gradient-to-r from-indigo-500 to-violet-500 text-white border-0">🏬 Liberado p/ Retirada</Badge>;
                              }
                              if (isPickupAwaitingPayment(order)) {
                                return <Badge className="bg-[#fef9c3] text-[#dc2626] ring-2 ring-[#eab308] hover:bg-[#fef9c3] border-0">✓ Pago</Badge>;
                              }
                              if (order.is_paid) {
                                return <Badge className="bg-gradient-to-r from-green-500 to-emerald-500 text-white border-0">✓ Pago</Badge>;
                              }
                              return <Badge className="bg-gradient-to-r from-amber-500 to-orange-500 text-white border-0">⏳ Pendente</Badge>;
                            })()}
                          </div>
                          <p className="text-sm text-muted-foreground">
                            {formatBrasiliaDateLong(order.event_date)} • {order.event_type}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {order.items.length} {order.items.length === 1 ? 'produto' : 'produtos'}
                          </p>
                          {isPickupAwaitingPayment(order) && (
                            <p className="text-sm font-medium text-amber-700 dark:text-amber-400">
                              Pagar na retirada: o pagamento deverá ser concluído na loja.
                            </p>
                          )}
                          {order.melhor_envio_tracking_code && (
                            <div className="flex items-center gap-2 flex-wrap pt-1">
                              <Badge variant="outline" className="bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-mono text-xs">
                                📦 Rastreio: {order.melhor_envio_tracking_code}
                              </Badge>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2 text-xs"
                                onClick={() => {
                                  navigator.clipboard?.writeText(order.melhor_envio_tracking_code || '');
                                  toast({ title: 'Código copiado!' });
                                }}
                              >
                                Copiar
                              </Button>
                            </div>
                          )}
                        </div>
                        <div className="text-right space-y-2">
                          <div className="text-xl font-bold text-green-600 dark:text-green-400">
                            {formatCurrency(order.total_amount)}
                          </div>
                          <Button 
                            variant="outline" 
                            size="sm"
                            className="border-slate-200 dark:border-slate-600 hover:bg-blue-50 dark:hover:bg-blue-900/20"
                            onClick={() => setSelectedHistoryOrder(
                              selectedHistoryOrder?.id === order.id ? null : order
                            )}
                          >
                            <Eye className="h-4 w-4 mr-1.5" />
                            {selectedHistoryOrder?.id === order.id ? 'Ocultar' : 'Detalhes'}
                          </Button>
                        </div>
                      </div>
                      
                      {/* Detalhes expandidos */}
                      {selectedHistoryOrder?.id === order.id && (
                        <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-700 space-y-3 animate-fade-in">
                          {order.items.map((item) => (
                            <div key={item.id} className="flex items-center justify-between p-4 bg-white dark:bg-slate-900/50 rounded-xl border border-slate-100 dark:border-slate-700">
                              <div className="flex items-center gap-4">
                                {item.image_url && (
                                  <ZoomableImage src={item.image_url} alt={item.product_name} className="h-14 w-14" containerClassName="h-14 w-14 rounded-lg shadow-sm" />
                                )}
                                <div>
                                  <p className="font-semibold">{item.product_name}</p>
                                  <p className="text-sm text-muted-foreground">
                                    {item.product_code} • Quantidade: {item.qty}
                                    {(item.color || item.size) && (
                                      <> • {item.color && `Cor: ${item.color}`}{item.color && item.size && ' | '}{item.size && `Tam: ${item.size}`}</>
                                    )}
                                  </p>
                                </div>
                              </div>
                              <span className="font-bold text-lg">{formatCurrency(item.unit_price * item.qty)}</span>
                            </div>
                          ))}
                          <div className="flex justify-end pt-3">
                            <div className="bg-green-50 dark:bg-green-900/20 px-5 py-3 rounded-xl border border-green-200 dark:border-green-800">
                              <span className="text-sm text-green-600 dark:text-green-400 mr-2">Total pago:</span>
                              <span className="font-bold text-xl text-green-700 dark:text-green-300">{formatCurrency(order.total_amount)}</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )
            )}
          </CardContent>
        </Card>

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
