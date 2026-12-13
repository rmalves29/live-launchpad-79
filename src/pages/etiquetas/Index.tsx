/**
 * Tela "Etiquetas de Envio" (painel da loja, rota /etiquetas).
 * Lista os pedidos PAGOS (últimos 10 dias, um dia escolhido ou busca por nome) e, para cada um, permite:
 * criar remessa, comprar frete, imprimir/baixar etiqueta, consultar status, cancelar remessa, editar CPF e código de rastreio.
 * Cada transportadora tem sua Edge Function (SHIPPING_LABEL_PROVIDERS): melhor-envio-labels, mandae-labels, mandabem-labels,
 * frenet-labels, superfrete-labels e correios-labels. A transportadora do pedido é a gravada no checkout (orders.shipping_provider);
 * pedidos antigos usam a integração de frete ativa da empresa.
 * Tabelas lidas/alteradas: orders, cart_items (+ products), customers (CPF e endereço) e webhook_logs (aba Logs, só super_admin).
 * Etiquetas dos Correios em lote (PDF A4 ou Zebra) usam src/lib/correios-labels-download.ts.
 * A mensagem de rastreio no WhatsApp NÃO sai daqui: só quando a transportadora confirma a postagem (tracking_posted).
 */
import { useState, useEffect } from 'react';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { baixarEtiquetasCorreios, lerFormatoSalvo, salvarFormato, type FormatoEtiqueta } from '@/lib/correios-labels-download';
import { Package, Printer, Send, Loader2, Truck, MapPin, User, Phone, Copy, CheckCircle, CalendarIcon, FileText, RefreshCw, Settings, AlertCircle, ExternalLink, Pencil, Save, X, Square, CheckSquare, Ban, RotateCcw } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { toast } from 'sonner';
import { formatCurrency, cn } from '@/lib/utils';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useAuth } from '@/hooks/useAuth';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { getActiveShippingIntegration, type ShippingProvider } from '@/lib/shipping-utils';
import { getBrasiliaDate, getBrasiliaDateISO, getBrasiliaDayBoundsISO, toBrasiliaDateISO, formatBrasiliaDate, formatBrasiliaDateTime } from '@/lib/date-utils';

/** Pedido como esta tela usa: dados do pedido + endereço/CPF completados pelo cadastro do cliente + itens do carrinho. */
interface Order {
  id: number;
  unique_order_id: string;
  customer_name: string;
  customer_phone: string;
  customer_cep: string;
  customer_street: string;
  customer_number: string;
  customer_complement: string;
  customer_city: string;
  customer_state: string;
  total_amount: number;
  created_at: string;
  event_type: string;
  event_date: string;
  melhor_envio_shipment_id?: string;
  melhor_envio_tracking_code?: string;
  tracking_posted?: boolean;
  items?: any[];
  customer_cpf?: string; // CPF do cliente (buscado da tabela customers)
  observation?: string; // Campo de observação do pedido
  shipping_provider?: string | null;
}


// Validar dados obrigatórios para criar remessa (incluindo CPF)
const validateOrderForShipment = (order: Order): { valid: boolean; missingFields: string[] } => {
  const missingFields: string[] = [];
  
  if (!order.customer_name) missingFields.push('Nome do cliente');
  if (!order.customer_cep) missingFields.push('CEP');
  if (!order.customer_street) missingFields.push('Rua');
  if (!order.customer_city) missingFields.push('Cidade');
  if (!order.customer_state) missingFields.push('Estado');
  // CPF é opcional - não bloqueia mais o envio
  // if (!order.customer_cpf) missingFields.push('CPF do cliente');
  
  return {
    valid: missingFields.length === 0,
    missingFields
  };
};

/** Registro de chamada a uma transportadora (tabela webhook_logs), mostrado na aba Logs. */
interface IntegrationLog {
  id: string;
  created_at: string;
  webhook_type: string;
  status_code: number;
  payload: {
    order_id?: number;
    action?: string;
    request?: any;
  };
  response: string;
  error_message?: string;
}

// Config centralizada por provider — para adicionar um novo método basta acrescentar
// uma entrada aqui com { label, functionName, createAction }. O botão "Criar Remessa"
// da tela de Etiquetas passa a suportá-lo automaticamente.
export const SHIPPING_LABEL_PROVIDERS: Record<string, { label: string; functionName: string; createAction: string } | undefined> = {
  melhor_envio: { label: 'Melhor Envio', functionName: 'melhor-envio-labels', createAction: 'create_shipment' },
  mandae: { label: 'Mandae', functionName: 'mandae-labels', createAction: 'create_order' },
  mandabem: { label: 'Manda Bem', functionName: 'mandabem-labels', createAction: 'create_order' },
  frenet: { label: 'Frenet', functionName: 'frenet-labels', createAction: 'create_shipping' },
  superfrete: { label: 'SuperFrete', functionName: 'superfrete-labels', createAction: 'create_shipment' },
  // Correios (contrato direto): pré-postagem + etiqueta pela API dos Correios. A etiqueta não tem prazo: fica ativa até os Correios cancelarem.
  correios: { label: 'Correios', functionName: 'correios-labels', createAction: 'create_shipment' },
};

/** Nome bonito de cada transportadora (inclui Correios e Meus Correios). */
const SHIPPING_PROVIDER_LABELS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(SHIPPING_LABEL_PROVIDERS).map(([k, v]) => [k, v!.label])),
  correios: 'Correios',
  meuscorreios: 'Meus Correios',
};

