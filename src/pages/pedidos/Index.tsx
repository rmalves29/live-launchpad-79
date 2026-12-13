/**
 * Tela "Pedidos" (rota /pedidos, src/App.tsx, liberada pela função "pedidos" da empresa).
 * Numa página só: botões de ação em massa (imprimir, térmica, marcar impresso, cancelar, excluir, exportar
 * CSV/Excel de produtos), filtros (busca por cliente/nº, busca por produto, status de pagamento/logística,
 * tipo de evento, impressão, período), cards de totais e a lista paginada de pedidos com marcar pago,
 * cancelar/reativar, observação, rastreio e ver/editar pedido.
 * Banco (via supabaseTenant, já filtrado pela empresa): `orders`, `customers`, `cart_items`/`products`,
 * entre outras consultadas mais abaixo. Confirmação de pagamento "de verdade" chega pelos webhooks dos gateways;
 * aqui o "marcar como pago" é a baixa manual feita pela loja.
 */

// ===== Seção: Imports =====
import { useState, useEffect, useRef } from 'react';
import { useDebounce } from '@/hooks/useDebounce';
import type { DateRange } from 'react-day-picker';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { useConfirmDialog } from '@/hooks/useConfirmDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Loader2, CalendarIcon, Eye, Filter, Download, Printer, Check, FileText, Save, Edit, Trash2, MessageCircle, Send, ArrowLeft, BarChart3, DollarSign, Clock, Package, Search, Truck, RefreshCw, Ban, RotateCcw, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import { format, startOfWeek, endOfWeek, startOfMonth, endOfMonth, startOfYear, endOfYear } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { cn, formatCurrency } from '@/lib/utils';
import { formatPaymentMethodWithInstallments } from '@/lib/payment-method-utils';
import { formatBrasiliaDate, formatBrasiliaDateTime, getBrasiliaDateTimeISO, getBrasiliaDateISO } from '@/lib/date-utils';
import { EditOrderDialog } from '@/components/EditOrderDialog';
import { ViewOrderDialog } from '@/components/ViewOrderDialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useAuth } from '@/hooks/useAuth';
import { formatPhoneForDisplay, normalizeForStorage, normalizeForSending } from '@/lib/phone-utils';
import { printMultipleThermalReceipts } from '@/components/ThermalReceipt';
import * as XLSX from 'xlsx';

// ===== Seção: Ajudantes fora do componente =====
// "Pagar na retirada": o cliente confirmou o pedido, mas o pagamento só acontece na loja.
// Fica como alerta (amarelo, "Pago" em vermelho) até o dono marcar o pedido como pago.
const isPickupAwaitingPayment = (o: { is_paid?: boolean; is_cancelled?: boolean; payment_method?: string | null }) =>
  !o.is_paid && !o.is_cancelled && o.payment_method === 'pay_on_pickup';
const PICKUP_ALERT_BADGE = 'bg-[#fef9c3] text-[#dc2626] ring-2 ring-[#eab308] hover:bg-[#fef9c3]';