/** Componente da tela de etiquetas. */
const Etiquetas = () => {
  // ===== Seção: Estado da tela =====
  const { isSuperAdmin } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingOrders, setProcessingOrders] = useState<Set<number>>(new Set());
  const [dateFilter, setDateFilter] = useState<Date | undefined>(undefined);
  const [activeTab, setActiveTab] = useState('etiquetas');
  const [syncingAll, setSyncingAll] = useState(false);
  
  // Busca por nome do cliente
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchMode, setIsSearchMode] = useState(false);
  
  // Estado para edição de código de rastreio
  const [editingTrackingOrderId, setEditingTrackingOrderId] = useState<number | null>(null);
  const [editingTrackingCode, setEditingTrackingCode] = useState('');
  const [savingTracking, setSavingTracking] = useState(false);
  
  // Estado para edição de CPF do cliente
  const [editingCpfOrderId, setEditingCpfOrderId] = useState<number | null>(null);
  const [editingCpf, setEditingCpf] = useState('');
  const [savingCpf, setSavingCpf] = useState(false);
  
  // Estado para seleção de pedidos em lote
  const [selectedOrders, setSelectedOrders] = useState<Set<number>>(new Set());
  // Etiquetas (PDF) a baixar: pedidos que já têm remessa dos Correios
  const [labelSelection, setLabelSelection] = useState<Set<number>>(new Set());
  const [downloadingLabels, setDownloadingLabels] = useState(false);
  const [formatoEtiqueta, setFormatoEtiqueta] = useState<FormatoEtiqueta>(lerFormatoSalvo);
  const trocarFormatoEtiqueta = (f: FormatoEtiqueta) => {
    setFormatoEtiqueta(f);
    salvarFormato(f);
  };
  const [batchProcessing, setBatchProcessing] = useState(false);
  
  // Estado para cancelamento de remessa
  const [cancellingOrders, setCancellingOrders] = useState<Set<number>>(new Set());

  // Filtro por status da remessa
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'ready' | 'shipped'>('all');
  

  // Logs state (só usado por super_admin)
  const [logs, setLogs] = useState<IntegrationLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [selectedLog, setSelectedLog] = useState<IntegrationLog | null>(null);
  
  // ===== Seção: Qual transportadora cuida de cada pedido =====
  // Estado para integração de frete ativa
  const [activeShippingProvider, setActiveShippingProvider] = useState<ShippingProvider>(null);
  const activeProviderLabel = activeShippingProvider ? SHIPPING_PROVIDER_LABELS[activeShippingProvider] : 'integração de frete';
  const isProviderHandledInLabelsPage = !!activeShippingProvider && !!SHIPPING_LABEL_PROVIDERS[activeShippingProvider];
  const isCorreiosProvider = activeShippingProvider === 'correios' || activeShippingProvider === 'meuscorreios';

  // Transportadora de um pedido: a gravada no checkout (shipping_provider).
  // Pedidos antigos não têm esse campo e seguem usando a integração ativa da empresa.
  const providerOfOrder = (order?: { shipping_provider?: string | null } | null): ShippingProvider =>
    ((order?.shipping_provider as ShippingProvider) || activeShippingProvider || null);
  const isOrderHandledHere = (order?: any) => {
    const p = providerOfOrder(order);
    return !!p && !!SHIPPING_LABEL_PROVIDERS[p];
  };
  const isOrderCorreios = (order?: any) => {
    const p = providerOfOrder(order);
    return p === 'correios' || p === 'meuscorreios';
  };
  const orderProviderLabel = (order?: any) => {
    const p = providerOfOrder(order);
    return p ? SHIPPING_PROVIDER_LABELS[p] : 'integração de frete';
  };

  /** Abre a tela de Integrações (onde ficam as configurações/etiquetas de algumas transportadoras). */
  const openIntegrationsPage = () => {
    window.location.assign('/integracoes');
  };

  /** Mensagem para quando a transportadora não tem ações nesta tela (ou não há integração ativa). */
  const getUnsupportedProviderMessage = (provider: ShippingProvider = activeShippingProvider) => {
    const label = provider ? SHIPPING_PROVIDER_LABELS[provider] : 'integração de frete';
    if (provider === 'correios' || provider === 'meuscorreios') {
      return `As etiquetas do ${label} são geradas na aba Integrações.`;
    }

    if (!provider) {
      return 'Nenhuma integração de frete ativa. Configure uma integração antes de criar remessas.';
    }

    return `Esta tela não oferece ações para ${label}.`;
  };

  // ===== Seção: Carregar pedidos e logs =====
  // Ao abrir / trocar a data / sair da busca: recarrega os pedidos e descobre a integração de frete ativa.
  useEffect(() => {
    if (!isSearchMode) {
      loadPaidOrders();
    }
    // Carregar integração ativa
    const tenantId = supabaseTenant.getTenantId();
    if (tenantId) {
      getActiveShippingIntegration(tenantId).then(({ provider }) => {
        console.log('📦 [ETIQUETAS] Integração de frete ativa:', provider);
        setActiveShippingProvider(provider);
      });
    }
  }, [dateFilter, isSearchMode]);

  // Abre a aba Logs → carrega os logs.
  useEffect(() => {
    if (activeTab === 'logs') {
      loadLogs();
    }
  }, [activeTab]);

  /** Carrega os pedidos pagos (do dia escolhido ou dos últimos 10 dias) com itens e dados do cliente (CPF, endereço). */
  const loadPaidOrders = async () => {
    console.log('🔄 Carregando pedidos pagos...');
    setLoading(true);
    try {
      let query = supabaseTenant
        .from('orders')
        .select('*')
        .eq('is_paid', true);

      // Aplicar filtro de data se selecionada, senão usar últimos 10 dias
      if (dateFilter) {
        const dateISO = toBrasiliaDateISO(dateFilter);
        const { start, end } = getBrasiliaDayBoundsISO(dateISO);

        query = query
          .gte('created_at', start)
          .lte('created_at', end);
      } else {
        // Padrão: últimos 10 dias
        const base = getBrasiliaDate();
        base.setDate(base.getDate() - 10);
        const tenDaysAgoISO = toBrasiliaDateISO(base);
        const { start } = getBrasiliaDayBoundsISO(tenDaysAgoISO);

        query = query.gte('created_at', start);
      }

      const { data, error } = await query.order('created_at', { ascending: false });

      if (error) {
        console.error('❌ Erro na query de pedidos:', error);
        throw error;
      }

      console.log('✅ Pedidos carregados:', data?.length || 0);
      
      if (!data || data.length === 0) {
        setOrders([]);
        return;
      }
      
      // Buscar todos os itens de carrinho de uma vez (otimização)
      const cartIds = data.filter(o => o.cart_id).map(o => o.cart_id);
      let allCartItems: any[] = [];
      
      if (cartIds.length > 0) {
        const { data: cartItemsData } = await supabaseTenant
          .from('cart_items')
          .select(`
            id,
            cart_id,
            qty,
            unit_price,
            product_name,
            product_code,
            product:products(name, code, image_url)
          `)
          .in('cart_id', cartIds);
        
        allCartItems = cartItemsData || [];
      }
      
      // Buscar dados de clientes (sempre buscar CPF para todos)
      const allPhones = data.map(o => o.customer_phone);
      
      let customersMap: Record<string, any> = {};
      
      if (allPhones.length > 0) {
        const { data: customersData } = await supabaseTenant
          .from('customers')
          .select('phone, name, cpf, cep, street, number, complement, neighborhood, city, state')
          .in('phone', allPhones);
        
        if (customersData) {
          customersMap = customersData.reduce((acc, c) => {
            acc[c.phone] = c;
            return acc;
          }, {} as Record<string, any>);
        }
      }
      
      // Montar os pedidos com itens e dados de clientes (incluindo CPF)
      const ordersWithItems = data.map(order => {
        const items = allCartItems.filter(item => item.cart_id === order.cart_id);
        const customer = customersMap[order.customer_phone];
        
        return {
          ...order,
          items,
          customer_name: order.customer_name || customer?.name,
          customer_cep: order.customer_cep || customer?.cep,
          customer_street: order.customer_street || customer?.street,
          customer_number: order.customer_number || customer?.number,
          customer_complement: order.customer_complement || customer?.complement,
          customer_city: order.customer_city || customer?.city,
          customer_state: order.customer_state || customer?.state,
          customer_cpf: customer?.cpf, // Sempre buscar o CPF do cliente
          observation: order.observation, // Incluir observation para verificar frete
        };
      });

      console.log('✅ Pedidos com itens carregados:', ordersWithItems.length);
      setOrders(ordersWithItems);
    } catch (error: any) {
      console.error('❌ Erro ao carregar pedidos:', error);
      toast.error(error?.message || 'Erro ao carregar pedidos pagos');
    } finally {
      setLoading(false);
    }
  };

  // Busca de pedidos por nome do cliente
  /** Busca até 100 pedidos pagos pelo nome da cliente (qualquer data), com itens e dados do cliente. */
  // ATENÇÃO: o campo de busca diz "pedido, cliente ou código de rastreio", mas aqui só procura pelo nome da cliente.
  const searchOrders = async () => {
    if (!searchQuery.trim()) {
      toast.error('Digite o nome do cliente para buscar');
      return;
    }
    
    setLoading(true);
    setIsSearchMode(true);
    
    try {
      const { data, error } = await supabaseTenant
        .from('orders')
        .select('*')
        .eq('is_paid', true)
        .ilike('customer_name', `%${searchQuery.trim()}%`)
        .order('created_at', { ascending: false })
        .limit(100);
      
      if (error) throw error;
      
      if (!data || data.length === 0) {
        setOrders([]);
        toast.info('Nenhum pedido encontrado para este cliente');
        return;
      }
      
      // Buscar itens e dados de clientes (mesma lógica otimizada)
      const cartIds = data.filter(o => o.cart_id).map(o => o.cart_id);
      let allCartItems: any[] = [];
      
      if (cartIds.length > 0) {
        const { data: cartItemsData } = await supabaseTenant
          .from('cart_items')
          .select(`id, cart_id, qty, unit_price, product_name, product_code, product:products(name, code, image_url)`)
          .in('cart_id', cartIds);
        allCartItems = cartItemsData || [];
      }
      
      // Buscar dados de clientes (sempre buscar CPF para todos)
      const allPhones = data.map(o => o.customer_phone);
      let customersMap: Record<string, any> = {};
      
      if (allPhones.length > 0) {
        const { data: customersData } = await supabaseTenant
          .from('customers')
          .select('phone, name, cpf, cep, street, number, complement, neighborhood, city, state')
          .in('phone', allPhones);
        if (customersData) {
          customersMap = customersData.reduce((acc, c) => { acc[c.phone] = c; return acc; }, {} as Record<string, any>);
        }
      }
      
      const ordersWithItems = data.map(order => {
        const items = allCartItems.filter(item => item.cart_id === order.cart_id);
        const customer = customersMap[order.customer_phone];
        return {
          ...order,
          items,
          customer_name: order.customer_name || customer?.name,
          customer_cep: order.customer_cep || customer?.cep,
          customer_street: order.customer_street || customer?.street,
          customer_number: order.customer_number || customer?.number,
          customer_complement: order.customer_complement || customer?.complement,
          customer_city: order.customer_city || customer?.city,
          customer_state: order.customer_state || customer?.state,
          customer_cpf: customer?.cpf, // Sempre buscar o CPF do cliente
          observation: order.observation, // Incluir observation
        };
      });

      setOrders(ordersWithItems);
      toast.success(`${ordersWithItems.length} pedido(s) encontrado(s)`);
    } catch (error: any) {
      console.error('❌ Erro na busca:', error);
      toast.error('Erro ao buscar pedidos');
    } finally {
      setLoading(false);
    }
  };

  // Limpar busca e voltar ao modo padrão
  const clearSearch = () => {
    setSearchQuery('');
    setIsSearchMode(false);
  };

  /** Busca as 100 últimas chamadas às transportadoras (webhook_logs) para a aba Logs. */
  const loadLogs = async () => {
    setLogsLoading(true);
    try {
      const { data, error } = await supabaseTenant
        .from('webhook_logs')
        .select('*')
        .or('webhook_type.like.melhor_envio_%,webhook_type.like.mandae_%,webhook_type.like.mandabem_%,webhook_type.like.frenet_%,webhook_type.like.superfrete_%')
        .order('created_at', { ascending: false })
        .limit(100);


      if (error) throw error;
      setLogs(data || []);
    } catch (error: any) {
      console.error('Erro ao carregar logs:', error);
      toast.error('Erro ao carregar logs de integração');
    } finally {
      setLogsLoading(false);
    }
  };

  // ===== Seção: Ações por pedido (remessa, frete, etiqueta, status, cancelar) =====
  /** "Criar Remessa": chama a função da transportadora do pedido com a ação de criar envio e recarrega a lista. */
  const sendToShippingProvider = async (orderId: number) => {
    const orderProvider = providerOfOrder(orders.find(o => o.id === orderId));
    const providerName = orderProvider ? SHIPPING_PROVIDER_LABELS[orderProvider] : 'integração de frete';
    console.log(`🚀 [ETIQUETAS] Iniciando envio para ${providerName}:`, { orderId, provider: orderProvider, timestamp: new Date().toISOString() });

    if (!orderProvider || !SHIPPING_LABEL_PROVIDERS[orderProvider]) {
      toast.error(getUnsupportedProviderMessage(orderProvider));
      return;
    }

    setProcessingOrders(prev => new Set(prev).add(orderId));
    
    try {
      // Determinar função e action pela config centralizada
      const cfg = SHIPPING_LABEL_PROVIDERS[orderProvider];
      if (!cfg) {
        toast.error(getUnsupportedProviderMessage(orderProvider));
        return;
      }
      const functionName = cfg.functionName;
      const action = cfg.createAction;
      
      // Chamada à Edge Function da transportadora.
      const requestPayload = {
        action,
        order_id: orderId,
        tenant_id: supabaseTenant.getTenantId()
      };

      console.log(`📦 [ETIQUETAS] Chamando ${functionName}:`, requestPayload);
      
      const { data, error } = await supabaseTenant.functions.invoke(functionName, {
        body: requestPayload
      });

      console.log('📡 [ETIQUETAS] Resposta completa:', { 
        data, 
        error,
        hasData: !!data,
        hasError: !!error,
        dataKeys: data ? Object.keys(data) : [],
        errorKeys: error ? Object.keys(error) : []
      });

      // Erro da função: tenta tirar a mensagem de dentro da resposta para mostrar à pessoa.
      if (error) {
        console.error('❌ [ETIQUETAS] Erro da edge function:', error, 'Data:', data);
        let errorMessage = data?.error || data?.message;
        if (!errorMessage && error.context) {
          try {
            const contextBody = await error.context.json();
            errorMessage = contextBody?.error || contextBody?.message;
          } catch { }
        }
        errorMessage = errorMessage || error.message || `Erro na comunicação: ${JSON.stringify(error)}`;
        throw new Error(errorMessage);
      }

      if (!data) {
        throw new Error('Nenhuma resposta recebida da API');
      }

      // Resposta OK: algumas transportadoras pedem para terminar no painel delas (manual + label_url).
      if (data.success === false) {
        console.error('❌ [ETIQUETAS] Erro na resposta:', data);
        throw new Error(data.error || data.details || 'Erro desconhecido na operação');
      }

      if (data.success === true) {
        console.log('✅ [ETIQUETAS] Remessa criada com sucesso:', data);
        if (data.manual && data.label_url) {
          toast.success(data.message || `Abra o painel do ${providerName} para imprimir a etiqueta.`);
          window.open(data.label_url, '_blank', 'noopener');
        } else {
          toast.success(`Remessa criada no ${providerName} com sucesso!`);
        }
        loadPaidOrders();
      } else {
        if (data.shipment || data.mandae_order_id) {
          console.log('✅ [ETIQUETAS] Remessa criada (sem flag success):', data);
          toast.success(`Remessa criada no ${providerName} com sucesso!`);
          loadPaidOrders();
        } else {
          throw new Error(data.error || 'Resposta inesperada da API');
        }
      }
      
    // Traduz o erro para uma mensagem mais clara.
    } catch (error: any) {
      console.error('❌ [ETIQUETAS] Erro crítico:', {
        message: error.message,
        stack: error.stack,
        orderId: orderId,
        provider: orderProvider,
        timestamp: new Date().toISOString()
      });
      
      let userMessage = `Erro ao enviar para ${providerName}`;
      
      if (error.message) {
        if (error.message.includes('Dados da empresa incompletos')) {
          userMessage = `Erro: ${error.message}`;
        } else if (error.message.includes('Integração')) {
          userMessage = `Erro de integração: ${error.message}`;
        } else if (error.message.includes('token')) {
          userMessage = `Erro de autorização: Refaça a configuração do ${providerName}`;
        } else {
          userMessage = `Erro: ${error.message}`;
        }
      }
      
      toast.error(userMessage);
    } finally {
      setProcessingOrders(prev => {
        const newSet = new Set(prev);
        newSet.delete(orderId);
        return newSet;
      });
    }
  };

  // Cancelar remessa — roteia por provider ativo / prefixo do shipment_id
  /** Cancela a remessa: descobre a transportadora pelo prefixo do id da remessa (mandae_, frenet_...) ou pelo pedido. */
  const cancelShipment = async (orderId: number) => {
    console.log('🗑️ [ETIQUETAS] Cancelando remessa:', { orderId });

    setCancellingOrders(prev => new Set(prev).add(orderId));

    try {
      const order = orders.find(o => o.id === orderId);
      const shipId: string = order?.melhor_envio_shipment_id || '';

      let providerKey: string | null = null;
      if (shipId.startsWith('mandae_')) providerKey = 'mandae';
      else if (shipId.startsWith('mandabem_')) providerKey = 'mandabem';
      else if (shipId.startsWith('frenet_')) providerKey = 'frenet';
      else if (shipId.startsWith('superfrete_')) providerKey = 'superfrete';
      else providerKey = providerOfOrder(order) || 'melhor_envio';

      const cancelActionByProvider: Record<string, string> = {
        mandae: 'cancel_order',
        mandabem: 'cancel_order',
        frenet: 'cancel_shipping',
        superfrete: 'cancel_shipment',
        melhor_envio: 'cancel_shipment',
      };
      const cfg = SHIPPING_LABEL_PROVIDERS[providerKey];
      const functionName = cfg?.functionName || 'melhor-envio-labels';
      const action = cancelActionByProvider[providerKey] || 'cancel_shipment';

      const { data, error } = await supabaseTenant.functions.invoke(functionName, {
        body: {
          action,
          order_id: orderId,
          tenant_id: supabaseTenant.getTenantId()
        }
      });

      if (error) {
        console.error('❌ [ETIQUETAS] Erro ao cancelar remessa:', error, 'Data:', data);
        let errorMessage = data?.error || data?.message;
        if (!errorMessage && error.context) {
          try {
            const contextBody = await error.context.json();
            errorMessage = contextBody?.error || contextBody?.message;
          } catch { }
        }
        errorMessage = errorMessage || error.message || 'Erro ao cancelar remessa';
        throw new Error(errorMessage);
      }

      if (data?.success) {
        toast.success('Remessa cancelada! Agora você pode criar uma nova.');
        loadPaidOrders();
      } else {
        throw new Error(data?.error || 'Erro desconhecido ao cancelar remessa');
      }
    } catch (error: any) {
      console.error('❌ [ETIQUETAS] Erro ao cancelar remessa:', error);
      toast.error(`Erro ao cancelar remessa: ${error.message}`);
    } finally {
      setCancellingOrders(prev => {
        const newSet = new Set(prev);
        newSet.delete(orderId);
        return newSet;
      });
    }
  };


  // Comprar frete — roteia por provider ativo (Melhor Envio, Frenet, etc.)
  /** "Comprar Frete": paga/gera a etiqueta na transportadora (Mandae e Manda Bem já geram sozinhas ao criar). */
  const buyShipment = async (orderId: number) => {
    const order = orders.find(o => o.id === orderId);
    const isMandae = order?.melhor_envio_shipment_id?.startsWith('mandae_');
    const isMandaBem = order?.melhor_envio_shipment_id?.startsWith('mandabem_');

    if (isMandae) {
      toast.info('A Mandae gera a etiqueta automaticamente ao criar o pedido.');
      return;
    }

    if (isMandaBem) {
      toast.info('O Manda Bem gera a etiqueta automaticamente ao criar o envio.');
      return;
    }

    // Detecta provider ativo (com fallback pelo prefixo do shipment_id)
    let providerKey: string | null = providerOfOrder(order) || null;
    const shipId: string = order?.melhor_envio_shipment_id || '';
    if (shipId.startsWith('frenet_')) providerKey = 'frenet';
    else if (shipId.startsWith('superfrete_')) providerKey = 'superfrete';

    const cfg = providerKey ? SHIPPING_LABEL_PROVIDERS[providerKey] : undefined;
    const functionName = cfg?.functionName || 'melhor-envio-labels';
    const action = cfg ? cfg.createAction : 'buy_shipment';
    const providerLabel = cfg?.label || 'Melhor Envio';

    setProcessingOrders(prev => new Set(prev).add(orderId));

    try {
      const { data, error } = await supabaseTenant.functions.invoke(functionName, {
        body: {
          action,
          order_id: orderId,
          tenant_id: supabaseTenant.getTenantId()
        }
      });

      if (error) {
        console.error('❌ [ETIQUETAS] Erro ao comprar frete:', error, 'Data:', data);
        let errorMessage = data?.error || data?.message;
        if (!errorMessage && error.context) {
          try {
            const contextBody = await error.context.json();
            errorMessage = contextBody?.error || contextBody?.message;
          } catch { }
        }
        errorMessage = errorMessage || error.message || 'Erro ao comprar frete';
        throw new Error(errorMessage);
      }

      if (data?.success) {
        const trackingCode = data.tracking_code;
        if (data.manual && data.label_url) {
          window.open(data.label_url, '_blank');
          toast.success(`Abra o painel ${providerLabel} para finalizar/pagar a etiqueta.`);
        } else if (trackingCode) {
          toast.success(`Frete comprado! Código de rastreio: ${trackingCode}`);
        } else {
          toast.success(`Frete comprado no ${providerLabel}!`);
        }
        loadPaidOrders();
      } else {
        throw new Error(data?.error || 'Erro desconhecido');
      }
    } catch (error: any) {
      console.error('Erro ao comprar frete:', error);
      toast.error(`Erro ao comprar frete: ${error.message}`);
    } finally {
      setProcessingOrders(prev => {
        const newSet = new Set(prev);
        newSet.delete(orderId);
        return newSet;
      });
    }
  };

  // Imprimir etiqueta — roteia por provider ativo / prefixo do shipment_id
  /** "Imprimir Etiqueta": abre/baixa o PDF da etiqueta conforme a transportadora do pedido. */
  const printLabel = async (orderId: number) => {
    const order = orders.find(o => o.id === orderId);
    const shipId: string = order?.melhor_envio_shipment_id || '';

    setProcessingOrders(prev => new Set(prev).add(orderId));

    try {
      // Mandae: página de rastreio pública contém a etiqueta
      if (shipId.startsWith('mandae_')) {
        const mandaeId = shipId.replace('mandae_', '');
        window.open(`https://rastreae.com.br/${mandaeId}`, '_blank');
        toast.success('Abrindo página de rastreamento da Mandae');
        return;
      }

      // Manda Bem: a etiqueta fica disponível no painel/rastreio
      if (shipId.startsWith('mandabem_')) {
        const code = order?.melhor_envio_tracking_code;
        if (code) {
          window.open(`https://www.linkcorreios.com.br/${code}`, '_blank');
          toast.success('Abrindo rastreamento do envio Manda Bem');
        } else {
          toast.info('Etiqueta disponível no painel do Manda Bem.');
        }
        return;
      }

      // Decide provider e função
      let providerKey: string | null = null;
      if (shipId.startsWith('frenet_')) providerKey = 'frenet';
      else if (shipId.startsWith('superfrete_')) providerKey = 'superfrete';
      else providerKey = providerOfOrder(order) || 'melhor_envio';

      const cfg = SHIPPING_LABEL_PROVIDERS[providerKey];
      const functionName = cfg?.functionName || 'melhor-envio-labels';

      // Correios: mesmo caminho do "Baixar selecionadas" (um PDF, A4 ou Zebra), que baixa o arquivo direto
      if (providerKey === 'correios' && /^PR/i.test(shipId)) {
        await baixarEtiquetasCorreios(
          (body) => supabaseTenant.functions.invoke('correios-labels', { body }),
          supabaseTenant.getTenantId(),
          [orderId],
          () => toast.info('Os Correios ainda estão gerando a etiqueta. Aguardando mais um pouco…'),
          formatoEtiqueta,
        );
        toast.success('Etiqueta e declaração de conteúdo baixadas no mesmo PDF!');
        return;
      }

      // Correios: a etiqueta é gerada de forma assíncrona e às vezes demora mais
      // de um minuto. A função devolve "pending" com o id do recibo antes de
      // estourar o tempo, e aqui continuamos esperando o MESMO recibo.
      let idRecibo: string | undefined;
      let data: any = null;
      let error: any = null;
      for (let rodada = 1; rodada <= 4; rodada++) {
        ({ data, error } = await supabaseTenant.functions.invoke(functionName, {
          body: {
            action: 'get_label',
            order_id: orderId,
            tenant_id: supabaseTenant.getTenantId(),
            ...(idRecibo ? { id_recibo: idRecibo } : {}),
          }
        }));
        if (error || !data?.pending || !data?.id_recibo) break;
        idRecibo = data.id_recibo;
        if (rodada < 4) toast.info('Os Correios ainda estão gerando a etiqueta. Aguardando mais um pouco…');
      }
      if (!error && data?.pending) {
        throw new Error('Os Correios ainda não terminaram de gerar a etiqueta. Tente imprimir de novo em alguns minutos.');
      }

      if (error) {
        console.error('❌ [ETIQUETAS] Erro ao gerar etiqueta:', error, 'Data:', data);
        let errorMessage = data?.error || data?.message;
        if (!errorMessage && error.context) {
          try {
            const contextBody = await error.context.json();
            errorMessage = contextBody?.error || contextBody?.message;
          } catch { }
        }
        errorMessage = errorMessage || error.message || 'Erro ao gerar etiqueta';
        throw new Error(errorMessage);
      }

      let url = data?.data?.url || data?.label_url || data?.url;
      if (!url && data?.success && data?.labelPdfBase64) {
        // Correios: o PDF vem em base64; abre como arquivo
        const bytes = Uint8Array.from(atob(data.labelPdfBase64), (c) => c.charCodeAt(0));
        url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      }
      if (data?.success && url) {
        window.open(url, '_blank', 'noopener');
        if (data.manual) {
          toast.success(`Abra o painel ${cfg?.label || 'do provedor'} para imprimir a etiqueta.`);
        } else {
          toast.success('Etiqueta gerada com sucesso!');
        }
      } else {
        throw new Error(data?.error || 'Erro ao gerar etiqueta');
      }
    } catch (error: any) {
      console.error('Erro ao imprimir etiqueta:', error);
      toast.error(`Erro ao imprimir etiqueta: ${error.message}`);
    } finally {
      setProcessingOrders(prev => {
        const newSet = new Set(prev);
        newSet.delete(orderId);
        return newSet;
      });
    }
  };

  /** Copia o código de rastreio. */
  const copyTrackingCode = (trackingCode: string) => {
    navigator.clipboard.writeText(trackingCode);
    toast.success('Código de rastreio copiado!');
  };

  // Consultar status de um pedido específico (suporta Melhor Envio e Mandae)
  /** "Consultar Status": pergunta à transportadora se já tem rastreio e recarrega a lista. */
  // ATENÇÃO: fora Mandae/Manda Bem, sempre chama melhor-envio-labels, mesmo se o pedido for Frenet ou SuperFrete.
  const checkOrderStatus = async (orderId: number) => {
    const order = orders.find(o => o.id === orderId);
    const isMandae = order?.melhor_envio_shipment_id?.startsWith('mandae_');
    const isMandaBem = order?.melhor_envio_shipment_id?.startsWith('mandabem_');
    
    setProcessingOrders(prev => new Set(prev).add(orderId));
    
    try {
      const functionName = isMandaBem ? 'mandabem-labels' : isMandae ? 'mandae-labels' : 'melhor-envio-labels';
      const action = (isMandae || isMandaBem) ? 'get_tracking' : 'get_status';
      
      const { data, error } = await supabaseTenant.functions.invoke(functionName, {
        body: {
          action,
          order_id: orderId,
          tenant_id: supabaseTenant.getTenantId()
        }
      });

      if (error) {
        console.error('❌ [ETIQUETAS] Erro ao consultar status:', error, 'Data:', data);
        let errorMessage = data?.error || data?.message;
        if (!errorMessage && error.context) {
          try {
            const contextBody = await error.context.json();
            errorMessage = contextBody?.error || contextBody?.message;
          } catch { }
        }
        errorMessage = errorMessage || error.message || 'Erro ao consultar status';
        throw new Error(errorMessage);
      }

      if (data.success) {
        const trackingCode = isMandae ? data.tracking?.trackingCode : data.tracking;
        if (trackingCode) {
          toast.success(`Tracking encontrado: ${trackingCode}`);
        } else {
          toast.info(`Status: ${data.status || 'Sem tracking disponível ainda'}`);
        }
        loadPaidOrders();
      } else {
        throw new Error(data.error || 'Erro desconhecido');
      }
    } catch (error: any) {
      console.error('Erro ao consultar status:', error);
      toast.error(`Erro ao consultar status: ${error.message}`);
    } finally {
      setProcessingOrders(prev => {
        const newSet = new Set(prev);
        newSet.delete(orderId);
        return newSet;
      });
    }
  };

  // ===== Seção: Edição de CPF e código de rastreio =====
  // Iniciar edição do código de rastreio
  const startEditingTracking = (orderId: number, currentCode: string) => {
    setEditingTrackingOrderId(orderId);
    setEditingTrackingCode(currentCode || '');
  };

  // Cancelar edição
  const cancelEditingTracking = () => {
    setEditingTrackingOrderId(null);
    setEditingTrackingCode('');
  };

  // Iniciar edição do CPF
  const startEditingCpf = (orderId: number, currentCpf: string) => {
    setEditingCpfOrderId(orderId);
    setEditingCpf(currentCpf || '');
  };

  // Cancelar edição do CPF
  const cancelEditingCpf = () => {
    setEditingCpfOrderId(null);
    setEditingCpf('');
  };

  // Formatar CPF enquanto digita
  /** Formata o CPF como 000.000.000-00 enquanto digita. */
  const formatCpfInput = (value: string) => {
    const numbers = value.replace(/\D/g, '').slice(0, 11);
    if (numbers.length <= 3) return numbers;
    if (numbers.length <= 6) return `${numbers.slice(0, 3)}.${numbers.slice(3)}`;
    if (numbers.length <= 9) return `${numbers.slice(0, 3)}.${numbers.slice(3, 6)}.${numbers.slice(6)}`;
    return `${numbers.slice(0, 3)}.${numbers.slice(3, 6)}.${numbers.slice(6, 9)}-${numbers.slice(9)}`;
  };

  // Salvar CPF do cliente
  /** Salva o CPF no cadastro do cliente (tabela customers, pelo telefone do pedido) e recarrega a lista. */
  const saveCpf = async (orderId: number, customerPhone: string) => {
    const cpfNumbers = editingCpf.replace(/\D/g, '');
    if (cpfNumbers.length !== 11) {
      toast.error('CPF deve ter 11 dígitos');
      return;
    }

    setSavingCpf(true);
    try {
      // Atualizar na tabela customers usando o phone
      const { error } = await supabaseTenant
        .from('customers')
        .update({ cpf: cpfNumbers })
        .eq('phone', customerPhone);

      if (error) throw error;

      toast.success('CPF salvo com sucesso!');
      setEditingCpfOrderId(null);
      setEditingCpf('');
      
      // Recarregar pedidos para atualizar o CPF
      if (isSearchMode) {
        searchOrders();
      } else {
        loadPaidOrders();
      }
    } catch (error: any) {
      console.error('Erro ao salvar CPF:', error);
      toast.error(`Erro ao salvar CPF: ${error.message}`);
    } finally {
      setSavingCpf(false);
    }
  };

  // Salvar código de rastreio editado
  /** Salva o código de rastreio digitado à mão no pedido (não dispara mensagem). */
  const saveTrackingCode = async (orderId: number) => {
    if (!editingTrackingCode.trim()) {
      toast.error('Digite um código de rastreio válido');
      return;
    }

    setSavingTracking(true);
    try {
      const trackingCode = editingTrackingCode.trim();
      
      const { error } = await supabaseTenant
        .from('orders')
        .update({ melhor_envio_tracking_code: trackingCode })
        .eq('id', orderId);

      if (error) throw error;

      // Salvar o código não confirma postagem. A mensagem será disparada
      // automaticamente somente quando a integração confirmar o envio.
      toast.success('Código de rastreio salvo! A mensagem será enviada após a confirmação da postagem.');
      
      setEditingTrackingOrderId(null);
      setEditingTrackingCode('');
      loadPaidOrders();
    } catch (error: any) {
      console.error('Erro ao salvar código de rastreio:', error);
      toast.error(`Erro ao salvar: ${error.message}`);
    } finally {
      setSavingTracking(false);
    }
  };

  // Sincronizar todos os pedidos com remessa no Melhor Envio
  // ===== Seção: Ações em lote =====
  /** "Sincronizar Rastreios": consulta, um por um (pausa de 0,5 s), os pedidos com remessa e sem rastreio. */
  // ATENÇÃO: chama sempre melhor-envio-labels, qualquer que seja a transportadora do pedido.
  const syncAllOrdersStatus = async () => {
    if (!isProviderHandledInLabelsPage) {
      toast.info(getUnsupportedProviderMessage());
      return;
    }

    const ordersWithShipment = orders.filter(o => o.melhor_envio_shipment_id && !o.melhor_envio_tracking_code);
    
    if (ordersWithShipment.length === 0) {
      toast.info('Nenhum pedido pendente de tracking para sincronizar');
      return;
    }

    setSyncingAll(true);
    let updated = 0;
    let errors = 0;

    for (const order of ordersWithShipment) {
      try {
        const { data, error } = await supabaseTenant.functions.invoke('melhor-envio-labels', {
          body: {
            action: 'get_status',
            order_id: order.id,
            tenant_id: supabaseTenant.getTenantId()
          }
        });

        if (!error && data?.success && data?.tracking) {
          updated++;
        }
      } catch (e) {
        errors++;
        console.error(`Erro ao sincronizar pedido ${order.id}:`, e);
      }
      
      // Pequeno delay para não sobrecarregar a API
      await new Promise(resolve => setTimeout(resolve, 500));
    }

    setSyncingAll(false);
    loadPaidOrders();
    
    if (updated > 0) {
      toast.success(`${updated} pedido(s) atualizado(s). A mensagem só será enviada após a confirmação da postagem.`);
    } else if (errors > 0) {
      toast.error(`${errors} erro(s) ao sincronizar. Verifique os logs.`);
    } else {
      toast.info('Nenhum tracking disponível ainda para os pedidos');
    }
  };

  // Seleção para "Criar Remessas em Lote": só pedidos sem remessa (e com endereço completo para marcar todos).
  // Pedidos elegíveis para seleção (pendentes e com dados válidos)
  const selectableOrders = orders.filter(o => !o.melhor_envio_shipment_id);
  const validSelectableOrders = selectableOrders.filter(o => validateOrderForShipment(o).valid);
  
  // Toggle seleção de um pedido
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
  
  // Pedidos com remessa dos Correios (PR...) cuja etiqueta pode ser baixada
  const hasCorreiosLabel = (o: Order) => isOrderCorreios(o) && /^PR/i.test(String(o.melhor_envio_shipment_id || ''));
  const downloadableLabelOrders = orders.filter(hasCorreiosLabel);
  const pendingLabelOrders = downloadableLabelOrders.filter(o => !o.tracking_posted);

  /** Marca/desmarca um pedido para baixar a etiqueta dos Correios. */
  const toggleLabelSelection = (orderId: number) => {
    setLabelSelection(prev => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId); else next.add(orderId);
      return next;
    });
  };

  // Baixa várias etiquetas de uma vez: um PDF com até 30 etiquetas por vez, em A4 ou Zebra
  const downloadLabelsBatch = async (orderIds: number[]) => {
    if (orderIds.length === 0) {
      toast.error('Nenhuma etiqueta para baixar.');
      return;
    }
    setDownloadingLabels(true);
    try {
      const n = await baixarEtiquetasCorreios(
        (body) => supabaseTenant.functions.invoke('correios-labels', { body }),
        supabaseTenant.getTenantId(),
        orderIds,
        (prontas, total) => toast.info(`Os Correios estão gerando as etiquetas: ${prontas} de ${total} prontas. Aguardando…`),
        formatoEtiqueta,
        (pedidos) => toast.warning(`${pedidos.length} pedido(s) ficaram fora do PDF porque já foram postados nos Correios (eles não imprimem mais a etiqueta depois da postagem): ${pedidos.map((n) => `#${n}`).join(', ')}`, { duration: 15000 }),
      );
      toast.success(`${n} etiqueta(s) baixada(s), cada uma seguida da sua declaração de conteúdo.`);
      setLabelSelection(new Set());
    } catch (e: any) {
      toast.error(`Erro ao baixar etiquetas: ${e.message}`);
    } finally {
      setDownloadingLabels(false);
    }
  };

  // Selecionar/desselecionar todos os pedidos válidos
  const toggleSelectAll = () => {
    if (selectedOrders.size === validSelectableOrders.length && validSelectableOrders.length > 0) {
      setSelectedOrders(new Set());
    } else {
      setSelectedOrders(new Set(validSelectableOrders.map(o => o.id)));
    }
  };
  
  // Criar remessas em lote para todos os selecionados
  /** Cria remessa para todos os pedidos marcados, um por vez (pausa de 1 s), pulando os de endereço incompleto. */
  const createBatchShipments = async () => {
    if (!isProviderHandledInLabelsPage && !orders.some(o => selectedOrders.has(o.id) && isOrderHandledHere(o))) {
      toast.error(getUnsupportedProviderMessage());
      return;
    }

    if (selectedOrders.size === 0) {
      toast.error('Selecione pelo menos um pedido');
      return;
    }
    
    setBatchProcessing(true);
    let success = 0;
    let errors = 0;
    const errorMessages: string[] = [];
    
    for (const orderId of selectedOrders) {
      try {
        const order = orders.find(o => o.id === orderId);
        if (!order) continue;
        
        const validation = validateOrderForShipment(order);
        if (!validation.valid) {
          errors++;
          errorMessages.push(`Pedido #${orderId}: ${validation.missingFields.join(', ')}`);
          continue;
        }
        
        // Determinar função e action baseado na integração ativa
        const batchCfg = SHIPPING_LABEL_PROVIDERS[providerOfOrder(order) || 'melhor_envio'];
        const functionName = batchCfg?.functionName || 'melhor-envio-labels';
        const action = batchCfg?.createAction || 'create_shipment';
        
        const { data, error } = await supabaseTenant.functions.invoke(functionName, {
          body: {
            action,
            order_id: orderId,
            tenant_id: supabaseTenant.getTenantId()
          }
        });
        
        if (error || data?.success === false) {
          errors++;
          errorMessages.push(`Pedido #${orderId}: ${data?.error || error?.message || 'Erro desconhecido'}`);
        } else {
          success++;
        }
        
        // Delay para não sobrecarregar a API
        await new Promise(resolve => setTimeout(resolve, 1000));
        
      } catch (e: any) {
        errors++;
        errorMessages.push(`Pedido #${orderId}: ${e.message}`);
      }
    }
    
    setBatchProcessing(false);
    setSelectedOrders(new Set());
    loadPaidOrders();
    
    if (success > 0) {
      toast.success(`${success} remessa(s) criada(s) com sucesso!`);
    }
    if (errors > 0) {
      console.error('Erros no envio em lote:', errorMessages);
      toast.error(`${errors} erro(s). Verifique o console para detalhes.`);
    }
  };

  // ===== Seção: Formatação e situação da remessa =====
  const formatDate = (dateString: string) => {
    return formatBrasiliaDate(dateString);
  };

  const formatDateTime = (dateString: string) => {
    return formatBrasiliaDateTime(dateString);
  };

  /** Formata celular de 11 dígitos como (11) 90000-0000. */
  const formatPhone = (phone: string) => {
    const cleaned = phone.replace(/\D/g, '');
    const match = cleaned.match(/^(\d{2})(\d{5})(\d{4})$/);
    if (match) {
      return `(${match[1]}) ${match[2]}-${match[3]}`;
    }
    return phone;
  };

  /** Situação da remessa do pedido: Pendente, Remessa Criada ou Enviado (postagem confirmada). */
  const getShipmentStatus = (order: Order) => {
    // "Enviado" só depois que a transportadora confirmou a postagem (tracking_posted); só ter o código de rastreio não basta.
    if (order.melhor_envio_tracking_code && order.tracking_posted) {
      return { status: 'shipped', label: 'Enviado', variant: 'default' as const };
    }
    if (order.melhor_envio_shipment_id || order.melhor_envio_tracking_code) {
      return { status: 'ready', label: 'Remessa Criada', variant: 'secondary' as const };
    }
    return { status: 'pending', label: 'Pendente', variant: 'outline' as const };
  };

  /** Etiqueta colorida do código HTTP de um log (sucesso/erro). */
  const getStatusBadge = (statusCode: number) => {
    if (statusCode >= 200 && statusCode < 300) {
      return <Badge className="bg-green-600">Sucesso ({statusCode})</Badge>;
    } else if (statusCode >= 400 && statusCode < 500) {
      return <Badge variant="destructive">Erro Cliente ({statusCode})</Badge>;
    } else if (statusCode >= 500) {
      return <Badge variant="destructive">Erro Servidor ({statusCode})</Badge>;
    }
    return <Badge variant="secondary">{statusCode}</Badge>;
  };

  /** Nome legível da ação registrada no log (só as do Melhor Envio têm nome; as outras mostram o código). */
  const getActionLabel = (webhookType: string) => {
    const actions: Record<string, string> = {
      'melhor_envio_create_shipment': 'Criar Remessa',
      'melhor_envio_buy_shipment': 'Comprar Frete',
      'melhor_envio_get_label': 'Gerar Etiqueta',
      'melhor_envio_get_label_generate': 'Gerar Etiqueta (Generate)',
      'melhor_envio_get_label_print': 'Gerar Etiqueta (Print)',
    };
    return actions[webhookType] || webhookType;
  };

  /** Deixa o JSON da resposta do log bonito (indentado); se não for JSON, mostra como veio. */
  const parseResponse = (response: string) => {
    try {
      return JSON.stringify(JSON.parse(response), null, 2);
    } catch {
      return response;
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  // Filtra os pedidos pelo status selecionado
  const filteredOrders = orders.filter(o => {
    if (statusFilter === 'all') return true;
    const s = getShipmentStatus(o).status;
    return s === statusFilter;
  });

  // ===== Seção: Tela =====
  return (
    <div className="bg-white -mx-4 sm:-mx-6 lg:-mx-8 -my-4 sm:-my-6 lg:-my-8 min-h-screen">
    <div className="max-w-[1600px] mx-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Etiquetas de Envio</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {isProviderHandledInLabelsPage
              ? `Gerencie remessas e rastreamentos via ${activeProviderLabel}`
              : isCorreiosProvider
                ? `Para ${activeProviderLabel}, use o módulo específico na tela de Integrações`
                : 'Gerencie as etiquetas dos pedidos pagos da sua integração de frete'}
          </p>
        </div>

        {/* Botões do topo: sincronizar rastreios, formato e download das etiquetas dos Correios, remessas em lote */}
        {isProviderHandledInLabelsPage && (
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="outline"
              onClick={syncAllOrdersStatus}
              disabled={syncingAll}
            >
              {syncingAll ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : (
                <RefreshCw className="h-4 w-4 mr-2" />
              )}
              Sincronizar Rastreios
            </Button>
            {downloadableLabelOrders.length > 0 && (
              <>
                <label className="flex items-center gap-2 text-sm">
                  Formato:
                  <select
                    className="h-9 rounded-md border bg-background px-2 text-sm"
                    value={formatoEtiqueta}
                    onChange={(e) => trocarFormatoEtiqueta(e.target.value as FormatoEtiqueta)}
                  >
                    <option value="a4">A4 (folha)</option>
                    <option value="zebra">Zebra (100 x 150 mm)</option>
                  </select>
                </label>
                <Button
                  variant="outline"
                  onClick={() => downloadLabelsBatch([...labelSelection].filter(id => downloadableLabelOrders.some(o => o.id === id)))}
                  disabled={labelSelection.size === 0 || downloadingLabels}
                >
                  {downloadingLabels ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Printer className="h-4 w-4 mr-2" />}
                  Baixar selecionadas{labelSelection.size > 0 && ` (${labelSelection.size})`}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => downloadLabelsBatch(pendingLabelOrders.map(o => o.id))}
                  disabled={pendingLabelOrders.length === 0 || downloadingLabels}
                >
                  <Printer className="h-4 w-4 mr-2" />
                  Baixar todas ({pendingLabelOrders.length})
                </Button>
              </>
            )}
            <Button
              onClick={createBatchShipments}
              disabled={selectedOrders.size === 0 || batchProcessing}
            >
              {batchProcessing ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : (
                <Send className="h-4 w-4 mr-2" />
              )}
              Criar Remessas em Lote
              {selectedOrders.size > 0 && ` (${selectedOrders.size})`}
            </Button>
          </div>
        )}
      </div>

      {/* Abas: Etiquetas, Logs (super_admin) e Config Webhook (super_admin + Melhor Envio) */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="etiquetas" className="flex items-center gap-2">
            <Truck className="h-4 w-4" />
            Etiquetas
          </TabsTrigger>
          {isSuperAdmin && isProviderHandledInLabelsPage && (
            <TabsTrigger value="logs" className="flex items-center gap-2">
              <FileText className="h-4 w-4" />
              Logs
            </TabsTrigger>
          )}
          {isSuperAdmin && activeShippingProvider === 'melhor_envio' && (
            <TabsTrigger value="config" className="flex items-center gap-2">
              <Settings className="h-4 w-4" />
              Config Webhook
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="etiquetas" className="space-y-4">
          {/* Aviso para transportadora cujas etiquetas são geradas em Integrações */}
          {isCorreiosProvider && !isProviderHandledInLabelsPage && (
            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Use o módulo específico do {activeProviderLabel}</AlertTitle>
              <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <span>
                  Esta tela ainda usa o fluxo de etiquetas do Melhor Envio/Mandae. Para {activeProviderLabel}, gere as etiquetas em Integrações.
                </span>
                <Button variant="outline" size="sm" onClick={openIntegrationsPage} className="shrink-0">
                  <ExternalLink className="h-4 w-4 mr-2" />
                  Abrir Integrações
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {/* Filtros: busca + status + data */}
          <Card>
            <CardContent className="p-4">
              <div className="grid grid-cols-1 md:grid-cols-[1fr_220px_180px] gap-3 items-center">
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Buscar pedido, cliente ou código de rastreio..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && searchOrders()}
                    className="pl-9"
                  />
                </div>

                <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as any)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Todos os status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos os status</SelectItem>
                    <SelectItem value="pending">Aguardando postagem</SelectItem>
                    <SelectItem value="ready">Remessa Criada</SelectItem>
                    <SelectItem value="shipped">Enviado (postado)</SelectItem>
                  </SelectContent>
                </Select>

                <Input
                  type="date"
                  value={dateFilter ? format(dateFilter, 'yyyy-MM-dd') : ''}
                  onChange={(e) => setDateFilter(e.target.value ? new Date(e.target.value + 'T00:00:00') : undefined)}
                  disabled={isSearchMode}
                />
              </div>

              {(isSearchMode || dateFilter) && (
                <div className="flex items-center gap-2 mt-3">
                  {isSearchMode && (
                    <Badge variant="secondary" className="text-xs">
                      Busca: "{searchQuery}"
                      <button onClick={clearSearch} className="ml-2 hover:text-destructive">
                        <X className="h-3 w-3 inline" />
                      </button>
                    </Badge>
                  )}
                  {dateFilter && !isSearchMode && (
                    <Button variant="ghost" size="sm" onClick={() => setDateFilter(undefined)}>
                      <X className="h-3 w-3 mr-1" /> Limpar data
                    </Button>
                  )}
                  {selectableOrders.length > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={toggleSelectAll}
                      disabled={validSelectableOrders.length === 0}
                      className="ml-auto"
                    >
                      {selectedOrders.size === validSelectableOrders.length && validSelectableOrders.length > 0 ? (
                        <CheckSquare className="h-4 w-4 mr-2" />
                      ) : (
                        <Square className="h-4 w-4 mr-2" />
                      )}
                      {selectedOrders.size > 0 ? `${selectedOrders.size} selecionado(s)` : 'Selecionar todos'}
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Lista de pedidos: um cartão por pedido com Cliente, Endereço, Itens, Observação/Rastreio e Ações */}
          {filteredOrders.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center">
                <Package className="h-16 w-16 mx-auto mb-4 text-muted-foreground" />
                <h3 className="text-lg font-semibold mb-2">Nenhum pedido encontrado</h3>
                <p className="text-muted-foreground">
                  Os pedidos pagos aparecerão aqui para gerar etiquetas de envio.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredOrders.map((order) => {
                const shipmentStatus = getShipmentStatus(order);
                const validation = validateOrderForShipment(order);
                const canSelect = !order.melhor_envio_shipment_id;
                const isSelected = selectedOrders.has(order.id);
                const isMandae = order.melhor_envio_shipment_id?.startsWith('mandae_');

                const statusBadgeClass =
                  shipmentStatus.status === 'shipped'
                    ? 'bg-blue-100 text-blue-700 border-blue-200'
                    : shipmentStatus.status === 'ready'
                      ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
                      : 'bg-amber-100 text-amber-700 border-amber-200';

                const statusBadgeLabel =
                  shipmentStatus.status === 'shipped'
                    ? 'Enviado'
                    : shipmentStatus.status === 'ready'
                      ? 'Remessa criada'
                      : 'Aguardando postagem';

                return (
                  <Card
                    key={order.id}
                    className={cn(
                      "overflow-hidden transition-all hover:shadow-md",
                      isSelected && "ring-2 ring-primary"
                    )}
                  >
                    <CardContent className="p-5">
                      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.2fr_1.2fr_1.3fr_auto] gap-6">
                        {/* CLIENTE */}
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2">
                            {!canSelect && hasCorreiosLabel(order) && (
                              <Checkbox
                                checked={labelSelection.has(order.id)}
                                onCheckedChange={() => toggleLabelSelection(order.id)}
                                disabled={downloadingLabels}
                                className="h-4 w-4"
                                title="Selecionar para baixar a etiqueta"
                              />
                            )}
                            {canSelect && (
                              <Checkbox
                                checked={isSelected}
                                onCheckedChange={() => toggleOrderSelection(order.id)}
                                disabled={!validation.valid || batchProcessing}
                                className="h-4 w-4"
                              />
                            )}
                            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                              Cliente
                            </span>
                          </div>
                          <div className="font-semibold text-foreground">{order.customer_name || '—'}</div>
                          <div className="text-sm text-muted-foreground">{formatPhone(order.customer_phone)}</div>
                          <div className="flex items-center gap-1.5 text-xs">
                            <span className="text-muted-foreground">CPF:</span>
                            {editingCpfOrderId === order.id ? (
                              <div className="flex items-center gap-1">
                                <Input
                                  value={editingCpf}
                                  onChange={(e) => setEditingCpf(formatCpfInput(e.target.value))}
                                  className="h-6 w-28 text-xs font-mono"
                                  maxLength={14}
                                  autoFocus
                                />
                                <Button size="icon" variant="ghost" className="h-5 w-5 text-green-600" onClick={() => saveCpf(order.id, order.customer_phone)} disabled={savingCpf}>
                                  {savingCpf ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                                </Button>
                                <Button size="icon" variant="ghost" className="h-5 w-5 text-destructive" onClick={cancelEditingCpf}>
                                  <X className="h-3 w-3" />
                                </Button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1">
                                {order.customer_cpf ? (
                                  <span className="font-mono">{formatCpfInput(order.customer_cpf)}</span>
                                ) : (
                                  <span className="text-amber-600 font-medium">Não informado</span>
                                )}
                                <Button size="icon" variant="ghost" className="h-5 w-5" onClick={() => startEditingCpf(order.id, order.customer_cpf || '')}>
                                  <Pencil className="h-3 w-3" />
                                </Button>
                              </div>
                            )}
                          </div>
                          <Badge variant="outline" className={cn("mt-1 text-xs font-medium", statusBadgeClass)}>
                            {statusBadgeLabel}
                          </Badge>
                          {!validation.valid && canSelect && (
                            <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 text-[11px]">
                              <AlertCircle className="h-3 w-3 mr-1" />
                              Dados incompletos
                            </Badge>
                          )}
                        </div>

                        {/* ENDEREÇO */}
                        <div className="space-y-1.5">
                          <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                            Endereço
                          </div>
                          {validation.valid ? (
                            <div className="text-sm space-y-0.5">
                              <div>{order.customer_street}{order.customer_number ? `, ${order.customer_number}` : ''}</div>
                              {order.customer_complement && (
                                <div className="text-muted-foreground">{order.customer_complement}</div>
                              )}
                              <div>{order.customer_city} — {order.customer_state}</div>
                              <div className="font-mono text-xs text-muted-foreground">CEP: {order.customer_cep}</div>
                            </div>
                          ) : (
                            <div className="text-sm text-amber-700 flex items-start gap-2">
                              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                              <div>
                                <div className="font-medium">Endereço incompleto</div>
                                <div className="text-xs mt-1">{validation.missingFields.join(', ')}</div>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* ITENS */}
                        <div className="space-y-1.5">
                          <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                            Itens
                          </div>
                          {order.items && order.items.length > 0 ? (
                            <ul className="text-sm space-y-0.5">
                              {order.items.slice(0, 4).map((item, idx) => (
                                <li key={idx}>
                                  • {item.product?.name || item.product_name || 'Produto'}
                                  {item.qty > 1 && <span className="text-muted-foreground"> ({item.qty}x)</span>}
                                </li>
                              ))}
                              {order.items.length > 4 && (
                                <li className="text-xs text-muted-foreground">+ {order.items.length - 4} item(ns)</li>
                              )}
                            </ul>
                          ) : (
                            <div className="text-sm text-muted-foreground">Sem itens</div>
                          )}
                          <div className="text-sm font-semibold pt-1">
                            Total: {formatCurrency(order.total_amount)}
                          </div>
                        </div>

                        {/* OBSERVAÇÃO ou RASTREIO */}
                        <div className="space-y-1.5">
                          {order.melhor_envio_tracking_code ? (
                            <>
                              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                                Rastreio
                              </div>
                              {editingTrackingOrderId === order.id ? (
                                <div className="flex items-center gap-1">
                                  <Input
                                    value={editingTrackingCode}
                                    onChange={(e) => setEditingTrackingCode(e.target.value)}
                                    className="h-7 w-40 text-sm font-mono"
                                    autoFocus
                                  />
                                  <Button size="icon" variant="ghost" className="h-6 w-6 text-green-600" onClick={() => saveTrackingCode(order.id)} disabled={savingTracking}>
                                    {savingTracking ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                                  </Button>
                                  <Button size="icon" variant="ghost" className="h-6 w-6 text-destructive" onClick={cancelEditingTracking}>
                                    <X className="h-3 w-3" />
                                  </Button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-2">
                                  <code className="text-sm font-mono text-primary font-semibold">
                                    {order.melhor_envio_tracking_code}
                                  </code>
                                  <Button size="icon" variant="ghost" className="h-5 w-5" onClick={() => copyTrackingCode(order.melhor_envio_tracking_code!)}>
                                    <Copy className="h-3 w-3" />
                                  </Button>
                                  <Button size="icon" variant="ghost" className="h-5 w-5" onClick={() => startEditingTracking(order.id, order.melhor_envio_tracking_code || '')}>
                                    <Pencil className="h-3 w-3" />
                                  </Button>
                                </div>
                              )}
                              <div className="text-xs text-muted-foreground">
                                Pedido #{order.unique_order_id || order.id} · {formatDate(order.created_at)}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                                Observação
                              </div>
                              {order.observation ? (
                                <div className="text-sm italic text-foreground/80">"{order.observation}"</div>
                              ) : (
                                <div className="text-sm text-muted-foreground italic">Sem observação</div>
                              )}
                              <div className="text-xs text-muted-foreground pt-1">
                                Pedido #{order.unique_order_id || order.id} · {formatDate(order.created_at)}
                              </div>
                            </>
                          )}
                        </div>

                        {/* AÇÕES */}
                        <div className="flex flex-col gap-2 min-w-[180px]">
                          {/* Sem remessa: Criar Remessa */}
                          {!order.melhor_envio_shipment_id && isOrderHandledHere(order) && (
                            <Button
                              onClick={() => sendToShippingProvider(order.id)}
                              disabled={processingOrders.has(order.id) || !validation.valid}
                              size="sm"
                              className="justify-center"
                            >
                              {processingOrders.has(order.id) ? (
                                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                              ) : (
                                <Send className="h-4 w-4 mr-2" />
                              )}
                              Criar Remessa
                            </Button>
                          )}

                          {/* Correios tratado fora desta tela: botão para abrir Integrações */}
                          {!order.melhor_envio_shipment_id && isOrderCorreios(order) && !isOrderHandledHere(order) && (
                            <Button onClick={openIntegrationsPage} variant="outline" size="sm" className="justify-center">
                              <ExternalLink className="h-4 w-4 mr-2" />
                              Abrir {orderProviderLabel(order)}
                            </Button>
                          )}

                          {/* Com remessa (menos Mandae e Correios): Comprar Frete */}
                          {order.melhor_envio_shipment_id && !isMandae && providerOfOrder(order) !== 'correios' && (
                            <Button
                              onClick={() => buyShipment(order.id)}
                              disabled={processingOrders.has(order.id)}
                              variant="outline"
                              size="sm"
                              className="justify-center"
                            >
                              {processingOrders.has(order.id) ? (
                                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                              ) : (
                                <Truck className="h-4 w-4 mr-2" />
                              )}
                              Comprar Frete
                            </Button>
                          )}

                          {/* Com remessa: Imprimir Etiqueta (Mandae: Ver Rastreio) */}
                          {order.melhor_envio_shipment_id && (
                            <Button
                              onClick={() => printLabel(order.id)}
                              disabled={processingOrders.has(order.id)}
                              variant="outline"
                              size="sm"
                              className="justify-center"
                            >
                              {processingOrders.has(order.id) ? (
                                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                              ) : (
                                <Printer className="h-4 w-4 mr-2" />
                              )}
                              {isMandae ? 'Ver Rastreio' : 'Imprimir Etiqueta'}
                            </Button>
                          )}

                          {/* Com remessa (menos Correios): Consultar Status */}
                          {order.melhor_envio_shipment_id && providerOfOrder(order) !== 'correios' && (
                            <Button
                              onClick={() => checkOrderStatus(order.id)}
                              disabled={processingOrders.has(order.id)}
                              variant="outline"
                              size="sm"
                              className="justify-center"
                            >
                              {processingOrders.has(order.id) ? (
                                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                              ) : (
                                <RefreshCw className="h-4 w-4 mr-2" />
                              )}
                              Consultar Status
                            </Button>
                          )}

                          {/* Cancelar Remessa: enquanto não há rastreio (Correios: sempre) */}
                          {order.melhor_envio_shipment_id && (!order.melhor_envio_tracking_code || providerOfOrder(order) === 'correios') && (
                            <Button
                              onClick={() => cancelShipment(order.id)}
                              disabled={cancellingOrders.has(order.id) || processingOrders.has(order.id)}
                              variant="outline"
                              size="sm"
                              className="justify-center text-destructive hover:text-destructive border-destructive/30 hover:bg-destructive/5"
                            >
                              {cancellingOrders.has(order.id) ? (
                                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                              ) : (
                                <Ban className="h-4 w-4 mr-2" />
                              )}
                              Cancelar Remessa
                            </Button>
                          )}

                          {/* Com rastreio: abre o Melhor Rastreio */}
                          {order.melhor_envio_tracking_code && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="justify-center"
                              onClick={() => window.open(`https://www.melhorrastreio.com.br/rastreio/${order.melhor_envio_tracking_code}`, '_blank')}
                            >
                              <ExternalLink className="h-4 w-4 mr-2" />
                              Ver Rastreio
                            </Button>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* Aba Logs: lista de chamadas às transportadoras e detalhes da selecionada */}
        {isSuperAdmin && isProviderHandledInLabelsPage && (
          <TabsContent value="logs" className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                Últimas 100 requisições para o Melhor Envio
              </p>
              <Button variant="outline" size="sm" onClick={loadLogs} disabled={logsLoading}>
                <RefreshCw className={cn("h-4 w-4 mr-2", logsLoading && "animate-spin")} />
                Atualizar
              </Button>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              {/* Lista de Logs */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-lg">Histórico de Requisições</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  <ScrollArea className="h-[500px]">
                    {logsLoading ? (
                      <div className="flex items-center justify-center h-32">
                        <Loader2 className="h-6 w-6 animate-spin" />
                      </div>
                    ) : logs.length === 0 ? (
                      <div className="p-6 text-center text-muted-foreground">
                        Nenhum log encontrado
                      </div>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Data</TableHead>
                            <TableHead>Ação</TableHead>
                            <TableHead>Pedido</TableHead>
                            <TableHead>Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {logs.map((log) => (
                            <TableRow 
                              key={log.id} 
                              className={cn(
                                "cursor-pointer hover:bg-muted/50",
                                selectedLog?.id === log.id && "bg-muted"
                              )}
                              onClick={() => setSelectedLog(log)}
                            >
                              <TableCell className="text-xs">
                                {formatDateTime(log.created_at)}
                              </TableCell>
                              <TableCell className="text-xs">
                                {getActionLabel(log.webhook_type)}
                              </TableCell>
                              <TableCell className="text-xs">
                                #{log.payload?.order_id || '-'}
                              </TableCell>
                              <TableCell>
                                {getStatusBadge(log.status_code)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </ScrollArea>
                </CardContent>
              </Card>

              {/* Detalhes do Log Selecionado */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-lg">Detalhes da Requisição</CardTitle>
                </CardHeader>
                <CardContent>
                  {selectedLog ? (
                    <ScrollArea className="h-[450px]">
                      <div className="space-y-4">
                        <div>
                          <p className="text-sm font-semibold text-muted-foreground mb-1">Data/Hora</p>
                          <p className="text-sm">{formatDateTime(selectedLog.created_at)}</p>
                        </div>
                        
                        <div>
                          <p className="text-sm font-semibold text-muted-foreground mb-1">Ação</p>
                          <p className="text-sm">{getActionLabel(selectedLog.webhook_type)}</p>
                        </div>
                        
                        <div>
                          <p className="text-sm font-semibold text-muted-foreground mb-1">Status Code</p>
                          {getStatusBadge(selectedLog.status_code)}
                        </div>

                        {selectedLog.error_message && (
                          <div>
                            <p className="text-sm font-semibold text-destructive mb-1">Erro</p>
                            <pre className="text-xs bg-destructive/10 p-2 rounded overflow-auto max-h-32">
                              {selectedLog.error_message}
                            </pre>
                          </div>
                        )}

                        <div>
                          <p className="text-sm font-semibold text-muted-foreground mb-1">Request Payload</p>
                          <pre className="text-xs bg-muted p-2 rounded overflow-auto max-h-48">
                            {JSON.stringify(selectedLog.payload?.request || selectedLog.payload, null, 2)}
                          </pre>
                        </div>

                        <div>
                          <p className="text-sm font-semibold text-muted-foreground mb-1">Response Body</p>
                          <pre className="text-xs bg-muted p-2 rounded overflow-auto max-h-48">
                            {parseResponse(selectedLog.response || '')}
                          </pre>
                        </div>
                      </div>
                    </ScrollArea>
                  ) : (
                    <div className="h-[450px] flex items-center justify-center text-muted-foreground">
                      <p>Selecione um log para ver os detalhes</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        )}

        {/* Aba Config Webhook: instruções para cadastrar o webhook do Melhor Envio */}
        {isSuperAdmin && activeShippingProvider === 'melhor_envio' && (
          <TabsContent value="config" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Settings className="h-5 w-5" />
                  Configuração do Webhook do Melhor Envio
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <Alert>
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle>Por que configurar o webhook?</AlertTitle>
                  <AlertDescription>
                    O webhook permite que o Melhor Envio notifique automaticamente o sistema sobre atualizações de status das etiquetas (postado, em trânsito, entregue, etc.) e envie o código de rastreio para seus clientes via WhatsApp.
                  </AlertDescription>
                </Alert>

                <div className="space-y-4">
                  <h3 className="font-semibold text-lg">URL do Webhook para cadastrar no Melhor Envio:</h3>
                  <div className="flex items-center gap-2 p-3 bg-muted rounded-lg">
                    <code className="text-sm flex-1 break-all">
                      https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/melhor-envio-webhook
                    </code>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        navigator.clipboard.writeText('https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/melhor-envio-webhook');
                        toast.success('URL copiada!');
                      }}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div className="space-y-4">
                  <h3 className="font-semibold text-lg">Passo a passo para configurar:</h3>
                  <ol className="list-decimal list-inside space-y-3 text-sm">
                    <li>Acesse o painel do Melhor Envio em <a href="https://melhorenvio.com.br" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline inline-flex items-center gap-1">melhorenvio.com.br <ExternalLink className="h-3 w-3" /></a></li>
                    <li>No menu lateral, clique em <strong>"Integrações"</strong> → <strong>"Área Dev"</strong></li>
                    <li>Encontre seu aplicativo na lista (o mesmo usado para gerar as etiquetas)</li>
                    <li>Clique no botão <strong>"Novo Webhook"</strong></li>
                    <li>Cole a URL acima no campo de URL</li>
                    <li>Salve a configuração</li>
                  </ol>
                </div>

                <Alert className="bg-amber-500/10 border-amber-500/50">
                  <AlertCircle className="h-4 w-4 text-amber-500" />
                  <AlertTitle className="text-amber-600">Importante</AlertTitle>
                  <AlertDescription className="text-amber-600">
                    Para que o webhook funcione, as etiquetas precisam ser geradas usando o mesmo aplicativo onde o webhook está configurado. Etiquetas criadas pelo site ou por outro aplicativo não serão notificadas.
                  </AlertDescription>
                </Alert>

                <div className="space-y-4">
                  <h3 className="font-semibold text-lg">Eventos suportados:</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm">
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Badge variant="outline">order.created</Badge>
                      <span>Etiqueta criada</span>
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Badge variant="outline">order.released</Badge>
                      <span>Etiqueta paga</span>
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Badge variant="outline">order.posted</Badge>
                      <span>Encomenda postada</span>
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Badge variant="outline">order.delivered</Badge>
                      <span>Encomenda entregue</span>
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Badge variant="outline">order.cancelled</Badge>
                      <span>Etiqueta cancelada</span>
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted rounded">
                      <Badge variant="outline">order.undelivered</Badge>
                      <span>Não foi possível entregar</span>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t">
                  <p className="text-sm text-muted-foreground">
                    Quando um evento <strong>order.posted</strong> for recebido com código de rastreio, o sistema enviará automaticamente uma mensagem para o cliente via WhatsApp com o código de rastreio.
                  </p>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>

    </div>
    </div>
  );
};

export default Etiquetas;