// Nome inválido = vazio ou só números (CEP/telefone salvos por engano no campo nome)
const isInvalidCustomerName = (n?: string | null) => !n || !n.trim() || /^[\d\s\-.\/()+]+$/.test(n.trim());
/** Nome do cliente para mostrar: o do cadastro, senão o do pedido; se os dois forem inválidos, devolve ''. */
const displayCustomerName = (order: { customer_name?: string | null; customer?: { name?: string | null } | null }) => {
  if (!isInvalidCustomerName(order.customer?.name)) return order.customer!.name as string;
  if (!isInvalidCustomerName(order.customer_name)) return order.customer_name as string;
  return '';
};

  /** Pedido como a tela usa: colunas de `orders` + cadastro do cliente (`customer`) + itens do carrinho (`cart_items`). */
  interface Order {
    id: number;
    tenant_order_number?: number;
    customer_phone: string;
    event_type: string;
    event_date: string;
    total_amount: number;
    is_paid: boolean;
    paid_at?: string | null;
    is_cancelled?: boolean;
    payment_method?: string | null;
    payment_link?: string;
    created_at: string;
    cart_id?: number;
    printed?: boolean;
    observation?: string;
    item_added_message_sent?: boolean;
    payment_confirmation_sent?: boolean;
    item_added_delivered?: boolean;
    payment_confirmation_delivered?: boolean;
    tenant_id: string;
    unique_order_id?: string;
    melhor_envio_tracking_code?: string;
    order_status?: 'em_separacao' | 'envio_pendente' | 'enviado' | 'liberado_retirada' | null;
    customer_name?: string;
    bling_order_id?: number;
    bagy_order_id?: number | null;
    source?: string | null;
    customer?: {
      name?: string;
      cpf?: string;
      street?: string;
      number?: string;
      complement?: string;
      neighborhood?: string;
      city?: string;
      state?: string;
      cep?: string;
      instagram?: string;
      bling_contact_id?: number;
    };
    cart_items?: {
      id: number;
      qty: number;
      unit_price: number;
      product_name?: string;
      product_code?: string;
      product_image_url?: string;
      product: {
        name: string;
        code: string;
        image_url?: string;
        color?: string;
        size?: string;
      } | null;
    }[];
    payment_installments?: number | null;
  }

  // Texto exibido do tipo de evento: pedidos da live (LIVE ou INSTAGRAM_LIVE) aparecem só como "Live".
  // O valor guardado no banco NAO muda (relatorios e filtros continuam usando INSTAGRAM_LIVE).
  const eventLabel = (v: string | null | undefined) => (['LIVE', 'INSTAGRAM_LIVE'].includes(String(v || '').toUpperCase()) ? 'Live' : (v as string));

  // ===== Seção: Componente principal =====
  /** Tela de pedidos (dashboard + gerenciamento). */
  const Pedidos = () => {
    const { toast } = useToast();
    const { confirm, confirmDialogElement } = useConfirmDialog();
    const { profile } = useAuth();
    // ----- Estado: lista, filtros, seleção, edição e diálogos -----
    const [orders, setOrders] = useState<Order[]>([]);
    // telefone -> id do 1º pedido pago da cliente (null = ainda não carregou; sem a info, nenhuma tag aparece)
    const [firstPaidByPhone, setFirstPaidByPhone] = useState<Record<string, number> | null>(null);
    const [loading, setLoading] = useState(true);
    const [filterPaid, setFilterPaid] = useState<string>('all'); // 'all' | 'paid' | 'unpaid' | 'cancelled'
    const [filterEventType, setFilterEventType] = useState<string>('all');
    const [filterDate, setFilterDate] = useState<DateRange | undefined>();
    const [filterPrinted, setFilterPrinted] = useState<string>('all'); // 'all' | 'not_printed' | 'printed'
    
    const [processingIds, setProcessingIds] = useState<Set<number>>(new Set());
    const [selectedOrders, setSelectedOrders] = useState<Set<number>>(new Set());
    const [editingObservation, setEditingObservation] = useState<number | null>(null);
    const [observationText, setObservationText] = useState('');
    const [editingOrder, setEditingOrder] = useState<Order | null>(null);
    const [editOrderOpen, setEditOrderOpen] = useState(false);
    const [viewingOrder, setViewingOrder] = useState<Order | null>(null);
    const [viewOrderOpen, setViewOrderOpen] = useState(false);
    // ATENÇÃO: activeView/setActiveView não são usados em nenhum outro lugar do arquivo (sobra de versão antiga).
    const [activeView, setActiveView] = useState<'dashboard' | 'management'>('dashboard');
    const [searchTerm, setSearchTerm] = useState('');
    const debouncedSearchTerm = useDebounce(searchTerm, 300);
    const [productSearchTerm, setProductSearchTerm] = useState('');
    const debouncedProductSearch = useDebounce(productSearchTerm, 300);

    /** Garante que o pedido tenha os itens do carrinho carregados (busca em `cart_items` se faltar); em erro devolve o pedido como veio. */
    const ensureOrderCartItems = async (order: Order): Promise<Order> => {
      if (!order?.cart_id) return order;
      if (order.cart_items && order.cart_items.length > 0) return order;

      try {
        // Para super_admin (ou cenários multi-tenant), buscamos os itens do carrinho
        // usando o client raw, mas filtrando explicitamente pelo tenant do pedido.
        const { data, error } = await supabaseTenant.raw
          .from('cart_items')
          .select(`
            id,
            cart_id,
            qty,
            unit_price,
            product_name,
            product_code,
            product_image_url,
            product:products!cart_items_product_id_fkey (
              name,
              code,
              image_url,
              color,
              size,
              location
            )
          `)
          .eq('cart_id', order.cart_id)
          .eq('tenant_id', order.tenant_id);

        if (error) throw error;

        return {
          ...order,
          cart_items: (data as any[]) || [],
        };
      } catch (e) {
        console.warn('Falha ao carregar itens do pedido para visualização:', {
          orderId: order.id,
          cartId: order.cart_id,
          tenantId: order.tenant_id,
          error: e,
        });
        return order;
      }
    };
    
    // Estado para edição de rastreio
    const [editingTracking, setEditingTracking] = useState<number | null>(null);
    const [trackingText, setTrackingText] = useState('');
    const [savingTracking, setSavingTracking] = useState<number | null>(null);
    
    // Estado para diálogo de confirmação de pagamento
    const [paymentConfirmDialog, setPaymentConfirmDialog] = useState<{
      open: boolean;
      orderId: number | null;
    }>({ open: false, orderId: null });

    // ATENÇÃO: estes filtros só são lidos pela sendBroadcastMessage, que não é chamada (não há tela para eles).
    // Filtros específicos para Mensagem em Massa
    const [broadcastPaid, setBroadcastPaid] = useState<'all' | 'paid' | 'unpaid'>('all');
    const [broadcastDateMode, setBroadcastDateMode] = useState<'all' | 'specific'>('all');
    const [broadcastDate, setBroadcastDate] = useState<Date | undefined>(undefined);
    
    // ----- Estado: paginação e busca por produto -----
    // Paginação
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage, setItemsPerPage] = useState(25);

    // Busca por produto: ids dos carrinhos que têm o produto procurado (null = sem busca/ainda carregando)
    const [productMatchCartIds, setProductMatchCartIds] = useState<Set<number> | null>(null);
    // Busca por produto: acha os carrinhos com o nome/código procurado (até 20.000 itens) para filtrar a lista
    useEffect(() => {
      const term = debouncedProductSearch.trim();
      if (!term) { setProductMatchCartIds(null); return; }
      let alive = true;
      (async () => {
        try {
          const safe = term.replace(/[%,()*]/g, ' ');
          let q = supabaseTenant.raw.from('cart_items').select('cart_id');
          const tid = supabaseTenant.getTenantId();
          if (tid) q = q.eq('tenant_id', tid);
          const { data } = await q.or(`product_name.ilike.%${safe}%,product_code.ilike.%${safe}%`).limit(20000);
          if (alive) setProductMatchCartIds(new Set((data || []).map((r: any) => Number(r.cart_id))));
        } catch {
          if (alive) setProductMatchCartIds(null);
        }
      })();
      return () => { alive = false; };
    }, [debouncedProductSearch]);

    // ===== Seção: Carregar pedidos =====
    // Contador de carregamentos (descarta respostas atrasadas) e indicador de "restante ainda carregando" (totais parciais)
    const loadSeqRef = useRef(0);
    const [loadingRest, setLoadingRest] = useState(false);

    /**
     * Carrega TODOS os pedidos que batem com os filtros (pago/status, evento, data, impresso) em duas etapas
     * (100 primeiros já aparecem; o resto vem em páginas de 1000 em paralelo), junta o cadastro dos clientes e
     * depois descobre o 1º pedido pago de cada cliente (tag "1ª Compra", RPC first_paid_order_by_phone).
     * Respostas de um carregamento antigo (filtro mudou no meio) são descartadas.
     */
    const loadOrders = async () => {
      const perfStart = performance.now();
      const perf: Record<string, number> = {};
      const mySeq = loadSeqRef.current + 1; // o número deste carregamento (a etapa 1 incrementa o contador)
      const seqAtEnd = () => loadSeqRef.current === mySeq;
      try {
        setLoading(true);
        setLoadingRest(false);
        
        // 1. Buscar pedidos com filtros aplicados (paginado — sem limite fixo que
        //    corta os resultados e distorce as somas/contagens exibidas na tela)
        // withCount: a contagem exata só funciona se pedida no PRIMEIRO select (from().select(cols, { count })).
        // Chamar .select('*', { count }) de novo depois dos filtros ignora o count, e a tela parava nos 1.000 primeiros.
        /** Monta a consulta de `orders` com os filtros da tela (withCount = pedir a contagem exata). */
        const buildOrdersQuery = (withCount = false) => {
          let query = supabaseTenant
            .from('orders')
            .select('*', withCount ? { count: 'exact' } : undefined)
            .order('created_at', { ascending: false });

          // Filtro de pagamento / etapa de logística (order_status)
          if (filterPaid === 'paid') {
            // "Pagos" = todo pedido pago e não cancelado, independente da etapa
            // de logística (order_status). Antes exigia order_status vazio, o
            // que fazia pedidos pagos "sumirem" do filtro assim que avançavam
            // para Em Separação/Enviado/etc.
            query = query.eq('is_paid', true).eq('is_cancelled', false);
          } else if (filterPaid === 'unpaid') {
            query = query.eq('is_paid', false).eq('is_cancelled', false);
          } else if (filterPaid === 'cancelled') {
            query = query.eq('is_cancelled', true);
          } else if (filterPaid === 'em_separacao') {
            query = query.eq('is_paid', true).eq('is_cancelled', false).eq('order_status', 'em_separacao');
          } else if (filterPaid === 'envio_pendente') {
            query = query.eq('is_paid', true).eq('is_cancelled', false).eq('order_status', 'envio_pendente');
          } else if (filterPaid === 'enviado') {
            query = query.eq('is_paid', true).eq('is_cancelled', false).eq('order_status', 'enviado');
          } else if (filterPaid === 'liberado_retirada') {
            query = query.eq('is_paid', true).eq('is_cancelled', false).eq('order_status', 'liberado_retirada');
          }

          if (filterEventType && filterEventType !== 'all') {
            // "LIVE" no filtro inclui os pedidos da Loja da Live, que ficam guardados como INSTAGRAM_LIVE
            query = filterEventType === 'LIVE' ? query.in('event_type', ['LIVE', 'INSTAGRAM_LIVE']) : query.eq('event_type', filterEventType);
          }

          // Filtro por data do evento (um dia ou intervalo)
          if (filterDate?.from) {
            const fromStr = format(filterDate.from, 'yyyy-MM-dd');
            if (filterDate.to) {
              const toStr = format(filterDate.to, 'yyyy-MM-dd');
              query = query.gte('event_date', fromStr).lte('event_date', toStr);
            } else {
              query = query.eq('event_date', fromStr);
            }
          }

          // Filtro impresso / não impresso
          if (filterPrinted === 'not_printed') {
            query = query.or('printed.is.null,printed.eq.false');
          } else if (filterPrinted === 'printed') {
            query = query.eq('printed', true);
          }

          return query;
        };

        // Carregamento em DUAS etapas para a tela aparecer logo:
        //  1) uma fatia pequena (os 100 pedidos mais recentes, com contagem exata) + os clientes deles → a lista já aparece;
        //  2) o restante em páginas paralelas (totais e busca precisam de todos) → a lista e os totais se completam.
        const FIRST_PAGE_SIZE = 100;
        const ORDERS_PAGE_SIZE = 1000;
        const ORDERS_HARD_CAP = 50000; // segurança contra loop infinito
        const seq = ++loadSeqRef.current;
        const stale = () => seq !== loadSeqRef.current; // outro carregamento começou (filtro mudou): descarta este

        // Clientes em lotes pequenos e em paralelo (uma lista gigante no endereço da consulta deixa tudo lento).
        // Os itens do carrinho NÃO são carregados para todos os pedidos: abrir, imprimir e buscar por produto buscam só o que precisam.
        const customerMap = new Map<string, any>();
        const askedPhones = new Set<string>();
        /** Busca o cadastro (`customers`) dos telefones ainda não buscados, em lotes de 150 em paralelo (telefone como está e normalizado). */
        const loadCustomersFor = async (rows: any[]) => {
          const phones = [...new Set(rows.map(o => o.customer_phone))];
          const wanted = [...new Set([...phones, ...phones.map(ph => normalizeForStorage(ph))])]
            .filter(ph => ph && !askedPhones.has(ph)) as string[];
          wanted.forEach(ph => askedPhones.add(ph));
          const CUSTOMER_CHUNK = 150;
          const chunks: string[][] = [];
          for (let i = 0; i < wanted.length; i += CUSTOMER_CHUNK) chunks.push(wanted.slice(i, i + CUSTOMER_CHUNK));
          const pages = await Promise.all(
            chunks.map(chunk =>
              supabaseTenant
                .from('customers')
                .select('phone, name, cpf, street, number, complement, neighborhood, city, state, cep, instagram, bling_contact_id')
                .in('phone', chunk)
            )
          );
          pages.flatMap(r => ((r as any).data as any[]) || []).forEach(c => {
            customerMap.set(c.phone, c);
            customerMap.set(normalizeForStorage(c.phone), c);
          });
        };
        /** Junta em cada pedido o cadastro do cliente; itens do carrinho ficam vazios (carregados sob demanda). */
        const withDetails = (rows: any[]) => rows.map(order => ({
          ...order,
          customer: customerMap.get(order.customer_phone) || customerMap.get(normalizeForStorage(order.customer_phone)) || undefined,
          cart_items: [] as any[],
        }));

        // Etapa 1
        const { data: firstOrdersPage, count: ordersTotalCount, error: firstOrdersError } = await buildOrdersQuery(true)
          .range(0, FIRST_PAGE_SIZE - 1);
        if (firstOrdersError) throw firstOrdersError;
        let orderData: any[] = firstOrdersPage || [];
        if (orderData.length === 0) {
          if (!stale()) setOrders([]);
          return;
        }
        const ordersTotal = Math.min(ordersTotalCount ?? orderData.length, ORDERS_HARD_CAP);
        const hasMore = ordersTotalCount != null ? ordersTotal > FIRST_PAGE_SIZE : orderData.length >= FIRST_PAGE_SIZE;
        // A lista aparece JÁ com os pedidos (o nome vem do próprio pedido); os dados do cadastro (Instagram, CPF, endereço)
        // entram assim que a consulta de clientes responder, sem segurar a tela.
        let currentRows = orderData;
        setOrders(withDetails(currentRows));
        setLoading(false);
        perf.listaVisivel = Math.round(performance.now() - perfStart);
        if (hasMore) setLoadingRest(true);
        const firstCustomers = loadCustomersFor(orderData).then(() => {
          if (!stale()) setOrders(withDetails(currentRows));
          perf.clientesDaPrimeiraFatia = Math.round(performance.now() - perfStart);
        });

        // Etapa 2
        if (hasMore) {
          if (ordersTotalCount != null) {
            const offsets: number[] = [];
            for (let off = FIRST_PAGE_SIZE; off < ordersTotal; off += ORDERS_PAGE_SIZE) offsets.push(off);
            const pages = await Promise.all(offsets.map(off => buildOrdersQuery().range(off, off + ORDERS_PAGE_SIZE - 1)));
            for (const { data: page, error: pageError } of pages) {
              if (pageError) throw pageError;
              if (page) orderData = orderData.concat(page);
            }
          } else {
            // Sem contagem exata: pagina em sequência até esgotar (nunca mostrar totais cortados em silêncio)
            console.warn('[pedidos] contagem exata indisponível; carregando páginas até esgotar');
            let off = FIRST_PAGE_SIZE;
            while (off < ORDERS_HARD_CAP) {
              const { data: page, error: pageError } = await buildOrdersQuery().range(off, off + ORDERS_PAGE_SIZE - 1);
              if (pageError) throw pageError;
              if (!page || page.length === 0) break;
              orderData = orderData.concat(page);
              if (page.length < ORDERS_PAGE_SIZE) break;
              off += ORDERS_PAGE_SIZE;
            }
          }
          perf.todosPedidos = Math.round(performance.now() - perfStart);
          if (stale()) return;
          currentRows = orderData;
          await Promise.all([firstCustomers, loadCustomersFor(orderData)]);
          if (stale()) return;
          setOrders(withDetails(orderData));
        } else {
          await firstCustomers;
        }

        const uniquePhones = [...new Set(orderData.map(o => o.customer_phone))];
        perf.total = Math.round(performance.now() - perfStart);
        // Medição para diagnóstico de lentidão: tempos acumulados (ms) desde o início do carregamento
        console.info(`[pedidos] ${orderData.length} pedidos | ${uniquePhones.length} telefones | tempos acumulados (ms):`, JSON.stringify(perf));

        // ===== Seção: Marcar pago / cancelar / reativar =====
        // Tag "1ª Compra": descobre qual foi o 1º pedido pago de cada cliente (não bloqueia a tela)
        const tenantIdForTag = supabaseTenant.getTenantId();
        if (tenantIdForTag) {
          (supabaseTenant.raw as any)
            .rpc('first_paid_order_by_phone', { p_tenant_id: tenantIdForTag, p_phones: uniquePhones })
            .then(({ data, error: firstErr }: any) => {
              if (firstErr) { console.warn('[pedidos] 1ª compra indisponível:', firstErr.message); return; }
              const map: Record<string, number> = {};
              (data || []).forEach((r: any) => { map[r.customer_phone] = Number(r.first_order_id); });
              setFirstPaidByPhone(map);
            });
        }
      } catch (error) {
        console.error('Error loading orders:', error);
        toast({
          title: 'Erro',
          description: 'Erro ao carregar pedidos',
          variant: 'destructive'
        });
      } finally {
        if (seqAtEnd()) {
          setLoading(false);
          setLoadingRest(false);
        }
      }
    };

    useEffect(() => {
      loadOrders();
    }, [filterPaid, filterEventType, filterDate, filterPrinted]);

    /** Clique no "Pago": desmarcar grava direto (sem perguntar); marcar abre o diálogo de confirmação. */
    const togglePaidStatus = async (orderId: number, currentStatus: boolean) => {
      // Se está DESMARCANDO como pago, apenas faz o update sem confirmação
      if (currentStatus) {
        setProcessingIds(prev => new Set(prev).add(orderId));
        
        try {
          const { error } = await supabaseTenant
            .from('orders')
            .update({ is_paid: false, payment_confirmation_sent: false })
            .eq('id', orderId);

          if (error) throw error;
          
          setOrders(prev => prev.map(order => 
            order.id === orderId 
              ? { ...order, is_paid: false, payment_confirmation_sent: false }
              : order
          ));

          toast({
            title: 'Sucesso',
            description: 'Pedido desmarcado como pago'
          });
        } catch (error) {
          toast({
            title: 'Erro',
            description: 'Erro ao atualizar status',
            variant: 'destructive'
          });
        } finally {
          setProcessingIds(prev => {
            const newSet = new Set(prev);
            newSet.delete(orderId);
            return newSet;
          });
        }
        return;
      }

      // Se está MARCANDO como pago, abre diálogo de confirmação
      setPaymentConfirmDialog({ open: true, orderId });
    };

    // Confirmar marcação como pago
    /** Confirma a baixa manual: grava is_paid=true (skip_paid_message=false, para a mensagem de pago sair) e manda o pedido ao Bling em segundo plano. */
    const confirmMarkAsPaid = async () => {
      const orderId = paymentConfirmDialog.orderId;
      if (!orderId) return;
      
      setPaymentConfirmDialog({ open: false, orderId: null });
      setProcessingIds(prev => new Set(prev).add(orderId));
      
      try {
        // Buscar tenant_id do pedido
        const { data: orderData } = await supabaseTenant
          .from('orders')
          .select('tenant_id')
          .eq('id', orderId)
          .single();

        const { error } = await supabaseTenant
          .from('orders')
          .update({ is_paid: true, skip_paid_message: false })
          .eq('id', orderId);

        if (error) throw error;
        
        setOrders(prev => prev.map(order => 
          order.id === orderId 
            ? { ...order, is_paid: true }
            : order
        ));

        toast({
          title: 'Sucesso',
          description: 'Pedido marcado como pago'
        });

        // Sincronizar com Bling ERP em background
        if (orderData?.tenant_id) {
          supabase.functions.invoke('bling-sync-orders', {
            body: {
              action: 'send_order',
              order_id: orderId,
              tenant_id: orderData.tenant_id
            }
          }).then(res => {
            if (res.error) {
              console.log('Bling sync skipped or failed:', res.error);
            } else {
              console.log('✅ Pedido sincronizado com Bling');
            }
          }).catch(err => console.log('Bling sync error:', err));
        }
      } catch (error) {
        console.error('❌ Erro ao atualizar status:', error);
        toast({
          title: 'Erro',
          description: 'Erro ao atualizar status do pagamento',
          variant: 'destructive'
        });
      } finally {
        setProcessingIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(orderId);
          return newSet;
        });
      }
    };

    // ===== Seção: Mensagens, observação e rastreio =====
    /** Envia a mensagem de "pagamento confirmado" (template PAID_ORDER) chamando a função `zapi-send-paid-order`; devolve true/false. */
    // ATENÇÃO: função não é chamada em nenhum lugar deste arquivo (código sem uso).
    const sendPaidOrderMessage = async (orderId: number) => {
      try {
        // Buscar order para pegar telefone e total
        const { data: orderData, error: orderError } = await supabaseTenant
          .from('orders')
          .select('id, customer_phone, total_amount, tenant_id')
          .eq('id', orderId)
          .maybeSingle();

        if (orderError || !orderData) {
          console.error('Erro ao buscar pedido para envio:', orderError);
          return false;
        }

        const payload = {
          tenant_id: orderData.tenant_id,
          order_id: orderData.id,
          customer_phone: orderData.customer_phone,
          total: Number(orderData.total_amount || 0)
        };

        // Invocar edge function que envia o template PAID_ORDER
        const res = await supabase.functions.invoke('zapi-send-paid-order', { body: payload });
        if (res.error) {
          console.error('Erro na edge function zapi-send-paid-order:', res.error);
          return false;
        }

        // Sucesso
        return true;
      } catch (error) {
        console.error('Erro ao enviar mensagem de pagamento:', error);
        return false;
      }
    };

    /** Salva a observação digitada no pedido (`orders.observation`). */
    const saveObservation = async (orderId: number) => {
      try {
        const { error } = await supabaseTenant
          .from('orders')
          .update({ observation: observationText })
          .eq('id', orderId);

        if (error) throw error;

        setOrders(prev => prev.map(order => 
          order.id === orderId 
            ? { ...order, observation: observationText }
            : order
        ));

        setEditingObservation(null);
        setObservationText('');

        toast({
          title: 'Sucesso',
          description: 'Observação salva com sucesso'
        });
      } catch (error) {
        toast({
          title: 'Erro',
          description: 'Erro ao salvar observação',
          variant: 'destructive'
        });
      }
    };

    /** Salva o código de rastreio e marca o pedido como "enviado"; o gatilho do banco trg_send_tracking_whatsapp manda o WhatsApp. */
    const saveTrackingCode = async (orderId: number) => {
      if (!trackingText.trim()) {
        toast({
          title: 'Aviso',
          description: 'Digite um código de rastreio',
          variant: 'destructive'
        });
        return;
      }

      setSavingTracking(orderId);
      
      try {
        const order = orders.find(o => o.id === orderId);
        if (!order) return;

        // Salvar código de rastreio no banco
        // O trigger trg_send_tracking_whatsapp dispara automaticamente o envio via WhatsApp
        const { error: updateError } = await supabase
          .from('orders')
          .update({
            melhor_envio_tracking_code: trackingText.trim(),
            order_status: 'enviado',
            // Código digitado manualmente = lojista marcou como enviado
            ...(!/retir/i.test(trackingText) ? { tracking_posted: true } : {}),
          } as any)
          .eq('id', orderId)
          .eq('tenant_id', order.tenant_id);

        if (updateError) {
          console.error('Erro ao salvar rastreio:', updateError);
          toast({
            title: 'Erro',
            description: `Erro ao salvar código de rastreio: ${updateError.message}`,
            variant: 'destructive'
          });
          return;
        }

        toast({
          title: 'Sucesso',
          description: 'Código de rastreio salvo! O WhatsApp será enviado automaticamente.'
        });

        // Atualizar estado local
        setOrders(prev => prev.map(o => 
          o.id === orderId 
            ? { ...o, melhor_envio_tracking_code: trackingText.trim(), order_status: 'enviado' as const }
            : o
        ));

        setEditingTracking(null);
        setTrackingText('');
      } catch (error: any) {
        console.error('Erro ao salvar rastreio:', error);
        toast({
          title: 'Erro',
          description: `Erro ao salvar código de rastreio: ${error?.message || 'Erro desconhecido'}`,
          variant: 'destructive'
        });
      } finally {
        setSavingTracking(null);
      }
    };

    // ===== Seção: Seleção e impressão =====
    /** Marca/desmarca um pedido na seleção em massa. */
    const toggleOrderSelection = (orderId: number) => {
      setSelectedOrders(prev => {
        const newSet = new Set(prev);
        if (newSet.has(orderId)) {
          newSet.delete(orderId);
        } else {
          newSet.add(orderId);
        }
        return newSet;
      });
    };

    /** Marca os pedidos selecionados como impressos (`orders.printed = true`). */
    const markOrdersAsPrinted = async () => {
      if (selectedOrders.size === 0) {
        toast({
          title: 'Aviso',
          description: 'Selecione pelo menos um pedido para marcar como impresso',
          variant: 'destructive'
        });
        return;
      }

      try {
        const { error } = await supabaseTenant
          .from('orders')
          .update({ printed: true })
          .in('id', Array.from(selectedOrders));

        if (error) throw error;

        setOrders(prev => prev.map(order => 
          selectedOrders.has(order.id) 
            ? { ...order, printed: true }
            : order
        ));

        setSelectedOrders(new Set());

        toast({
          title: 'Sucesso',
          description: `${selectedOrders.size} pedido(s) marcado(s) como impresso(s)`
        });
      } catch (error) {
        toast({
          title: 'Erro',
          description: 'Erro ao marcar pedidos como impressos',
          variant: 'destructive'
        });
      }
    };

    /** Liga/desliga a marca de "impresso" de um pedido. */
    const togglePrintedStatus = async (orderId: number, currentStatus: boolean) => {
      try {
        const { error } = await supabaseTenant
          .from('orders')
          .update({ printed: !currentStatus })
          .eq('id', orderId);

        if (error) throw error;

        setOrders(prev => prev.map(order => 
          order.id === orderId 
            ? { ...order, printed: !currentStatus }
            : order
        ));

        toast({
          title: 'Sucesso',
          description: `Pedido ${!currentStatus ? 'marcado como impresso' : 'desmarcado como impresso'}`
        });
      } catch (error) {
        toast({
          title: 'Erro',
          description: 'Erro ao alterar status de impressão',
          variant: 'destructive'
        });
      }
    };

    // ===== Seção: Cancelar / excluir =====
    // Pedido já exportado para a Bagy: devolve lá o estoque que foi abatido (uma vez só; o servidor confere).
    const restoreBagyStock = async (order: Order | undefined, deleting = false) => {
      if (!order?.bagy_order_id || !order.tenant_id || order.is_paid) return;
      try {
        const { data, error } = await supabase.functions.invoke('bagy-sync', {
          body: { action: 'restore_stock', tenant_id: order.tenant_id, order_id: order.id, deleting },
        });
        if (error || (data as any)?.success === false) {
          toast({
            title: 'Estoque da Bagy não atualizado',
            description: `Pedido #${order.tenant_order_number || order.id}: não foi possível devolver o estoque na Bagy. Use "Sincronizar estoque" na integração da Bagy.`,
            variant: 'destructive',
          });
        }
      } catch (err) {
        console.error('Erro ao devolver estoque na Bagy:', err);
      }
    };

    /** Aviso mostrado ao cancelar/excluir pedido que já foi para o Bling (o estoque de lá não volta sozinho). */
    const BLING_CANCEL_WARNING = 'Atenção: este pedido já foi enviado ao Bling. Cancele-o lá também, porque o estoque do Bling não é devolvido automaticamente.';

    /**
     * Cancela um pedido (devolve estoque via RPC restore_order_stock e na Bagy) ou reverte o cancelamento;
     * pedido pago não pode ser cancelado. Pede confirmação e grava auditoria em `audit_logs`.
     */
    const toggleCancelledStatus = async (orderId: number, currentStatus: boolean) => {
      const order = orders.find(o => o.id === orderId);

      // Não permitir cancelar pedido já pago
      if (!currentStatus && order?.is_paid) {
        toast({
          title: 'Não permitido',
          description: 'Pedidos pagos não podem ser cancelados',
          variant: 'destructive'
        });
        return;
      }

      const actionText = currentStatus ? 'reverter o cancelamento' : 'cancelar';
      const orderNumber = order?.tenant_order_number || orderId;
      const confirmed = await confirm({
        description: `Deseja ${actionText} do pedido #${orderNumber}?${!currentStatus && order?.bling_order_id ? ` ${BLING_CANCEL_WARNING}` : ''}`,
        confirmText: currentStatus ? 'Reverter' : 'Cancelar Pedido',
        variant: currentStatus ? 'default' : 'destructive',
      });

      if (!confirmed) return;

      setProcessingIds(prev => new Set(prev).add(orderId));
      
      try {
        // Se estamos CANCELANDO o pedido, devolver o estoque via função atômica
        // no banco (restore_order_stock) — trava a linha do pedido e só devolve
        // se ainda não tiver devolvido, eliminando qualquer condição de corrida
        // com uma exclusão feita logo em seguida.
        if (!currentStatus && order?.cart_id) {
          const { error: restoreError } = await supabaseTenant.rpc('restore_order_stock', { p_order_id: orderId });
          if (restoreError) {
            console.error('Erro ao devolver estoque:', restoreError);
          }
        }

        // ATENÇÃO: ao reverter o cancelamento só volta is_cancelled=false; o estoque devolvido não é reservado de novo aqui.
        const { error } = await supabaseTenant
          .from('orders')
          .update({ is_cancelled: !currentStatus })
          .eq('id', orderId);

        if (error) throw error;

        if (!currentStatus) await restoreBagyStock(order);

        // Registrar auditoria do cancelamento/reativação
        try {
          await supabaseTenant.from('audit_logs').insert({
            entity: 'order',
            entity_id: String(orderId),
            action: currentStatus ? 'cancellation_reverted' : 'cancelled',
            tenant_id: order?.tenant_id,
            meta: {
              order_number: order?.tenant_order_number || orderId,
              previous_is_cancelled: currentStatus,
              new_is_cancelled: !currentStatus,
              is_paid: order?.is_paid ?? false,
              total_amount: order?.total_amount,
              customer_phone: order?.customer_phone,
              user_id: profile?.id,
              user_email: profile?.email,
              source: 'panel_single',
            },
          });
        } catch (logErr) {
          console.error('Falha ao registrar audit_log de cancelamento:', logErr);
        }

        setOrders(prev => prev.map(order => 
          order.id === orderId 
            ? { ...order, is_cancelled: !currentStatus }
            : order
        ));

        toast({
          title: 'Sucesso',
          description: currentStatus ? 'Cancelamento revertido' : 'Pedido cancelado e estoque devolvido'
        });
      } catch (error) {
        console.error('Erro ao alterar status de cancelamento:', error);
        toast({
          title: 'Erro',
          description: 'Erro ao alterar status do pedido',
          variant: 'destructive'
        });
      } finally {
        setProcessingIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(orderId);
          return newSet;
        });
      }
    };

    /** Cancela em massa os pedidos selecionados que não estão pagos nem cancelados (devolve estoque, Bagy e grava auditoria). */
    const cancelSelectedOrders = async () => {
      if (selectedOrders.size === 0) {
        toast({
          title: 'Aviso',
          description: 'Selecione pelo menos um pedido para cancelar',
          variant: 'destructive'
        });
        return;
      }

      // Verificar se algum pedido selecionado já está pago
      const selectedOrdersList = orders.filter(o => selectedOrders.has(o.id));
      const paidOrders = selectedOrdersList.filter(o => o.is_paid && !o.is_cancelled);
      
      if (paidOrders.length > 0) {
        toast({
          title: 'Aviso',
          description: `${paidOrders.length} pedido(s) pago(s) não podem ser cancelados. Remova-os da seleção.`,
          variant: 'destructive'
        });
        return;
      }

      const cancelableOrders = selectedOrdersList.filter(o => !o.is_paid && !o.is_cancelled);
      
      if (cancelableOrders.length === 0) {
        toast({
          title: 'Aviso',
          description: 'Nenhum pedido pode ser cancelado (já cancelados ou pagos)',
          variant: 'destructive'
        });
        return;
      }

      const blingSent = cancelableOrders.filter(o => o.bling_order_id).length;
      const confirmed = await confirm({
        description: `Deseja cancelar ${cancelableOrders.length} pedido(s)? O estoque dos produtos será devolvido.${blingSent ? ` Atenção: ${blingSent} deles já foi(ram) enviado(s) ao Bling. Cancele-o(s) lá também, porque o estoque do Bling não é devolvido automaticamente.` : ''}`,
        confirmText: 'Cancelar Pedidos',
        variant: 'destructive',
      });

      if (!confirmed) return;

      try {
        // Devolver estoque de cada pedido antes de cancelar, via função atômica
        for (const orderToCancel of cancelableOrders) {
          if (orderToCancel.cart_id) {
            const { error: restoreError } = await supabaseTenant.rpc('restore_order_stock', { p_order_id: orderToCancel.id });
            if (restoreError) {
              console.error(`Erro ao devolver estoque do pedido ${orderToCancel.id}:`, restoreError);
            }
          }
        }

        const { error } = await supabaseTenant
          .from('orders')
          .update({ is_cancelled: true })
          .in('id', cancelableOrders.map(o => o.id));

        if (error) throw error;

        for (const o of cancelableOrders) await restoreBagyStock(o);

        // Registrar auditoria de cancelamento em lote
        try {
          const logRows = cancelableOrders.map(o => ({
            entity: 'order',
            entity_id: String(o.id),
            action: 'cancelled',
            tenant_id: o.tenant_id,
            meta: {
              order_number: o.tenant_order_number || o.id,
              previous_is_cancelled: false,
              new_is_cancelled: true,
              is_paid: o.is_paid ?? false,
              total_amount: o.total_amount,
              customer_phone: o.customer_phone,
              user_id: profile?.id,
              user_email: profile?.email,
              source: 'panel_bulk',
            },
          }));
          if (logRows.length > 0) {
            await supabaseTenant.from('audit_logs').insert(logRows);
          }
        } catch (logErr) {
          console.error('Falha ao registrar audit_logs de cancelamento em lote:', logErr);
        }

        setOrders(prev => prev.map(order => 
          cancelableOrders.some(o => o.id === order.id)
            ? { ...order, is_cancelled: true }
            : order
        ));

        setSelectedOrders(new Set());

        toast({
          title: 'Sucesso',
          description: `${cancelableOrders.length} pedido(s) cancelado(s) e estoque devolvido`
        });
      } catch (error) {
        console.error('Erro ao cancelar pedidos:', error);
        toast({
          title: 'Erro',
          description: 'Erro ao cancelar pedidos',
          variant: 'destructive'
        });
      }
    };

    /** Exclui os pedidos selecionados: devolve estoque (RPC e Bagy), apaga itens do carrinho, o carrinho e o pedido. */
    const deleteSelectedOrders = async () => {
      if (selectedOrders.size === 0) {
        toast({
          title: 'Aviso',
          description: 'Selecione pelo menos um pedido para deletar',
          variant: 'destructive'
        });
        return;
      }

      const blingSentDel = orders.filter(o => selectedOrders.has(o.id) && o.bling_order_id).length;
      const confirmed = await confirm({
        description: `Deseja deletar ${selectedOrders.size} pedido(s)?${blingSentDel ? ` Atenção: ${blingSentDel} deles já foi(ram) enviado(s) ao Bling. Cancele-o(s) lá também, porque o estoque do Bling não é devolvido automaticamente.` : ''}`,
        confirmText: 'Deletar',
        variant: 'destructive',
      });
      if (!confirmed) {
        return;
      }

      try {
        // Restaurar estoque e deletar cart items
        for (const orderId of selectedOrders) {
          const order = orders.find(o => o.id === orderId);
          if (order?.cart_id) {
            // restore_order_stock é atômica no banco: trava a linha do pedido e só
            // devolve estoque se ele ainda não tiver sido devolvido antes (nem pago).
            // Isso elimina qualquer condição de corrida entre cancelar e excluir,
            // não importa a sequência ou velocidade dos cliques.
            const { error: restoreError } = await supabaseTenant.rpc('restore_order_stock', { p_order_id: orderId });
            if (restoreError) {
              console.error(`[deleteOrders] Erro ao devolver estoque do pedido ${orderId}:`, restoreError);
            }
            await restoreBagyStock(order, true);

            // Deletar cart items e cart
            await supabaseTenant
              .from('cart_items')
              .delete()
              .eq('cart_id', order.cart_id);
            
            await supabaseTenant
              .from('carts')
              .delete()
              .eq('id', order.cart_id);
          }
        }

        // Delete orders
        const { error } = await supabaseTenant
          .from('orders')
          .delete()
          .in('id', Array.from(selectedOrders));

        if (error) throw error;

        // Update local state
        setOrders(prev => prev.filter(order => !selectedOrders.has(order.id)));
        setSelectedOrders(new Set());

        toast({
          title: 'Sucesso',
          description: `${selectedOrders.size} pedido(s) deletado(s) e estoque devolvido`
        });
      } catch (error) {
        console.error('Error deleting orders:', error);
        toast({
          title: 'Erro',
          description: 'Erro ao deletar pedidos',
          variant: 'destructive'
        });
      }
    };

    // ===== Seção: Relatório / impressão de pedidos =====
    /** Gera o relatório (impressão) só dos pedidos selecionados. */
    const exportSelectedOrders = async () => {
      if (selectedOrders.size === 0) {
        toast({
          title: 'Aviso',
          description: 'Selecione pelo menos um pedido para exportar',
          variant: 'destructive'
        });
        return;
      }

      const selectedOrdersData = orders.filter(order => selectedOrders.has(order.id));
      await generateOrderReport(selectedOrdersData);
    };

    /** Monta e abre o relatório de impressão dos pedidos: primeiro garante os itens do carrinho (de 1000 em 1000), depois gera o HTML de cada pedido. */
    const generateOrderReport = async (ordersToExport: Order[]) => {
      // Garantir que os pedidos têm cart_items antes de imprimir.
      // Importante para super_admin/multi-tenant: não podemos depender do filtro automático do supabaseTenant.
      try {
        const ordersNeedingItems = ordersToExport.filter(o => o.cart_id && (!o.cart_items || o.cart_items.length === 0));
        const cartIds = [...new Set(ordersNeedingItems.map(o => o.cart_id!).filter(Boolean))];

        if (cartIds.length > 0) {
          // Paginar para evitar limite de 1000 linhas do Supabase
          let allPrintCartItems: any[] = [];
          const PRINT_PAGE_SIZE = 1000;
          let printOffset = 0;
          let printHasMore = true;
          while (printHasMore) {
            const { data: cartItemsPage, error: cartItemsError } = await supabaseTenant.raw
              .from('cart_items')
              .select(`
                id,
                cart_id,
                qty,
                unit_price,
                product_name,
                product_code,
                product_image_url,
                product:products!cart_items_product_id_fkey (
                  name,
                  code,
                  image_url,
                  color,
                  size,
                  location
                )
              `)
              .in('cart_id', cartIds)
              .range(printOffset, printOffset + PRINT_PAGE_SIZE - 1);
            if (cartItemsError) throw cartItemsError;
            const page = cartItemsPage || [];
            allPrintCartItems = allPrintCartItems.concat(page);
            printHasMore = page.length === PRINT_PAGE_SIZE;
            printOffset += PRINT_PAGE_SIZE;
          }
          // (o erro de cada página já é lançado dentro do laço acima; cartItemsError não existe neste escopo)
          const cartItemsData = allPrintCartItems;

          const cartItemsMap = new Map<number, any[]>();
          (cartItemsData || []).forEach((item: any) => {
            const existing = cartItemsMap.get(item.cart_id) || [];
            existing.push(item);
            cartItemsMap.set(item.cart_id, existing);
          });

          ordersToExport = ordersToExport.map((o) => ({
            ...o,
            cart_items: o.cart_id ? (cartItemsMap.get(o.cart_id) || o.cart_items || []) : (o.cart_items || []),
          }));
        }
      } catch (e) {
        console.warn('Falha ao pré-carregar itens para impressão:', e);
        toast({
          title: 'Aviso',
          description: 'Não foi possível carregar os produtos para impressão de alguns pedidos.',
          variant: 'destructive',
        });
      }

      // Monta o bloco de cada pedido: cliente, endereço, itens e totais
      const reportContent = ordersToExport.map(order => {
        const customerName = order.customer?.name || 'Cliente';
        const customerCPF = order.customer?.cpf || 'Não informado';
        const customerNeighborhood = order.customer?.neighborhood || '';
        
        // Build address with explicit bairro
        let customerAddress = 'Endereço não cadastrado';
        if (order.customer) {
          const parts = [];
          if (order.customer.street) parts.push(`${order.customer.street}, ${order.customer.number || 'S/N'}`);
          if (order.customer.complement) parts.push(order.customer.complement);
          if (customerNeighborhood) parts.push(customerNeighborhood);
          if (order.customer.city && order.customer.state) parts.push(`${order.customer.city} - ${order.customer.state}`);
          if (order.customer.cep) parts.push(`CEP: ${order.customer.cep}`);
          customerAddress = parts.join(', ');
        }

        // Linhas da tabela de itens (foto, nome, código, cor/tamanho, unitário, qtd, valor)
        const cartItemsRows = order.cart_items && order.cart_items.length > 0 
          ? order.cart_items.map(item => {
              const productName = item.product?.name || item.product_name || 'Produto removido';
              const productCode = item.product?.code || item.product_code || '-';
              const productImage = item.product?.image_url || item.product_image_url;
              const productColor = item.product?.color;
              const productSize = item.product?.size;

              const variations = [];
              if (productColor) variations.push(`Cor: ${productColor}`);
              if (productSize) variations.push(`Tam: ${productSize}`);
              const variationsHtml = variations.length > 0 
                ? `<div style="font-size: 9px; color: #888; margin-top: 2px;">${variations.join(' | ')}</div>` 
                : '';
              
              return `
              <tr>
                <td style="border: 1px solid #ddd; padding: 8px; vertical-align: middle;">
                  <div style="display: flex; align-items: center; gap: 10px;">
                    ${productImage ? 
                      `<img src="${productImage}" alt="${productName}" style="width: 70px; height: 70px; object-fit: cover; border: 1px solid #ddd; border-radius: 6px; flex-shrink: 0;" />` :
                      `<div style="width: 70px; height: 70px; border: 1px solid #ddd; background-color: #f9f9f9; display: flex; align-items: center; justify-content: center; font-size: 9px; border-radius: 6px; flex-shrink: 0; color: #999;">Sem foto</div>`
                    }
                    <div style="flex: 1;">
                      <div style="font-weight: 600; margin-bottom: 3px; font-size: 11px; color: #333;">${productName}</div>
                      <div style="font-size: 10px; color: #666; background: #f5f5f5; padding: 2px 6px; border-radius: 4px; display: inline-block;">Código: ${productCode}</div>
                      ${variationsHtml}
                    </div>
                  </div>
                </td>
                <td style="border: 1px solid #ddd; padding: 8px; text-align: center; vertical-align: middle; font-size: 11px; font-weight: 500;">
                  R$ ${item.unit_price.toFixed(2)}
                </td>
                <td style="border: 1px solid #ddd; padding: 8px; text-align: center; vertical-align: middle; font-size: 12px; font-weight: 600;">
                  ${item.qty}
                </td>
                <td style="border: 1px solid #ddd; padding: 8px; text-align: right; vertical-align: middle; font-size: 11px; font-weight: 600; color: #16a34a;">
                  R$ ${(item.qty * item.unit_price).toFixed(2)}
                </td>
              </tr>
            `;}).join('')
          : `<tr>
              <td style="border: 1px solid #ddd; padding: 10px; font-size: 11px;" colspan="4">
                <div style="text-align: center; color: #666;">Produtos do pedido - detalhes não disponíveis</div>
              </td>
            </tr>`;

        // HTML do pedido: cabeçalho com cliente/endereço/envio, itens, pagamento e observação
        // ATENÇÃO: nomes e observação entram no HTML sem escapar caracteres (< > ") — texto com HTML pode quebrar a impressão.
        return `
          <div style="page-break-after: always; padding: 16px; font-family: 'Segoe UI', Arial, sans-serif; max-width: 650px; margin: 0 auto;">
            <!-- Header -->
            <div style="background: linear-gradient(135deg, #f8f9fa 0%, #e9ecef 100%); border-radius: 10px; padding: 14px; margin-bottom: 16px;">
              <div style="display: flex; align-items: center; gap: 16px; flex-wrap: wrap; margin-bottom: 10px;">
                <h1 style="margin: 0; font-size: 18px; font-weight: 700; color: #1a1a2e;">${customerName} - #${order.tenant_order_number || order.id}</h1>
                <span style="background: #fff; padding: 3px 8px; border-radius: 5px; font-size: 11px;"><strong>CPF:</strong> ${customerCPF}</span>
                <span style="background: #fff; padding: 3px 8px; border-radius: 5px; font-size: 11px;"><strong>Celular:</strong> ${formatPhoneForDisplay(order.customer_phone)}</span>
              </div>
              
              <div style="margin-top: 10px; padding: 10px; background: #fff; border-radius: 8px; border-left: 4px solid #16a34a;">
                <strong style="display: block; margin-bottom: 8px; font-size: 11px; color: #374151;">📍 Endereço de entrega:</strong>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px 16px; font-size: 11px; color: #4b5563;">
                  <div><strong>Rua:</strong> ${order.customer?.street || 'Não informado'}</div>
                  <div><strong>Número:</strong> ${order.customer?.number || 'S/N'}${order.customer?.complement ? ` - ${order.customer.complement}` : ''}</div>
                  <div><strong>Bairro:</strong> ${order.customer?.neighborhood || 'Não informado'}</div>
                  <div><strong>Cidade:</strong> ${order.customer?.city || 'Não informada'} - ${order.customer?.state || 'UF'}</div>
                  <div><strong>CEP:</strong> ${order.customer?.cep || 'Não informado'}</div>
                </div>
              </div>
              
              <!-- Shipping Information -->
              <div style="margin-top: 10px; padding: 10px; background: #fff; border-radius: 8px; border-left: 4px solid #3b82f6;">
                <div style="font-size: 11px; line-height: 1.5;">
                  <strong style="display: block; margin-bottom: 4px; font-size: 11px; color: #374151;">🚚 Informações de envio:</strong>
                  <span style="color: #4b5563;">${eventLabel(order.event_type) || 'Não especificado'} - ${formatBrasiliaDate(order.event_date)}</span>
                </div>
              </div>
            </div>

            <!-- Order Summary -->
            <div style="margin-bottom: 24px;">
              <h3 style="margin: 0 0 14px 0; font-size: 15px; font-weight: 600; color: #1a1a2e; display: flex; align-items: center; gap: 8px;">
                📦 Resumo do pedido <span style="background: #16a34a; color: #fff; padding: 2px 10px; border-radius: 12px; font-size: 12px;">${order.cart_items?.length || 0} ${(order.cart_items?.length || 0) === 1 ? 'item' : 'itens'}</span>
              </h3>
              
              <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
                <thead>
                  <tr style="background: linear-gradient(135deg, #1a1a2e 0%, #2d2d44 100%); color: #fff;">
                    <th style="padding: 12px 10px; text-align: left; font-size: 12px; font-weight: 600;">Produto</th>
                    <th style="padding: 12px 10px; text-align: center; width: 80px; font-size: 12px; font-weight: 600;">Unitário</th>
                    <th style="padding: 12px 10px; text-align: center; width: 50px; font-size: 12px; font-weight: 600;">Qtd</th>
                    <th style="padding: 12px 10px; text-align: right; width: 80px; font-size: 12px; font-weight: 600;">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  ${cartItemsRows}
                </tbody>
              </table>
            </div>

            <!-- Payment Information - Side by Side -->
            <div style="margin-bottom: 20px;">
              <h3 style="margin: 0 0 10px 0; font-size: 14px; font-weight: 600; color: #1a1a2e;">💳 Forma de pagamento</h3>
              <div style="background: #f0fdf4; padding: 14px; border-radius: 8px; border: 1px solid #86efac;">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 16px;">
                  <div style="font-size: 13px; font-weight: 600; color: #166534;">${order.is_paid ? (order.payment_method ? formatPaymentMethodWithInstallments(order.payment_method, order.payment_installments) : 'Pago') : 'Pagamento pendente'}</div>
                  <div style="font-size: 16px; font-weight: 700; color: #16a34a;">R$ ${order.total_amount.toFixed(2)}</div>
                  <div style="color: #4b5563; font-size: 12px; display: flex; align-items: center; gap: 4px;">📅 ${formatBrasiliaDate(order.created_at)}</div>
                </div>
                <div style="margin-top: 8px; font-size: 12px; color: #166534;">
                  📦 Quantidade de produtos: <strong>${(order.cart_items || []).reduce((s: number, i: any) => s + (i.qty || 0), 0)}</strong>
                  (${order.cart_items?.length || 0} ${(order.cart_items?.length || 0) === 1 ? 'item' : 'itens'})
                </div>
              </div>
            </div>

            <!-- Observations -->
            ${order.observation ? `
              <div style="margin-bottom: 20px;">
                <h3 style="margin: 0 0 10px 0; font-size: 14px; font-weight: 600; color: #1a1a2e;">📝 Observações</h3>
                <div style="background: #fef3c7; padding: 14px; border-radius: 8px; border: 1px solid #fcd34d;">
                  <div style="font-size: 12px; line-height: 1.6; color: #92400e;">
                    ${order.observation}
                  </div>
                </div>
              </div>
            ` : ''}
          </div>
        `;
      }).join('');

      // Abre uma janela nova com todos os pedidos, imprime e fecha
      const printWindow = window.open('', '_blank');
      if (printWindow) {
        printWindow.document.open();
        printWindow.document.write(`
          <!DOCTYPE html>
          <html>
            <head>
              <title>Pedidos Selecionados</title>
              <style>
                @page { margin: 1cm; }
                body { margin: 0; }
              </style>
            </head>
            <body>
              ${reportContent}
            </body>
          </html>
        `);
        printWindow.document.close();
        printWindow.focus();
        // Aguarda o conteúdo carregar antes de imprimir
        printWindow.onload = () => {
          try {
            printWindow.focus();
            printWindow.print();
          } finally {
            setTimeout(() => {
              printWindow.close();
            }, 300);
          }
        };
      } else {
        toast({
          title: 'Aviso',
          description: 'O navegador bloqueou a janela de impressão. Permita pop-ups para este site.',
          variant: 'destructive'
        });
      }
    };

    // ===== Seção: Mensagem em massa =====
    /**
     * "Mensagem em massa": busca pedidos pelo filtro próprio (pago/não pago + data), pega o template MSG_MASSA
     * da empresa, troca {{nome_cliente}} e registra cada mensagem em `whatsapp_messages`.
     */
    // ATENÇÃO: função não é chamada em nenhum lugar deste arquivo (código sem uso).
    const sendBroadcastMessage = async () => {
      console.log('Iniciando envio de mensagem em massa...');
      try {
        setLoading(true);

        // ATENÇÃO: esta consulta não pagina (o Supabase devolve no máx. 1000 linhas) e não exclui pedidos cancelados.
        // Montar consulta independente para o envio em massa (status + data)
        let query = supabaseTenant
          .from('orders')
          .select('id, customer_phone, is_paid, event_date');

        if (broadcastPaid === 'paid') {
          query = query.eq('is_paid', true);
        } else if (broadcastPaid === 'unpaid') {
          query = query.eq('is_paid', false);
        }

        if (broadcastDateMode === 'specific') {
          if (!broadcastDate) {
            toast({
              title: 'Aviso',
              description: 'Selecione uma data para enviar as mensagens',
              variant: 'destructive'
            });
            setLoading(false);
            return;
          }
          const dateStr = format(broadcastDate, 'yyyy-MM-dd');
          query = query.eq('event_date', dateStr);
        }

        const { data: ordersToSend, error: ordersError } = await query;
        if (ordersError) throw ordersError;

        if (!ordersToSend || ordersToSend.length === 0) {
          toast({
            title: 'Aviso',
            description: 'Nenhum pedido encontrado com os filtros de mensagem',
            variant: 'destructive'
          });
          setLoading(false);
          return;
        }

        // Buscar tenant_id do contexto
        const currentTenantId = supabaseTenant.getTenantId();
        
        if (!currentTenantId) {
          throw new Error('Tenant ID não encontrado. Certifique-se de estar logado.');
        }

        console.log('Buscando template de mensagem em massa para tenant:', currentTenantId);

        // Buscar template de "Mensagem em Massa" usando supabase client normal com filtro explícito de tenant
        const { data: template, error: templateError } = await supabase
          .from('whatsapp_templates')
          .select('content')
          .eq('type', 'MSG_MASSA')
          .eq('tenant_id', currentTenantId)
          .order('updated_at', { ascending: false, nullsFirst: false })
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();

        console.log('Template encontrado:', template);
        console.log('Erro na busca:', templateError);

        if (templateError || !template) {
          // Listar todos os templates deste tenant para debug
          const { data: allTemplates } = await supabase
            .from('whatsapp_templates')
            .select('id, title, type, tenant_id')
            .eq('tenant_id', currentTenantId);
          
          console.error('Templates disponíveis para este tenant:', allTemplates);
          throw new Error(`Template de Mensagem em Massa (MSG_MASSA) não encontrado para seu tenant. Templates disponíveis: ${allTemplates?.map(t => `ID: ${t.id} - ${t.title || 'Sem título'} (${t.type})`).join(', ') || 'nenhum'}`);
        }

        const uniquePhones = Array.from(new Set((ordersToSend || []).map(o => o.customer_phone).filter(Boolean))) as string[];

        if (uniquePhones.length === 0) {
          toast({
            title: 'Aviso',
            description: 'Nenhum telefone encontrado para envio',
            variant: 'destructive'
          });
          setLoading(false);
          return;
        }

        const confirmed = await confirm({
          description: `Deseja enviar mensagem em massa para ${uniquePhones.length} cliente(s)?`,
          confirmText: 'Enviar',
        });
        if (!confirmed) {
          setLoading(false);
          return;
        }

        // Monta uma mensagem por telefone trocando {{nome_cliente}} pelo nome do cadastro
        // Preparar mensagens personalizadas
        const messages = uniquePhones.map(phone => {
          const customerName = orders.find(o => o.customer_phone === phone)?.customer?.name || 'Cliente';
          return template.content.replace('{{nome_cliente}}', customerName);
        });

        // ATENÇÃO: não envia pelo WhatsApp de fato — só grava em `whatsapp_messages` (o comentário abaixo diz que o envio foi removido).
        // WhatsApp functionality removed - only log to database
        
        // Registrar no banco
        for (let i = 0; i < uniquePhones.length; i++) {
          const phone = uniquePhones[i];
          const message = messages[i % messages.length];
          
          await supabase.from('whatsapp_messages').insert({
            phone,
            message,
            type: 'broadcast',
            sent_at: new Date().toISOString(),
            tenant_id: profile?.tenant_id
          });
        }

        toast({
          title: 'Funcionalidade Removida',
          description: 'O envio de WhatsApp foi removido do sistema.',
          variant: 'destructive'
        });

      } catch (error) {
        console.error('Error sending broadcast message:', error);
        toast({
          title: 'Erro',
          description: error.message || 'Erro ao enviar mensagem em massa',
          variant: 'destructive'
        });
      } finally {
        setLoading(false);
      }
    };

    // ===== Seção: Exportações =====
    /** Exporta a lista carregada (todos os pedidos dos filtros do banco, sem a busca) para CSV simples. */
    const exportToCSV = () => {
      const headers = ['Pedido', 'Telefone', 'Total', 'Pago', 'Tipo Evento', 'Data Evento', 'Criado em'];
      const csvContent = [
        headers.join(','),
        ...orders.map(order => [
          order.tenant_order_number || order.id,
          order.customer_phone,
          order.total_amount,
          order.is_paid ? 'Sim' : 'Não',
          order.event_type,
          order.event_date,
          formatBrasiliaDateTime(order.created_at)
        ].join(','))
      ].join('\n');

      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', `pedidos_${getBrasiliaDateISO()}.csv`);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      toast({
        title: 'Sucesso',
        description: 'Arquivo CSV exportado com sucesso'
      });
    };

    // ----- Planilha de produtos vendidos (Excel) -----
    // Planilha de produtos vendidos: uma linha por produto, respeitando os filtros da tela, ordenada pelo número do pedido.
    const [exportingProducts, setExportingProducts] = useState(false);
    /** Gera o Excel "produtos vendidos": uma linha por item, dos pedidos filtrados (sem cancelados, exceto no filtro Cancelados). */
    const exportProductsXLSX = async () => {
      const numberOf = (o: Order) => o.tenant_order_number || o.id;
      const list = filteredOrders
        .filter(o => filterPaid === 'cancelled' || !o.is_cancelled)
        .sort((a, b) => numberOf(a) - numberOf(b));
      if (list.length === 0) {
        toast({ title: 'Aviso', description: 'Nenhum pedido para exportar com esses filtros', variant: 'destructive' });
        return;
      }
      setExportingProducts(true);
      try {
        // Busca os itens dos carrinhos em lotes de 200 carrinhos, de 1000 em 1000 linhas
        const cartIds = [...new Set(list.map(o => o.cart_id).filter(Boolean))] as number[];
        const itemsByCart = new Map<number, any[]>();
        for (let i = 0; i < cartIds.length; i += 200) {
          const chunk = cartIds.slice(i, i + 200);
          for (let from = 0; ; from += 1000) {
            const { data, error } = await supabaseTenant.raw
              .from('cart_items')
              .select('id, cart_id, qty, unit_price, product_name, product_code, product:products!cart_items_product_id_fkey (name, code, color, size, location)')
              .in('cart_id', chunk)
              .order('id')
              .range(from, from + 999);
            if (error) throw error;
            (data || []).forEach((item: any) => {
              const current = itemsByCart.get(item.cart_id) || [];
              current.push(item);
              itemsByCart.set(item.cart_id, current);
            });
            if (!data || data.length < 1000) break;
          }
        }

        // Monta as linhas da planilha (pedido sem itens vira uma linha "(pedido sem itens)")
        const rows = list.flatMap(order => {
          const base = {
            'Pedido': numberOf(order),
            'Cliente': displayCustomerName(order),
            'Telefone': formatPhoneForDisplay(order.customer_phone),
          };
          const info = {
            'Pago': order.is_paid ? 'Sim' : 'Não',
            'Tipo': eventLabel(order.event_type),
            'Data do pedido': String(order.event_date || '').slice(0, 10).split('-').reverse().join('/'),
          };
          const items = (order.cart_id && itemsByCart.get(order.cart_id)) || [];
          if (items.length === 0) {
            return [{ ...base, 'Código': '', 'Produto': '(pedido sem itens)', 'Quantidade': 0, 'Valor unitário': 0, ...info }];
          }
          return items.map((item: any) => ({
            ...base,
            'Código': item.product_code || item.product?.code || '',
            'Produto': [item.product_name || item.product?.name || '', item.product?.color, item.product?.size].filter(Boolean).join(' - '),
            'Quantidade': Number(item.qty || 0),
            'Valor unitário': Number(item.unit_price || 0),
            ...info,
          }));
        });

        const sheet = XLSX.utils.json_to_sheet(rows, {
          header: ['Pedido', 'Código', 'Produto', 'Quantidade', 'Valor unitário', 'Cliente', 'Telefone', 'Pago', 'Tipo', 'Data do pedido'],
        });
        sheet['!cols'] = [10, 14, 60, 11, 14, 32, 18, 6, 10, 14].map(wch => ({ wch }));
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book, sheet, 'Produtos vendidos');
        XLSX.writeFile(book, `produtos_vendidos_${getBrasiliaDateISO()}.xlsx`);
        toast({ title: 'Sucesso', description: `${rows.length} linhas de ${list.length} pedidos exportadas` });
      } catch (error) {
        console.error('Erro ao exportar produtos:', error);
        toast({ title: 'Erro', description: 'Não foi possível exportar os produtos', variant: 'destructive' });
      } finally {
        setExportingProducts(false);
      }
    };

    // ===== Seção: Filtros, busca e totais (calculados a cada render) =====
    /** Volta todos os filtros e buscas ao padrão. */
    const clearFilters = () => {
      setFilterPaid('all');
      setFilterEventType('all');
      setFilterDate(undefined);
      setFilterPrinted('all');
      setSearchTerm('');
      setProductSearchTerm('');
    };

    // Filtrar pedidos por telefone, nome, CPF, Instagram ou número do pedido
    const filteredOrders = orders.filter(order => {
      const search = debouncedSearchTerm.trim().toLowerCase();
      if (!search) return true;

      const numericSearch = search.replace(/\D/g, '');

      // Buscar por número do pedido (com ou sem #)
      const orderNumber = search.replace('#', '');
      if (orderNumber && !isNaN(Number(orderNumber))) {
        const tenantOrderNum = String(order.tenant_order_number || '');
        const orderId = String(order.id);
        if (tenantOrderNum === orderNumber || orderId === orderNumber) {
          return true;
        }
      }

      // Buscar por nome do cliente (campo do pedido e/ou cadastro do cliente)
      const customerNames = [order.customer_name, order.customer?.name]
        .filter(Boolean)
        .map(name => String(name).toLowerCase());

      if (customerNames.some(name => name.includes(search))) {
        return true;
      }

      // Buscar por @ do Instagram (com ou sem @)
      const instagramHandle = (order.customer?.instagram || '').toLowerCase().replace(/^@/, '');
      const searchHandle = search.replace(/^@/, '');
      if (searchHandle && instagramHandle.includes(searchHandle)) {
        return true;
      }

      // Buscar por CPF (somente quando busca contém dígitos)
      if (numericSearch.length > 0 && order.customer?.cpf) {
        const cleanCpf = order.customer.cpf.replace(/\D/g, '');
        if (cleanCpf.includes(numericSearch) || order.customer.cpf.toLowerCase().includes(search)) {
          return true;
        }
      }

      // Buscar por telefone (somente quando busca contém dígitos)
      if (numericSearch.length > 0) {
        const normalizedSearch = normalizeForStorage(numericSearch);
        const normalizedPhone = normalizeForStorage(order.customer_phone);

        return (
          normalizedPhone.includes(normalizedSearch) ||
          order.customer_phone.includes(debouncedSearchTerm) ||
          formatPhoneForDisplay(order.customer_phone).includes(debouncedSearchTerm)
        );
      }

      if (!search) return true;

      return false;
    }).filter(order => {
      const pSearch = debouncedProductSearch.trim().toLowerCase();
      if (!pSearch) return true;

      // A busca por produto é feita no servidor (cart_items não vem mais carregado para todos os pedidos).
      // Enquanto a resposta não chega, a lista continua inteira.
      return productMatchCartIds === null ? true : !!order.cart_id && productMatchCartIds.has(order.cart_id);
    });

    // ----- Tag "1ª Compra" e contagem de pedidos por cliente -----
    // "1ª Compra": este pedido PAGO é o primeiro pedido pago da cliente na loja
    const isFirstPurchase = (order: Order) => {
      if (!firstPaidByPhone || order.is_cancelled || !order.is_paid) return false;
      return firstPaidByPhone[order.customer_phone] === order.id;
    };
    const firstPurchaseTag = (
      <Badge className="text-[10px] px-1.5 py-0 leading-4 bg-green-600 text-white hover:bg-green-600">1ª Compra</Badge>
    );

    // Contar pedidos por telefone para identificar clientes com múltiplos pedidos
    // Exclui pedidos cancelados e só conta pedidos com até 3 dias de diferença entre eles
    const orderCountByPhone = (() => {
      // Agrupa pedidos não cancelados por telefone
      const ordersByPhone: Record<string, Order[]> = {};
      orders.forEach(order => {
        if (order.is_cancelled) return; // Ignora pedidos cancelados
        const normalizedPhone = normalizeForStorage(order.customer_phone);
        if (!ordersByPhone[normalizedPhone]) {
          ordersByPhone[normalizedPhone] = [];
        }
        ordersByPhone[normalizedPhone].push(order);
      });
      
      // Para cada telefone, conta apenas pedidos dentro de 3 dias de diferença
      const counts: Record<string, number> = {};
      Object.entries(ordersByPhone).forEach(([phone, phoneOrders]) => {
        if (phoneOrders.length <= 1) {
          counts[phone] = phoneOrders.length;
          return;
        }
        
        // Ordena por data do evento
        const sorted = [...phoneOrders].sort((a, b) => 
          new Date(a.event_date).getTime() - new Date(b.event_date).getTime()
        );
        
        // Conta pedidos que estão dentro de 3 dias de diferença de algum outro pedido
        let validCount = 0;
        const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
        
        for (let i = 0; i < sorted.length; i++) {
          const currentDate = new Date(sorted[i].event_date).getTime();
          let hasNearbyOrder = false;
          
          for (let j = 0; j < sorted.length; j++) {
            if (i === j) continue;
            const otherDate = new Date(sorted[j].event_date).getTime();
            if (Math.abs(currentDate - otherDate) <= THREE_DAYS_MS) {
              hasNearbyOrder = true;
              break;
            }
          }
          
          if (hasNearbyOrder) {
            validCount++;
          }
        }
        
        // Se nenhum pedido tem outro próximo, conta como 1 (pedido individual)
        counts[phone] = validCount > 0 ? validCount : 1;
      });
      
      return counts;
    })();

    // ATENÇÃO: com o filtro "Todos", pedidos cancelados também entram no total vendido, na contagem e no ticket médio.
    // Estatísticas baseadas nos pedidos filtrados (para mostrar resumo do dia ou conforme filtros aplicados)
    const totalOrdersCount = filteredOrders.length;
    const paidOrdersCount = filteredOrders.filter(o => o.is_paid).length;
    const unpaidOrdersCount = totalOrdersCount - paidOrdersCount;
    const totalSalesValue = filteredOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
    const totalPaidValue = filteredOrders.filter(o => o.is_paid).reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
    const percentPaid = totalOrdersCount > 0 ? (paidOrdersCount / totalOrdersCount) * 100 : 0;
    const ticketMedio = totalOrdersCount > 0 ? (totalSalesValue / totalOrdersCount) : 0;

    // Paginação
    const totalPages = Math.ceil(filteredOrders.length / itemsPerPage);
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    const paginatedOrders = filteredOrders.slice(startIndex, endIndex);

    // Reset página quando filtros mudam
    useEffect(() => {
      setCurrentPage(1);
    }, [filterPaid, filterEventType, filterDate, filterPrinted, debouncedSearchTerm, debouncedProductSearch]);

    /** Formata número como moeda brasileira (R$). */
    const formatCurrencyLocal = (value: number) => {
      return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
    };

    // ATENÇÃO: regra fixa para uma empresa específica (id escrito no código) — usada mais abaixo para mudar a tela dessa loja.
    const isRoanneJoias = supabaseTenant.getTenantId() === '014457e5-e85f-4d62-874b-6bd0b72213bc';
    // ===== Seção: Tela =====
    return (
      <div className="min-h-screen bg-background">
        <div className="p-3 md:p-6">
          <div className="container mx-auto space-y-4 md:space-y-6 px-0">

            {/* Cabeçalho: título + botão Atualizar */}
            <div className="space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <h1 className="text-2xl font-bold tracking-tight">Gestão de Pedidos</h1>
                <Button onClick={loadOrders} variant="ghost" size="sm" disabled={loading} className="text-muted-foreground">
                  <RefreshCw className={cn("h-4 w-4 mr-2", loading && "animate-spin")} />
                  Atualizar
                </Button>
              </div>

              {/* Botões de ação: imprimir (normal/térmica), marcar impresso, cancelar, excluir (oculto para uma loja), exportar */}
              {/* Action buttons row */}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  onClick={exportSelectedOrders}
                  variant="outline"
                  disabled={selectedOrders.size === 0}
                  className="h-10 rounded-xl bg-white border-[#e5e7eb] text-[#374151] hover:bg-[#f9fafb] hover:text-[#111827] shadow-none font-medium"
                >
                  <Printer className="h-4 w-4 mr-2 text-[#6b7280]" />
                  Imprimir Selecionados ( {selectedOrders.size} )
                </Button>
                <Button
                  onClick={() => {
                    const selectedOrdersData = orders.filter(order => selectedOrders.has(order.id));
                    if (selectedOrdersData.length === 0) {
                      toast({ title: 'Aviso', description: 'Selecione pelo menos um pedido', variant: 'destructive' });
                      return;
                    }
                    printMultipleThermalReceipts(selectedOrdersData);
                  }}
                  variant="outline"
                  disabled={selectedOrders.size === 0}
                  className="h-10 rounded-xl bg-white border-[#e5e7eb] text-[#374151] hover:bg-[#f9fafb] hover:text-[#111827] shadow-none font-medium"
                >
                  <Printer className="h-4 w-4 mr-2 text-[#6b7280]" />
                  Imprimir Térmica ( {selectedOrders.size} )
                </Button>
                <Button
                  onClick={markOrdersAsPrinted}
                  variant="outline"
                  disabled={selectedOrders.size === 0}
                  className="h-10 rounded-xl bg-white border-[#e5e7eb] text-[#374151] hover:bg-[#f9fafb] hover:text-[#111827] shadow-none font-medium"
                >
                  <Check className="h-4 w-4 mr-2 text-[#6b7280]" />
                  Marcar como Impresso
                </Button>
                <Button
                  onClick={cancelSelectedOrders}
                  variant="outline"
                  disabled={selectedOrders.size === 0}
                  className="h-10 rounded-xl bg-white border-[#fed7aa] text-[#ea580c] hover:bg-[#fff7ed] hover:text-[#c2410c] shadow-none font-medium disabled:opacity-50"
                >
                  <Ban className="h-4 w-4 mr-2" />
                  Cancelar Selecionados ( {selectedOrders.size} )
                </Button>
                {!isRoanneJoias && (
                  <Button
                    onClick={deleteSelectedOrders}
                    variant="outline"
                    disabled={selectedOrders.size === 0}
                    className="h-10 rounded-xl bg-white border-[#fecaca] text-[#dc2626] hover:bg-[#fef2f2] hover:text-[#b91c1c] shadow-none font-medium disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Deletar Selecionados ( {selectedOrders.size} )
                  </Button>
                )}
                <Button
                  onClick={exportToCSV}
                  variant="outline"
                  className="h-10 rounded-xl bg-white border-[#e5e7eb] text-[#374151] hover:bg-[#f9fafb] hover:text-[#111827] shadow-none font-medium"
                >
                  <Download className="h-4 w-4 mr-2 text-[#6b7280]" />
                  Exportar CSV
                </Button>
                <Button
                  onClick={exportProductsXLSX}
                  variant="outline"
                  disabled={loading || loadingRest || exportingProducts}
                  className="h-10 rounded-xl bg-white border-[#e5e7eb] text-[#374151] hover:bg-[#f9fafb] hover:text-[#111827] shadow-none font-medium"
                >
                  {exportingProducts
                    ? <Loader2 className="h-4 w-4 mr-2 animate-spin text-[#6b7280]" />
                    : <Package className="h-4 w-4 mr-2 text-[#6b7280]" />}
                  Exportar Produtos
                </Button>
              </div>
            </div>

        {/* Card de filtros */}
        {/* Filters */}
        <Card className="border-[#e5e7eb] shadow-sm rounded-2xl">
          <CardContent className="p-5 space-y-4">
            <div className="flex items-center gap-2 text-[#374151]">
              <Filter className="h-4 w-4" />
              <span className="text-sm font-semibold">Filtros</span>
            </div>

            {/* Linha principal: busca + selects + limpar */}
            <div className="flex flex-col lg:flex-row gap-3">
              <div className="relative flex-1 min-w-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9ca3af]" />
                <Input
                  placeholder="Buscar por nome, telefone, CPF, @ Instagram ou nº do pedido..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="h-11 pl-10 rounded-xl bg-[#f9fafb] border-[#e5e7eb] focus-visible:ring-1 focus-visible:ring-[#4f46e5]"
                />
              </div>

              <div className="relative flex-1 min-w-0">
                <Package className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9ca3af]" />
                <Input
                  placeholder="Filtrar por nome ou código do produto..."
                  value={productSearchTerm}
                  onChange={(e) => setProductSearchTerm(e.target.value)}
                  className="h-11 pl-10 rounded-xl bg-[#f9fafb] border-[#e5e7eb] focus-visible:ring-1 focus-visible:ring-[#4f46e5]"
                />
              </div>

              {/* Filtro: status de pagamento / etapa de logística */}
              <Select value={filterPaid} onValueChange={(value) => setFilterPaid(value)}>
                <SelectTrigger className="h-11 lg:w-[230px] rounded-xl bg-[#f9fafb] border-[#e5e7eb]">
                  <SelectValue>
                    <span className="text-[#6b7280]">Status Pagamento — </span>
                    <span className="text-[#111827] font-medium">
                      {filterPaid === 'all' ? 'Todos'
                        : filterPaid === 'paid' ? 'Pagos'
                        : filterPaid === 'em_separacao' ? 'Em Separação'
                        : filterPaid === 'envio_pendente' ? 'Envio Pendente'
                        : filterPaid === 'enviado' ? 'Enviados'
                        : filterPaid === 'liberado_retirada' ? 'Liberado para Retirada'
                        : filterPaid === 'unpaid' ? 'Não pagos'
                        : 'Cancelados'}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="paid">Pagos</SelectItem>
                  <SelectItem value="em_separacao">Em Separação</SelectItem>
                  <SelectItem value="envio_pendente">Envio Pendente</SelectItem>
                  <SelectItem value="enviado">Enviados</SelectItem>
                  <SelectItem value="liberado_retirada">Liberado para Retirada</SelectItem>
                  <SelectItem value="unpaid">Não pagos</SelectItem>
                  <SelectItem value="cancelled">Cancelados</SelectItem>
                </SelectContent>
              </Select>

              {/* Filtro: tipo do evento (Live inclui INSTAGRAM_LIVE) */}
              <Select value={filterEventType} onValueChange={setFilterEventType}>
                <SelectTrigger className="h-11 lg:w-[220px] rounded-xl bg-[#f9fafb] border-[#e5e7eb]">
                  <SelectValue>
                    <span className="text-[#6b7280]">Tipo do Evento — </span>
                    <span className="text-[#111827] font-medium">
                      {filterEventType === 'all' ? 'Todos' : filterEventType}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="BAZAR">BAZAR</SelectItem>
                  <SelectItem value="LIVE">Live</SelectItem>
                </SelectContent>
              </Select>

              {/* Filtro: impresso / não impresso */}
              <Select value={filterPrinted} onValueChange={setFilterPrinted}>
                <SelectTrigger className="h-11 lg:w-[200px] rounded-xl bg-[#f9fafb] border-[#e5e7eb]">
                  <SelectValue>
                    <span className="text-[#6b7280]">Impressão — </span>
                    <span className="text-[#111827] font-medium">
                      {filterPrinted === 'all' ? 'Todos'
                        : filterPrinted === 'printed' ? 'Impressos'
                        : 'Não impressos'}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  <SelectItem value="not_printed">Não impressos</SelectItem>
                  <SelectItem value="printed">Impressos</SelectItem>
                </SelectContent>
              </Select>

              <Button
                onClick={clearFilters}
                variant="outline"
                className="h-11 rounded-xl bg-white border-[#e5e7eb] text-[#374151] hover:bg-[#f9fafb] font-medium"
              >
                Limpar Filtros
              </Button>
            </div>

            {/* Atalhos de período (Hoje/Semana/Mês/Ano) e calendário de intervalo */}
            {/* Linha de período */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-sm text-[#6b7280] mr-1">Período:</span>
              {([
                { key: 'hoje', label: 'Hoje', range: () => { const d = new Date(); return { from: d, to: d }; } },
                { key: 'semana', label: 'Semana', range: () => { const d = new Date(); return { from: startOfWeek(d, { weekStartsOn: 0 }), to: endOfWeek(d, { weekStartsOn: 0 }) }; } },
                { key: 'mes', label: 'Mês', range: () => { const d = new Date(); return { from: startOfMonth(d), to: endOfMonth(d) }; } },
                { key: 'ano', label: 'Ano', range: () => { const d = new Date(); return { from: startOfYear(d), to: endOfYear(d) }; } },
              ] as const).map((preset) => {
                const r = preset.range();
                const active = filterDate?.from && filterDate?.to
                  && format(filterDate.from, 'yyyy-MM-dd') === format(r.from, 'yyyy-MM-dd')
                  && format(filterDate.to, 'yyyy-MM-dd') === format(r.to, 'yyyy-MM-dd');
                return (
                  <Button
                    key={preset.key}
                    type="button"
                    onClick={() => setFilterDate(r)}
                    className={cn(
                      "h-9 px-4 rounded-xl text-sm font-medium border shadow-none",
                      active
                        ? "bg-[#4f46e5] text-white border-[#4f46e5] hover:bg-[#4338ca]"
                        : "bg-white text-[#374151] border-[#e5e7eb] hover:bg-[#f9fafb]"
                    )}
                  >
                    {preset.label}
                  </Button>
                );
              })}
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="h-9 px-4 rounded-xl bg-white border-[#e5e7eb] text-[#374151] hover:bg-[#f9fafb] font-medium"
                  >
                    Período
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="range"
                    selected={filterDate}
                    onSelect={setFilterDate}
                    initialFocus
                    numberOfMonths={1}
                    className="pointer-events-auto"
                  />
                </PopoverContent>
              </Popover>
              <div className="flex items-center gap-2 ml-1">
                <div className="h-9 px-3 inline-flex items-center gap-2 rounded-xl bg-white border border-[#e5e7eb] text-sm text-[#374151] min-w-[150px]">
                  <CalendarIcon className="h-4 w-4 text-[#9ca3af]" />
                  {filterDate?.from
                    ? (filterDate.to
                        ? `${format(filterDate.from, 'dd/MM/yyyy')} – ${format(filterDate.to, 'dd/MM/yyyy')}`
                        : format(filterDate.from, 'dd/MM/yyyy'))
                    : <span className="text-[#9ca3af]">Selecionar data</span>}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Card principal: resumo de totais + lista (cards no celular, tabela no computador) */}
        {/* Orders Table */}
        <Card className="overflow-hidden">
          <CardContent className="p-0 overflow-x-auto">
            {/* Resumo rápido (reflete os filtros aplicados) */}
            <div className="p-4 border-b bg-muted/50">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <div className="text-sm text-muted-foreground">Total de vendas</div>
                  <div className="text-lg font-semibold">{loadingRest ? <span className="text-sm text-muted-foreground">calculando…</span> : formatCurrencyLocal(totalSalesValue)}</div>
                  <div className="text-xs text-muted-foreground">{loadingRest ? 'carregando o restante dos pedidos…' : `(${totalOrdersCount} pedidos)`}</div>
                </div>
                <div>
                  <div className="text-sm text-muted-foreground">Total Pago</div>
                  <div className="text-lg font-semibold text-emerald-600">{loadingRest ? <span className="text-sm text-muted-foreground">calculando…</span> : formatCurrencyLocal(totalPaidValue)}</div>
                  <div className="text-xs text-muted-foreground">{loadingRest ? ' ' : <>Pagos: <span className="text-emerald-700 font-medium">{paidOrdersCount}</span>  |  Não pagos: <span className="text-red-600 font-medium">{unpaidOrdersCount}</span></>}</div>
                </div>
                <div>
                  <div className="text-sm text-muted-foreground">% Pedidos Pagos</div>
                  <div className="text-lg font-semibold">{loadingRest ? <span className="text-sm text-muted-foreground">calculando…</span> : `${percentPaid.toFixed(1)}%`}</div>
                  <div className="text-xs text-muted-foreground">{loadingRest ? ' ' : `Ticket médio: ${formatCurrencyLocal(ticketMedio)}`}</div>
                </div>
              </div>
            </div>

            {/* MOBILE: Cards empilhados (substitui a tabela) */}
            <div className="md:hidden divide-y divide-[#d1d5db]">
              {loading ? (
                <div className="text-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin mx-auto" />
                </div>
              ) : paginatedOrders.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground text-sm">
                  {debouncedSearchTerm ? 'Nenhum pedido encontrado para esta busca' : 'Nenhum pedido encontrado'}
                </div>
              ) : (
                paginatedOrders.map((order) => {
                  // Dados de cada card: nº de pedidos próximos da cliente, rastreio, origem do pedido e selo de status
                  const normalizedPhone = normalizeForStorage(order.customer_phone);
                  const multiCount = orderCountByPhone[normalizedPhone] || 1;
                  const hasTracking = !!(order.melhor_envio_tracking_code && order.melhor_envio_tracking_code.trim());
                  const srcMap: Record<string, { label: string; cls: string }> = {
                    whatsapp:   { label: 'WhatsApp',  cls: 'bg-[#dcfce7] text-[#16a34a]' },
                    instagram:  { label: 'Instagram', cls: 'bg-[#fce7f3] text-[#db2777]' },
                    storefront: { label: 'Vitrine',   cls: 'bg-[#fef3c7] text-[#ca8a04]' },
                    live_admin: { label: 'Live',      cls: 'bg-[#e0e7ff] text-[#4f46e5]' },
                    webhook:    { label: 'Auto',      cls: 'bg-[#dcfce7] text-[#16a34a]' },
                    manual:     { label: 'Manual',    cls: 'bg-[#f1f5f9] text-[#475569]' },
                  };
                  const src = order.source || 'manual';
                  const srcInfo = srcMap[src] || { label: src, cls: 'bg-[#f1f5f9] text-[#475569]' };
                  // Selo de status: cancelado > enviado > etapas de logística > "pagar na retirada" > pago/pendente
                  let statusBadge: JSX.Element;
                  if (order.is_cancelled) {
                    statusBadge = <Badge variant="destructive" className="text-[10px]">Cancelado</Badge>;
                  } else if (order.is_paid && (order.order_status === 'enviado' || hasTracking)) {
                    statusBadge = <Badge className="text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 bg-[#dbeafe] text-[#2563eb]">Enviado</Badge>;
                  } else if (order.is_paid && order.order_status === 'em_separacao') {
                    statusBadge = <Badge className="text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 bg-[#fef3c7] text-[#b45309]">Em Separação</Badge>;
                  } else if (order.is_paid && order.order_status === 'envio_pendente') {
                    statusBadge = <Badge className="text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 bg-[#ffedd5] text-[#c2410c]">Envio Pendente</Badge>;
                  } else if (order.is_paid && order.order_status === 'liberado_retirada') {
                    statusBadge = <Badge className="text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 bg-[#e0e7ff] text-[#4338ca]">Liberado p/ Retirada</Badge>;
                  } else if (isPickupAwaitingPayment(order)) {
                    statusBadge = <Badge title="Pagar na retirada: o pagamento ainda não foi recebido" className={`text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 ${PICKUP_ALERT_BADGE}`}>Pago</Badge>;
                  } else {
                    statusBadge = <Badge className={`text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 ${order.is_paid ? 'bg-[#dcfce7] text-[#16a34a]' : 'bg-[#fef9c3] text-[#ca8a04]'}`}>{order.is_paid ? 'Pago' : 'Pendente'}</Badge>;
                  }
                  return (
                    <div key={order.id} className={cn("p-3 space-y-2", order.is_cancelled && 'opacity-60 bg-muted/30')}>
                      {/* Seleção, nº do pedido, tag 1ª compra, total, cliente, @instagram e "N pedidos" */}
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={selectedOrders.has(order.id)}
                          onChange={() => toggleOrderSelection(order.id)}
                          className="w-4 h-4 mt-1 accent-[#4f46e5]"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-col items-start gap-0.5">
                              <span className="font-mono text-[13px] font-semibold text-[#111827]">#{order.tenant_order_number || order.id}</span>
                              {isFirstPurchase(order) && firstPurchaseTag}
                            </div>
                            <span className="text-sm font-bold text-[#111827]">{formatCurrency(order.total_amount)}</span>
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                            {displayCustomerName(order) && (
                              <span className="text-[12px] text-[#111827] font-semibold">{displayCustomerName(order)}</span>
                            )}
                            <span className="text-[12px] text-[#374151] font-medium">{formatPhoneForDisplay(order.customer_phone)}</span>
                            {order.customer?.instagram && String(order.customer_phone || '').replace(/^@/, '').toLowerCase() !== order.customer.instagram.replace(/^@/, '').toLowerCase() && (
                              <span className="text-[11px] text-muted-foreground">@{order.customer.instagram.replace(/^@/, '')}</span>
                            )}
                            {multiCount > 1 && (
                              <Badge variant="secondary" className="text-[10px] px-1.5 py-0 bg-amber-100 text-amber-800">{multiCount} pedidos</Badge>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Selos: status, tipo de evento, origem, impresso (clique alterna) e data */}
                      <div className="flex flex-wrap gap-1.5 items-center">
                        {statusBadge}
                        <Badge className={`text-[10px] font-semibold rounded-full px-2 py-0.5 border-0 ${String(order.event_type).toUpperCase().includes('LIVE') ? 'bg-[#dbeafe] text-[#2563eb]' : 'bg-[#f3e8ff] text-[#9333ea]'}`}>{eventLabel(order.event_type)}</Badge>
                        <span className={`text-[10px] font-medium rounded-full px-1.5 py-0.5 ${srcInfo.cls}`}>{srcInfo.label}</span>
                        <span className={cn("text-[10px] px-1.5 py-0.5 rounded-full", order.printed ? 'bg-[#e5e7eb] text-[#111827] font-semibold' : 'bg-transparent text-[#9ca3af]')} onClick={() => togglePrintedStatus(order.id, order.printed || false)}>
                          {order.printed ? 'Impresso' : 'Não impresso'}
                        </span>
                        <span className="text-[10px] text-muted-foreground ml-auto">{formatBrasiliaDate(order.event_date)}</span>
                      </div>

                      {/* Rastreio */}
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-muted-foreground">Rastreio:</span>
                        {editingTracking === order.id ? (
                          <div className="flex items-center gap-1 flex-1">
                            <Input value={trackingText} onChange={(e) => setTrackingText(e.target.value)} placeholder="Código" className="h-8 text-xs" disabled={savingTracking === order.id} />
                            <Button size="sm" className="h-8 w-8 p-0" onClick={() => saveTrackingCode(order.id)} disabled={savingTracking === order.id}>
                              {savingTracking === order.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                            </Button>
                          </div>
                        ) : order.melhor_envio_tracking_code ? (
                          <Badge className="text-[11px] font-mono cursor-pointer rounded-full px-2 py-0.5 border-0 bg-[#dbeafe] text-[#2563eb]" onClick={() => { setEditingTracking(order.id); setTrackingText(order.melhor_envio_tracking_code || ''); }}>
                            {order.melhor_envio_tracking_code}
                          </Badge>
                        ) : (
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => { setEditingTracking(order.id); setTrackingText(''); }}>
                            <Truck className="h-3.5 w-3.5 mr-1" /> Adicionar
                          </Button>
                        )}
                      </div>

                      {/* Observação */}
                      <div className="flex items-start gap-2">
                        <span className="text-[11px] text-muted-foreground pt-1">Obs:</span>
                        {editingObservation === order.id ? (
                          <div className="flex items-center gap-1 flex-1">
                            <Input value={observationText} onChange={(e) => setObservationText(e.target.value)} placeholder="Observação" className="h-8 text-xs" />
                            <Button size="sm" className="h-8 w-8 p-0" onClick={() => saveObservation(order.id)}>
                              <Check className="h-3 w-3" />
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[11px] flex-1 cursor-pointer" onClick={() => { setEditingObservation(order.id); setObservationText(order.observation || ''); }}>
                            {order.observation || <span className="text-muted-foreground">Sem observação</span>}
                          </span>
                        )}
                      </div>

                      {/* Ações */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#f3f4f6]">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-muted-foreground">Pago:</span>
                          <Switch
                            checked={order.is_paid || isPickupAwaitingPayment(order)}
                            onCheckedChange={() => togglePaidStatus(order.id, order.is_paid)}
                            disabled={processingIds.has(order.id) || order.is_cancelled}
                            className={isPickupAwaitingPayment(order) ? 'data-[state=checked]:bg-[#eab308] ring-2 ring-[#eab308]' : 'data-[state=checked]:bg-[#16a34a]'}
                          />
                          {processingIds.has(order.id) && <Loader2 className="h-3 w-3 animate-spin" />}
                          <MessageCircle className={cn("h-4 w-4 ml-1", order.item_added_delivered ? "text-green-500" : "text-muted-foreground/40")} />
                        </div>
                        <div className="flex items-center gap-1">
                          <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => { setEditingOrder(order); setEditOrderOpen(true); }} title="Editar">
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={async () => { const withItems = await ensureOrderCartItems(order); setViewingOrder(withItems); setViewOrderOpen(true); }} title="Visualizar">
                            <Eye className="h-4 w-4" />
                          </Button>
                          {order.is_cancelled ? (
                            <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-amber-600" onClick={() => toggleCancelledStatus(order.id, true)} title="Reverter">
                              <RotateCcw className="h-4 w-4" />
                            </Button>
                          ) : !order.is_paid ? (
                            <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-destructive" onClick={() => toggleCancelledStatus(order.id, false)} title="Cancelar">
                              <Ban className="h-4 w-4" />
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* DESKTOP: Tabela tradicional */}
            <div className="hidden md:block">
            <Table className="text-xs w-full [&_tbody_tr]:border-b [&_tbody_tr]:border-[#f3f4f6] [&_tbody_tr]:hover:bg-[#fafafa] [&_tbody_tr]:transition-colors">
              {/* Cabeçalho da tabela (checkbox marca todos da página) */}
              <TableHeader className="bg-[#fafafa]">
                <TableRow className="border-b border-[#e5e7eb] hover:bg-transparent">
                  <TableHead className="w-[40px] min-w-[40px] px-3 py-3 text-center">
                    <input 
                      type="checkbox" 
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedOrders(new Set(paginatedOrders.map(o => o.id)));
                        } else {
                          setSelectedOrders(new Set());
                        }
                      }}
                      checked={selectedOrders.size === paginatedOrders.length && paginatedOrders.length > 0}
                      className="w-[15px] h-[15px] accent-[#4f46e5] cursor-pointer"
                    />
                  </TableHead>
                  <TableHead className="w-[80px] min-w-[80px] px-3 py-3 text-left text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider">#Pedido</TableHead>
                  <TableHead className="w-[160px] min-w-[160px] px-3 py-3 text-left text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider">Telefone</TableHead>
                  <TableHead className="w-[90px] min-w-[90px] px-3 py-3 text-left text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider">Total</TableHead>
                  <TableHead className="w-[140px] min-w-[140px] px-3 py-3 text-left text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider">Pago?</TableHead>
                  <TableHead className="w-[120px] min-w-[120px] px-3 py-3 text-left text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider">Impresso?</TableHead>
                  <TableHead className="w-[100px] min-w-[100px] px-3 py-3 text-left text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider">Tipo Evento</TableHead>
                  <TableHead className="w-[110px] min-w-[110px] px-3 py-3 text-left text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider">Data Evento</TableHead>
                  <TableHead className="w-[70px] min-w-[70px] px-3 py-3 text-left text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider">Disparo</TableHead>
                  <TableHead className="w-[130px] min-w-[130px] px-3 py-3 text-left text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider">Rastreio</TableHead>
                  <TableHead className="flex-1 min-w-[140px] px-3 py-3 text-left text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider">Observação</TableHead>
                  <TableHead className="w-[110px] min-w-[110px] px-3 py-3 text-left text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={12} className="text-center py-8">
                      <Loader2 className="h-6 w-6 animate-spin mx-auto" />
                    </TableCell>
                  </TableRow>
                ) : paginatedOrders.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={12} className="text-center py-8 text-muted-foreground">
                      {debouncedSearchTerm ? 'Nenhum pedido encontrado para esta busca' : 'Nenhum pedido encontrado'}
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedOrders.map((order) => (
                    <TableRow key={order.id} className={order.is_cancelled ? 'opacity-50 bg-muted/30' : ''}>
                      {/* Checkbox */}
                      <TableCell className="px-3 py-3 text-center">
                        <input 
                          type="checkbox"
                          checked={selectedOrders.has(order.id)}
                          onChange={() => toggleOrderSelection(order.id)}
                        />
                      </TableCell>
                      
                      {/* Número do Pedido (por tenant) */}
                      <TableCell className="px-3 py-3 text-center">
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="font-mono text-[12px] text-[#6b7280] font-semibold">#{order.tenant_order_number || order.id}</span>
                          {isFirstPurchase(order) && firstPurchaseTag}
                        </div>
                      </TableCell>
                      
                      {/* Telefone + Badge múltiplos pedidos */}
                      <TableCell className="px-3 py-3">
                        <div className="flex flex-col gap-0.5">
                          {(() => {
                            const nm = displayCustomerName(order);
                            return nm ? <span className="text-xs font-semibold text-[#111827]">{nm}</span> : null;
                          })()}
                          <span className="text-xs font-medium">{formatPhoneForDisplay(order.customer_phone)}</span>
                          {order.customer?.instagram && String(order.customer_phone || '').replace(/^@/, '').toLowerCase() !== order.customer.instagram.replace(/^@/, '').toLowerCase() && (
                            <span className="text-[10px] text-muted-foreground">@{order.customer.instagram.replace(/^@/, '')}</span>
                          )}
                          {(() => {
                            const normalizedPhone = normalizeForStorage(order.customer_phone);
                            const count = orderCountByPhone[normalizedPhone] || 1;
                            if (count > 1) {
                              return (
                                <Badge 
                                  variant="secondary" 
                                  className="text-[10px] px-1.5 py-0 w-fit bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300"
                                >
                                  {count} pedidos
                                </Badge>
                              );
                            }
                            return null;
                          })()}
                        </div>
                      </TableCell>
                      
                      {/* Total */}
                      <TableCell className="px-3 py-3 text-right">
                        <span className="text-xs font-semibold">{formatCurrency(order.total_amount)}</span>
                      </TableCell>
                      
                      {/* Pago */}
                      <TableCell className="px-3 py-3 text-center">
                        {order.is_cancelled ? (
                          <Badge variant="destructive" className="text-[10px]">
                            Cancelado
                          </Badge>
                        ) : (
                          <div className="flex items-center justify-center gap-1">
                            <Switch
                              checked={order.is_paid || isPickupAwaitingPayment(order)}
                              onCheckedChange={() => togglePaidStatus(order.id, order.is_paid)}
                              disabled={processingIds.has(order.id) || order.is_cancelled}
                              className={isPickupAwaitingPayment(order) ? 'scale-75 data-[state=checked]:bg-[#eab308] ring-2 ring-[#eab308]' : 'scale-75 data-[state=checked]:bg-[#16a34a]'}
                            />
                            {(() => {
                              const hasTracking = !!(order.melhor_envio_tracking_code && order.melhor_envio_tracking_code.trim());
                              if (order.is_paid && (order.order_status === 'enviado' || hasTracking)) {
                                return <Badge className="text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 bg-[#dbeafe] text-[#2563eb] hover:bg-[#dbeafe]">Enviado</Badge>;
                              }
                              if (order.is_paid && order.order_status === 'em_separacao') {
                                return <Badge className="text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 bg-[#fef3c7] text-[#b45309] hover:bg-[#fef3c7]">Em Separação</Badge>;
                              }
                              if (order.is_paid && order.order_status === 'envio_pendente') {
                                return <Badge className="text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 bg-[#ffedd5] text-[#c2410c] hover:bg-[#ffedd5]">Envio Pendente</Badge>;
                              }
                              if (order.is_paid && order.order_status === 'liberado_retirada') {
                                return <Badge className="text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 bg-[#e0e7ff] text-[#4338ca] hover:bg-[#e0e7ff]">Liberado p/ Retirada</Badge>;
                              }
                              if (isPickupAwaitingPayment(order)) {
                                return <Badge title="Pagar na retirada: o pagamento ainda não foi recebido" className={`text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 ${PICKUP_ALERT_BADGE}`}>Pago</Badge>;
                              }
                              return (
                                <Badge className={`text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 ${order.is_paid ? 'bg-[#dcfce7] text-[#16a34a] hover:bg-[#dcfce7]' : 'bg-[#fef9c3] text-[#ca8a04] hover:bg-[#fef9c3]'}`}>
                                  {order.is_paid ? 'Pago' : 'Pendente'}
                                </Badge>
                              );
                            })()}
                            {processingIds.has(order.id) && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                          </div>
                        )}
                      </TableCell>
                      
                      {/* Impresso */}
                      <TableCell className="px-3 py-3 text-center">
                        <span
                          onClick={() => togglePrintedStatus(order.id, order.printed || false)}
                          title={order.printed ? "Impresso" : "Não impresso"}
                          className={cn("text-[12px] cursor-pointer", order.printed ? "font-bold text-[#111827]" : "font-normal text-[#9ca3af]")}
                        >
                          {order.printed ? 'Impresso' : 'Não impresso'}
                        </span>
                      </TableCell>
                      
                      {/* Tipo Evento */}
                      <TableCell className="px-3 py-3 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <Badge className={`text-[11px] font-semibold rounded-full px-2 py-0.5 border-0 ${String(order.event_type).toUpperCase().includes('LIVE') ? 'bg-[#dbeafe] text-[#2563eb] hover:bg-[#dbeafe]' : 'bg-[#f3e8ff] text-[#9333ea] hover:bg-[#f3e8ff]'}`}>{eventLabel(order.event_type)}</Badge>
                          {(() => {
                            const src = order.source || 'manual';
                            const map: Record<string, { label: string; cls: string }> = {
                              whatsapp:   { label: 'WhatsApp',  cls: 'bg-[#dcfce7] text-[#16a34a]' },
                              instagram:  { label: 'Instagram', cls: 'bg-[#fce7f3] text-[#db2777]' },
                              storefront: { label: 'Vitrine',   cls: 'bg-[#fef3c7] text-[#ca8a04]' },
                              live_admin: { label: 'Live',      cls: 'bg-[#e0e7ff] text-[#4f46e5]' },
                              webhook:    { label: 'Auto',      cls: 'bg-[#dcfce7] text-[#16a34a]' },
                              manual:     { label: 'Manual',    cls: 'bg-[#f1f5f9] text-[#475569]' },
                            };
                            const m = map[src] || { label: src, cls: 'bg-[#f1f5f9] text-[#475569]' };
                            return <span className={`text-[10px] font-medium rounded-full px-1.5 py-0.5 ${m.cls}`} title={`Origem: ${m.label}`}>{m.label}</span>;
                          })()}
                        </div>
                      </TableCell>
                      
                      {/* Data Evento */}
                      <TableCell className="px-3 py-3 text-center">
                        <span className="text-xs">{formatBrasiliaDate(order.event_date)}</span>
                        {order.is_paid && order.paid_at && (() => {
                          // formatBrasiliaDateTime => "dd/MM/yyyy HH:mm" (Brasília). Mesmo dia do evento: só a hora; outro dia: dd/MM + hora.
                          const paid = formatBrasiliaDateTime(order.paid_at);
                          const sameDay = paid.slice(0, 10) === formatBrasiliaDate(order.event_date);
                          return (
                            <span className="block text-[10px] text-emerald-600 font-medium leading-tight mt-0.5" title={`Pago em ${paid}`}>
                              Pago {sameDay ? paid.slice(11) : `${paid.slice(0, 5)} ${paid.slice(11)}`}
                            </span>
                          );
                        })()}
                      </TableCell>
                      
                      {/* Disparo (Mensagens) */}
                      <TableCell className="px-3 py-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <MessageCircle className={cn("h-4 w-4", order.item_added_delivered ? "text-green-500" : "text-muted-foreground/40")} {...({ title: "Item adicionado" } as any)} />
                        </div>
                      </TableCell>
                      
                      {/* Rastreio */}
                      <TableCell className="px-3 py-3">
                        {editingTracking === order.id ? (
                          <div className="flex items-center gap-1">
                            <Input
                              value={trackingText}
                              onChange={(e) => setTrackingText(e.target.value)}
                              placeholder="Código de rastreio"
                              className="h-7 text-xs flex-1"
                              disabled={savingTracking === order.id}
                            />
                            <Button 
                              size="sm" 
                              className="h-7 w-7 p-0" 
                              onClick={() => saveTrackingCode(order.id)}
                              disabled={savingTracking === order.id}
                            >
                              {savingTracking === order.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Check className="h-3 w-3" />
                              )}
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            {order.melhor_envio_tracking_code ? (
                              <Badge 
                                className="text-[11px] font-mono font-semibold cursor-pointer rounded-full px-2 py-0.5 border-0 bg-[#dbeafe] text-[#2563eb] hover:bg-[#bfdbfe]"
                                onClick={() => { setEditingTracking(order.id); setTrackingText(order.melhor_envio_tracking_code || ''); }}
                                title="Clique para editar"
                              >
                                {order.melhor_envio_tracking_code}
                              </Badge>
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                                onClick={() => { setEditingTracking(order.id); setTrackingText(''); }}
                                title="Adicionar código de rastreio"
                              >
                                <Truck className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        )}
                      </TableCell>
                      
                      {/* Observação */}
                      <TableCell className="px-3 py-3">
                        {editingObservation === order.id ? (
                          <div className="flex items-center gap-1">
                            <Input
                              value={observationText}
                              onChange={(e) => setObservationText(e.target.value)}
                              placeholder="Observação"
                              className="h-7 text-xs flex-1"
                            />
                            <Button size="sm" className="h-7 w-7 p-0" onClick={() => saveObservation(order.id)}>
                              <Check className="h-3 w-3" />
                            </Button>
                          </div>
                        ) : (
                          <div 
                            className="flex items-center cursor-pointer group"
                            onClick={() => { setEditingObservation(order.id); setObservationText(order.observation || ''); }}
                          >
                            <span className="text-xs truncate max-w-[150px]" title={order.observation || 'Sem observação'}>
                              {order.observation || <span className="text-muted-foreground">Sem observação</span>}
                            </span>
                          </div>
                        )}
                      </TableCell>
                      
                      {/* Ações */}
                      <TableCell className="px-3 py-3">
                        <div className="flex items-center justify-center gap-1">
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => { setEditingOrder(order); setEditOrderOpen(true); }} title="Editar">
                            <Edit className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0"
                            onClick={async () => {
                              const withItems = await ensureOrderCartItems(order);
                              setViewingOrder(withItems);
                              setViewOrderOpen(true);
                            }}
                            title="Visualizar"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          {order.is_cancelled ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 w-7 p-0 text-amber-600 hover:text-amber-700"
                              onClick={() => toggleCancelledStatus(order.id, true)}
                              title="Reverter cancelamento"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </Button>
                          ) : !order.is_paid ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                              onClick={() => toggleCancelledStatus(order.id, false)}
                              title="Cancelar pedido"
                            >
                              <Ban className="h-3.5 w-3.5" />
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
            </div>

            
            {/* Rodapé da lista: resumo, "por página" e navegação entre páginas */}
            {filteredOrders.length > 0 && (
              <div className="p-4 border-t bg-muted/30">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="text-sm text-muted-foreground">
                    {loadingRest ? 'Carregando o restante dos pedidos… (totais e contagem ainda parciais)' : <>
                    Mostrando {startIndex + 1}-{Math.min(endIndex, filteredOrders.length)} de {filteredOrders.length} pedidos | 
                    Pagos: {paidOrdersCount} | 
                    Pendentes: {unpaidOrdersCount} |
                    Total: {formatCurrencyLocal(totalSalesValue)}</>}
                  </div>
                  
                  <div className="flex items-center gap-2">
                    <Select value={String(itemsPerPage)} onValueChange={(v) => { setItemsPerPage(Number(v)); setCurrentPage(1); }}>
                      <SelectTrigger className="w-20 h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="10">10</SelectItem>
                        <SelectItem value="25">25</SelectItem>
                        <SelectItem value="50">50</SelectItem>
                        <SelectItem value="100">100</SelectItem>
                      </SelectContent>
                    </Select>
                    <span className="text-xs text-muted-foreground">por página</span>
                    
                    <div className="flex items-center gap-1 ml-4">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 w-8 p-0"
                        onClick={() => setCurrentPage(1)}
                        disabled={currentPage === 1}
                      >
                        <ChevronsLeft className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 w-8 p-0"
                        onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                        disabled={currentPage === 1}
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <span className="text-sm px-2">
                        {currentPage} / {totalPages || 1}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 w-8 p-0"
                        onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                        disabled={currentPage === totalPages || totalPages === 0}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 w-8 p-0"
                        onClick={() => setCurrentPage(totalPages)}
                        disabled={currentPage === totalPages || totalPages === 0}
                      >
                        <ChevronsRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Diálogos compartilhados de editar e ver pedido (ao salvar recarregam a lista) */}
        <EditOrderDialog 
          open={editOrderOpen}
          onOpenChange={setEditOrderOpen}
          order={editingOrder}
          onOrderUpdated={loadOrders}
        />

        <ViewOrderDialog 
          open={viewOrderOpen}
          onOpenChange={setViewOrderOpen}
          order={viewingOrder}
          onOrderUpdated={loadOrders}
        />

        {/* Diálogo de confirmação de pagamento */}
        <AlertDialog open={paymentConfirmDialog.open} onOpenChange={(open) => setPaymentConfirmDialog({ open, orderId: open ? paymentConfirmDialog.orderId : null })}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogDescription className="text-base">
                Deseja marcar esse pedido como pago manualmente?
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={confirmMarkAsPaid}>Confirmar</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {confirmDialogElement}
      </div>
    </div>
  </div>
  );
};

export default Pedidos;
