import { confirmar } from '@/lib/confirmar';
import { useState, useEffect } from 'react';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { supabase } from '@/integrations/supabase/client';
import { parsePurchaseLimitError, purchaseLimitCustomerMessage } from '@/lib/purchase-limit';
import { getBrasiliaDateISO, formatBrasiliaDate } from '@/lib/date-utils';
import { useToast } from '@/hooks/use-toast';
import { useDebounce } from '@/hooks/useDebounce';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Loader2, Search, RefreshCw, Edit, Trash2, Plus, Package, ChevronDown, ChevronRight, X, UserPlus, CalendarIcon, Video, ClipboardList } from 'lucide-react';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { cn } from '@/lib/utils';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
  import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
  import { AlertDialog, AlertDialogAction, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useAuth } from '@/hooks/useAuth';
import { useTenant } from '@/hooks/useTenant';
import { normalizeForStorage, formatPhoneForDisplay } from '@/lib/phone-utils';
import { formatCurrency } from '@/lib/utils';
import { cleanHandle, escapeLike, type HandlePlatform } from '@/lib/social-handle';
import { useObs } from '@/contexts/ObsContext';


interface Product {
  id: number;
  code: string;
  name: string;
  price: number;
  promotional_price?: number | null;
  stock: number;
  image_url?: string;
  is_active: boolean;
  sale_type: 'LIVE' | 'BAZAR';
  color?: string;
  size?: string;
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
  created_at: string;
  cart_id: number | null;
}

interface CartItem {
  id: number;
  cart_id: number;
  product_id: number | null;
  product_name: string | null;
  product_code: string | null;
  product_image_url: string | null;
  qty: number;
  unit_price: number;
}

interface Customer {
  phone: string;
  instagram: string;
}

const Live = ({ platform = 'instagram' }: { platform?: HandlePlatform }) => {
  const isTikTok = platform === 'tiktok';
  const platformLabel = isTikTok ? 'TikTok' : 'Instagram';
  const { toast } = useToast();
  const obs = useObs();
  const { profile } = useAuth();
  const { tenant } = useTenant();

  // Promoções > Limite por cliente: o banco recusa o item com LIMITE_POR_CLIENTE. Mostra o aviso e
  // manda a mensagem para a cliente pelo WhatsApp da loja. Devolve true se o erro era de limite.
  const avisarLimiteCliente = async (err: unknown, phone: string): Promise<boolean> => {
    const hit = parsePurchaseLimitError(err);
    if (!hit) return false;
    toast({
      title: 'Limite por cliente atingido',
      description: `${hit.code || 'Produto'}: máximo de ${hit.max} ${hit.scope === 'combined' ? 'no total entre os produtos da promoção' : 'por cliente'}${hit.remaining > 0 ? ` — ela ainda pode pedir ${hit.remaining}` : ''}. A cliente foi avisada no WhatsApp.`,
      variant: 'destructive',
    });
    try {
      await supabase.functions.invoke('zapi-send-message', {
        body: { tenant_id: tenant?.id || profile?.tenant_id, phone, message: purchaseLimitCustomerMessage(hit) },
      });
    } catch (e) {
      console.error('[limite-por-cliente] falha ao avisar a cliente:', e);
    }
    return true;
  };
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebounce(searchQuery, 300);
  const [defaultInstagram, setDefaultInstagram] = useState('');
  const [itemsPerPage, setItemsPerPage] = useState('10');
  const [instagrams, setInstagrams] = useState<{[key: number]: string}>({});
  const [quantities, setQuantities] = useState<{[key: number]: number}>({});
  const [processingIds, setProcessingIds] = useState<Set<number>>(new Set());
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [editPhone, setEditPhone] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [totalProducts, setTotalProducts] = useState(0);
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const debouncedOrderSearch = useDebounce(orderSearchQuery, 300);
  const [orderCartItems, setOrderCartItems] = useState<{[orderId: number]: CartItem[]}>({});
  const [expandedOrders, setExpandedOrders] = useState<Set<number>>(new Set());
  const [deletingItems, setDeletingItems] = useState<Set<number>>(new Set());
  const [blockedCustomerName, setBlockedCustomerName] = useState<string | null>(null);

  // Estado para filtro de data nos pedidos
  const [orderFilterDates, setOrderFilterDates] = useState<Date[]>([]);

  // Estado para cadastro de cliente
  const [newClientPhone, setNewClientPhone] = useState('');
  const [newClientName, setNewClientName] = useState('');
  const [newClientInstagram, setNewClientInstagram] = useState('');
  const [savingClient, setSavingClient] = useState(false);

  const handleCreateClient = async () => {
    if (!newClientPhone.trim()) {
      toast({ title: 'Informe o telefone', variant: 'destructive' });
      return;
    }

    const tenantId = tenant?.id || profile?.tenant_id;
    if (!tenantId) {
      toast({ title: 'Tenant não identificado', variant: 'destructive' });
      return;
    }

    setSavingClient(true);
    try {
      const normalizedPhone = normalizeForStorage(newClientPhone.trim());

      // Verificar se já existe
      const { data: existing } = await supabaseTenant
        .from('customers')
        .select('id')
        .eq('phone', normalizedPhone);

      if (existing && existing.length > 0) {
        toast({ title: 'Cliente já cadastrado com este telefone', variant: 'destructive' });
        setSavingClient(false);
        return;
      }

      const instagramValue = isTikTok
        ? (cleanHandle(newClientInstagram) || null)
        : (newClientInstagram.trim().replace(/^@/, '') || null);

      if (isTikTok && instagramValue) {
        const { data: existingTikTok } = await supabaseTenant
          .from('customers')
          .select('id')
          .ilike('tiktok', escapeLike(instagramValue))
          .limit(1);
        if (existingTikTok && existingTikTok.length > 0) {
          toast({ title: 'Já existe cliente com este @ do TikTok', variant: 'destructive' });
          setSavingClient(false);
          return;
        }
      }

      const { error } = await supabaseTenant
        .from('customers')
        .insert([{
          phone: normalizedPhone,
          name: newClientName.trim(),
          ...(isTikTok ? { tiktok: instagramValue } : { instagram: instagramValue }),
        }]);

      if (error) throw error;

      toast({ title: '✅ Cliente cadastrado com sucesso!' });
      setNewClientPhone('');
      setNewClientName('');
      setNewClientInstagram('');
    } catch (err: any) {
      console.error('Erro ao cadastrar cliente:', err);
      toast({ title: 'Erro ao cadastrar', description: err.message, variant: 'destructive' });
    } finally {
      setSavingClient(false);
    }
  };

  const loadProducts = async () => {
    try {
      setLoading(true);
      const limit = parseInt(itemsPerPage);
      const offset = (currentPage - 1) * limit;

      // First, get total count
      let countQuery = supabaseTenant
        .from('products')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true)
        .in('sale_type', ['LIVE', 'AMBOS']);

      if (debouncedSearchQuery) {
        const searchTerm = debouncedSearchQuery.trim();
        const cleanCode = searchTerm.replace(/[^0-9]/g, '');
        const codeWithC = cleanCode ? `C${cleanCode}` : '';
        
        // Build OR conditions for search
        const orConditions = [`name.ilike.%${searchTerm}%`, `code.ilike.%${searchTerm}%`];
        if (codeWithC) {
          orConditions.push(`code.ilike.%${codeWithC}%`);
        }
        countQuery = countQuery.or(orConditions.join(','));
      }

      const { count, error: countError } = await countQuery;
      if (countError) throw countError;
      setTotalProducts(count || 0);

      // Then get paginated data
      let query = supabaseTenant
        .from('products')
        .select('*')
        .eq('is_active', true)
        .in('sale_type', ['LIVE', 'AMBOS'])
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (debouncedSearchQuery) {
        const searchTerm = debouncedSearchQuery.trim();
        const cleanCode = searchTerm.replace(/[^0-9]/g, '');
        const codeWithC = cleanCode ? `C${cleanCode}` : '';
        
        // Build OR conditions for search
        const orConditions = [`name.ilike.%${searchTerm}%`, `code.ilike.%${searchTerm}%`];
        if (codeWithC) {
          orConditions.push(`code.ilike.%${codeWithC}%`);
        }
        query = query.or(orConditions.join(','));
      }

      const { data, error } = await query;

      if (error) throw error;
      setProducts(data || []);
    } catch (error) {
      console.error('Error loading products:', error);
      toast({
        title: 'Erro',
        description: 'Erro ao carregar produtos',
        variant: 'destructive'
      });
    } finally {
      setLoading(false);
    }
  };

  const totalPages = Math.ceil(totalProducts / parseInt(itemsPerPage));

  const handlePageChange = (page: number) => {
    setCurrentPage(page);
  };

   const loadOrders = async () => {
    try {
      setOrdersLoading(true);
      let query = supabaseTenant
        .from('orders')
        .select('*')
        .eq('event_type', 'LIVE')
        .order('created_at', { ascending: false });

      // Filtrar por datas selecionadas
      if (orderFilterDates.length === 1) {
        query = query.eq('event_date', format(orderFilterDates[0], 'yyyy-MM-dd'));
      } else if (orderFilterDates.length > 1) {
        const dateStrings = orderFilterDates.map(d => format(d, 'yyyy-MM-dd'));
        query = query.in('event_date', dateStrings);
      }

      const { data, error } = await query;

      if (error) throw error;
      
      let filteredOrders = data || [];
      
      // Load cart items for all orders
      const cartIds = filteredOrders.filter(o => o.cart_id).map(o => o.cart_id as number);
      let allCartItems: CartItem[] = [];
      if (cartIds.length > 0) {
        const { data: items } = await supabaseTenant.raw
          .from('cart_items')
          .select('*')
          .in('cart_id', cartIds);
        allCartItems = (items || []) as CartItem[];
      }
      
      // Group cart items by order
      const itemsByOrder: {[orderId: number]: CartItem[]} = {};
      for (const order of filteredOrders) {
        if (order.cart_id) {
          itemsByOrder[order.id] = allCartItems.filter(i => i.cart_id === order.cart_id);
        } else {
          itemsByOrder[order.id] = [];
        }
      }
      
      // Apply search filter
      if (debouncedOrderSearch.trim()) {
        const search = debouncedOrderSearch.trim().toLowerCase();
        filteredOrders = filteredOrders.filter(order => {
          // Match by phone
          if (order.customer_phone.includes(search) || formatPhoneForDisplay(order.customer_phone).includes(search)) return true;
          // Match by order ID
          if (order.id.toString().includes(search.replace('#', ''))) return true;
          // Match by product code in cart items
          const items = itemsByOrder[order.id] || [];
          if (items.some(item => item.product_code?.toLowerCase().includes(search) || item.product_name?.toLowerCase().includes(search))) return true;
          return false;
        });
      }
      
      setOrderCartItems(itemsByOrder);
      setOrders(filteredOrders);
    } catch (error) {
      console.error('Error loading orders:', error);
      toast({
        title: 'Erro',
        description: 'Erro ao carregar pedidos',
        variant: 'destructive'
      });
    } finally {
      setOrdersLoading(false);
    }
  };

  useEffect(() => {
    if (tenant?.id) {
      loadProducts();
    }
  }, [tenant?.id, debouncedSearchQuery, itemsPerPage, currentPage]);

  useEffect(() => {
    if (tenant?.id) {
      loadOrders();
    }
  }, [tenant?.id, debouncedOrderSearch, orderFilterDates]);

  // Reset to first page when search or items per page changes
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearchQuery, itemsPerPage]);

  const normalizeInstagram = (instagram: string): string => {
    // Remove @ if present
    return instagram.replace('@', '').trim();
  };

  const getPhoneFromInstagram = async (instagram: string): Promise<{ phone: string; name: string | null; cep: string | null; street: string | null; number: string | null; complement: string | null; neighborhood: string | null; city: string | null; state: string | null } | '__BLOCKED__' | null> => {
    const normalized = isTikTok ? cleanHandle(instagram) : normalizeInstagram(instagram);
    
    const baseQuery = supabaseTenant
      .from('customers')
      .select('phone, name, is_blocked, cep, street, number, complement, neighborhood, city, state');
    const { data, error } = await (isTikTok
      ? baseQuery.ilike('tiktok', escapeLike(normalized))
      : baseQuery.eq('instagram', normalized)
    ).maybeSingle();

    if (error) {
      console.error(`Error fetching customer by ${platform}:`, error);
      return null;
    }

    if (data?.is_blocked) {
      setBlockedCustomerName(normalized);
      
      // Send WhatsApp blocked message
      try {
        const { data: whatsappConfig } = await supabaseTenant
          .from('integration_whatsapp')
          .select('blocked_customer_template, zapi_instance_id, zapi_token, provider, is_active')
          .maybeSingle();

        if (whatsappConfig?.is_active && data.phone) {
          const blockedMessage = whatsappConfig.blocked_customer_template || 
            'Olá! Identificamos uma restrição em seu cadastro que impede a realização de novos pedidos no momento. ⛔\n\nPara entender melhor o motivo ou solicitar uma reavaliação, por favor, entre em contato diretamente com o suporte da loja.';
          
          await supabase.functions.invoke('zapi-send-message', {
            body: {
              phone: data.phone,
              message: blockedMessage,
              tenant_id: tenant?.id || profile?.tenant_id,
            }
          });
        }
      } catch (err) {
        console.error('Error sending blocked customer WhatsApp message:', err);
      }
      
      return '__BLOCKED__';
    }

    return data ? { phone: data.phone, name: data.name, cep: data.cep, street: data.street, number: data.number, complement: data.complement, neighborhood: data.neighborhood, city: data.city, state: data.state } : null;
  };

  const handleInstagramChange = (productId: number, value: string) => {
    setInstagrams(prev => ({ ...prev, [productId]: value }));
  };

  const handleQuantityChange = (productId: number, value: string) => {
    const qty = parseInt(value) || 1;
    setQuantities(prev => ({ ...prev, [productId]: qty }));
  };

  const handleLancarVenda = async (product: Product) => {
    const instagram = instagrams[product.id] || defaultInstagram;
    const qty = quantities[product.id] || 1;

    if (!instagram) {
      toast({
        title: 'Erro',
        description: `Informe o @ do ${platformLabel} do cliente`,
        variant: 'destructive'
      });
      return;
    }

    if (qty > product.stock) {
      toast({
        title: 'Erro',
        description: `Estoque insuficiente. Disponível: ${product.stock}`,
        variant: 'destructive'
      });
      return;
    }

    setProcessingIds(prev => new Set(prev).add(product.id));

    try {
      // Buscar telefone do cliente pelo Instagram
      const customerResult = await getPhoneFromInstagram(instagram);
      
      if (customerResult === '__BLOCKED__') {
        setProcessingIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(product.id);
          return newSet;
        });
        return;
      }
      
      if (!customerResult) {
        toast({
          title: 'Erro',
          description: `Cliente com ${platformLabel} @${normalizeInstagram(instagram)} não encontrado no cadastro`,
          variant: 'destructive'
        });
        setProcessingIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(product.id);
          return newSet;
        });
        return;
      }

      const phone = customerResult.phone;

      // Normalizar para armazenamento (sempre com 11 dígitos)
      const normalizedPhone = normalizeForStorage(phone);
      const effectivePrice = (product.promotional_price && product.promotional_price > 0)
        ? product.promotional_price
        : product.price;
      const subtotal = effectivePrice * qty;
      const today = getBrasiliaDateISO();
      
      // Function to get or create order with retry logic
      const getOrCreateOrder = async (): Promise<{ orderId: number; cartId: number | null; isNew: boolean }> => {
        // "Live é uma coisa só": o lançamento manual entra no pedido aberto da cliente na live do dia, venha ele
        // de comentário (Instagram), vitrine ou outro lançamento — achado pelo telefone OU pelo @.
        // Pedido pago ou cancelado nunca recebe item novo.
        const tenantId = tenant?.id || profile?.tenant_id;
        if (tenantId) {
          const { data: liveRows, error: liveErr } = await supabaseTenant.rpc('find_live_order', {
            p_tenant_id: tenantId,
            p_event_date: today,
            p_phone: normalizedPhone,
            p_handles: isTikTok ? [] : [normalizeInstagram(instagram)],
          });
          if (liveErr) console.warn('find_live_order:', liveErr.message);
          const live = Array.isArray(liveRows) ? liveRows[0] : liveRows;
          if (live?.order_id) {
            const { data: liveCartItems } = await supabaseTenant
              .from('cart_items')
              .select('unit_price, qty')
              .eq('cart_id', live.cart_id);
            const recalcTotal = (liveCartItems || []).reduce(
              (sum: number, ci: any) => sum + (ci.unit_price * ci.qty), 0
            ) + subtotal;
            // Pedido criado pelo comentário só com o @: passa a ter o telefone e os dados do cadastro.
            const phonePatch = String(live.customer_phone || '').startsWith('@')
              ? {
                  customer_phone: normalizedPhone,
                  customer_name: customerResult.name || null,
                  customer_cep: customerResult.cep || null,
                  customer_street: customerResult.street || null,
                  customer_number: customerResult.number || null,
                  customer_complement: customerResult.complement || null,
                  customer_neighborhood: customerResult.neighborhood || null,
                  customer_city: customerResult.city || null,
                  customer_state: customerResult.state || null,
                }
              : {};
            const { error: liveUpdErr } = await supabaseTenant
              .from('orders')
              .update({ total_amount: recalcTotal, ...phonePatch })
              .eq('id', live.order_id);
            if (liveUpdErr) throw liveUpdErr;
            if (phonePatch.customer_phone && live.cart_id) {
              await supabaseTenant.from('carts').update({ customer_phone: normalizedPhone }).eq('id', live.cart_id);
            }
            return { orderId: live.order_id, cartId: live.cart_id, isNew: false };
          }
        }

        // Sem pedido da live achado pela busca acima: busca antiga pelo telefone (lançamentos manuais).
        const { data: existingOrders, error: searchError } = await supabaseTenant
          .from('orders')
          .select('*')
          .eq('customer_phone', normalizedPhone)
          .eq('event_date', today)
          .eq('is_paid', false)
          .not('is_cancelled', 'is', true)
          .eq('event_type', 'LIVE')
          .order('created_at', { ascending: false });

        if (searchError) {
          console.error('Error searching for existing order:', searchError);
          throw searchError;
        }

        if (existingOrders && existingOrders.length > 0) {
          const existingOrder = existingOrders[0];
          
          // Recalculate total from cart_items for accuracy (handles promotional prices)
          const { data: cartItemsData } = await supabaseTenant
            .from('cart_items')
            .select('unit_price, qty')
            .eq('cart_id', existingOrder.cart_id);

          const recalcTotal = (cartItemsData || []).reduce(
            (sum: number, ci: any) => sum + (ci.unit_price * ci.qty), 0
          ) + subtotal;
          
          const { error: updateError } = await supabaseTenant
            .from('orders')
            .update({ total_amount: recalcTotal })
            .eq('id', existingOrder.id);

          if (updateError) throw updateError;
          
          return { 
            orderId: existingOrder.id, 
            cartId: existingOrder.cart_id, 
            isNew: false 
          };
        }

        // Try to create new order
        try {
          const { data: newOrder, error: orderError } = await supabaseTenant
            .from('orders')
            .insert([{
              customer_phone: normalizedPhone,
              customer_name: customerResult.name || null,
              customer_cep: customerResult.cep || null,
              customer_street: customerResult.street || null,
              customer_number: customerResult.number || null,
              customer_complement: customerResult.complement || null,
              customer_neighborhood: customerResult.neighborhood || null,
              customer_city: customerResult.city || null,
              customer_state: customerResult.state || null,
              event_type: 'LIVE',
              event_date: today,
              total_amount: subtotal,
              is_paid: false,
              source: 'live_admin'
            }])
            .select()
            .single();

          if (orderError) {
            // If unique constraint violation, retry to find existing order
            if (orderError.code === '23505') {
              console.log('Unique constraint violation, retrying to find existing order...');
              const { data: retryOrders, error: retryError } = await supabaseTenant
                .from('orders')
                .select('*')
                .eq('customer_phone', normalizedPhone)
                .eq('event_date', today)
                .eq('is_paid', false)
                .eq('event_type', 'LIVE')
                .order('created_at', { ascending: false })
                .limit(1);

              if (retryError) throw retryError;
              if (retryOrders && retryOrders.length > 0) {
                const existingOrder = retryOrders[0];
                
                // Recalculate total from cart_items
                const { data: retryCartItems } = await supabaseTenant
                  .from('cart_items')
                  .select('unit_price, qty')
                  .eq('cart_id', existingOrder.cart_id);

                const recalcTotal = (retryCartItems || []).reduce(
                  (sum: number, ci: any) => sum + (ci.unit_price * ci.qty), 0
                ) + subtotal;
                const { error: updateError } = await supabaseTenant
                  .from('orders')
                  .update({ total_amount: recalcTotal })
                  .eq('id', existingOrder.id);

                if (updateError) throw updateError;
                
                return { 
                  orderId: existingOrder.id, 
                  cartId: existingOrder.cart_id, 
                  isNew: false 
                };
              }
            }
            throw orderError;
          }

          return { 
            orderId: newOrder.id, 
            cartId: null, 
            isNew: true 
          };
        } catch (error) {
          throw error;
        }
      };

      const { orderId, cartId: initialCartId, isNew } = await getOrCreateOrder();
      let cartId = initialCartId;

      // Create cart if needed
      if (!cartId) {
        const { data: newCart, error: cartError } = await supabaseTenant
          .from('carts')
          .insert({
            customer_phone: normalizedPhone,
            ...(isTikTok
              ? { customer_tiktok: cleanHandle(instagram) }
              : { customer_instagram: normalizeInstagram(instagram) }),
            event_type: 'LIVE',
            event_date: today,
            status: 'OPEN'
          })
          .select()
          .single();

        if (cartError) throw cartError;
        cartId = newCart.id;

        // Update order with cart_id
        await supabaseTenant
          .from('orders')
          .update({ cart_id: cartId })
          .eq('id', orderId);
      }

      // Add product to cart
      const { data: existingCartItem, error: cartItemSearchError } = await supabaseTenant
        .from('cart_items')
        .select('*')
        .eq('cart_id', cartId)
        .eq('product_id', product.id)
        .maybeSingle();

      if (cartItemSearchError && cartItemSearchError.code !== 'PGRST116') {
        console.error('Error searching for existing cart item:', cartItemSearchError);
      }

      if (existingCartItem) {
        // Update existing cart item - also update product snapshot
        const { error: updateCartError } = await supabaseTenant
          .from('cart_items')
          .update({
            qty: existingCartItem.qty + qty,
            unit_price: (product.promotional_price && product.promotional_price > 0) ? product.promotional_price : product.price,
            product_name: product.name,
            product_code: product.code,
            product_image_url: product.image_url
          })
          .eq('id', existingCartItem.id);

        if (updateCartError) {
          if (await avisarLimiteCliente(updateCartError, normalizedPhone)) return;
          throw updateCartError;
        }
      } else {
        // Add new cart item with product snapshot for when product is deleted
        const { error: cartItemError } = await supabaseTenant
          .from('cart_items')
          .insert({
            cart_id: cartId,
            product_id: product.id,
            qty: qty,
            unit_price: (product.promotional_price && product.promotional_price > 0) ? product.promotional_price : product.price,
            product_name: product.name,
            product_code: product.code,
            product_image_url: product.image_url
          });

        if (cartItemError) {
          if (await avisarLimiteCliente(cartItemError, normalizedPhone)) {
            // Pedido novo criado só para este item: não deixa pedido vazio para trás.
            if (isNew) {
              if (!initialCartId && cartId) await supabaseTenant.from('carts').delete().eq('id', cartId);
              await supabaseTenant.from('orders').delete().eq('id', orderId);
            }
            return;
          }
          throw cartItemError;
        }
      }

      // ATOMIC stock decrement: fresh read + conditional update to prevent overselling
      const { data: freshProduct, error: freshError } = await supabaseTenant
        .from('products')
        .select('stock')
        .eq('id', product.id)
        .single();

      if (freshError || !freshProduct) throw new Error('Erro ao verificar estoque atual');

      if (freshProduct.stock < qty) {
        // Rollback: remove the cart item we just added
        if (existingCartItem) {
          await supabaseTenant.from('cart_items').update({ qty: existingCartItem.qty }).eq('id', existingCartItem.id);
        } else {
          await supabaseTenant.from('cart_items').delete().eq('cart_id', cartId).eq('product_id', product.id);
        }
        toast({
          title: 'Estoque insuficiente',
          description: `${product.code} tem apenas ${freshProduct.stock} unidade(s) em estoque.`,
          variant: 'destructive'
        });
        return;
      }

      const { data: stockResult, error: stockError } = await supabaseTenant
        .from('products')
        .update({ stock: freshProduct.stock - qty })
        .eq('id', product.id)
        .gt('stock', 0)
        .select('stock')
        .single();

      if (stockError || !stockResult) {
        // Rollback cart item
        if (existingCartItem) {
          await supabaseTenant.from('cart_items').update({ qty: existingCartItem.qty }).eq('id', existingCartItem.id);
        } else {
          await supabaseTenant.from('cart_items').delete().eq('cart_id', cartId).eq('product_id', product.id);
        }
        toast({
          title: 'Estoque esgotado',
          description: `${product.code} sem estoque disponível.`,
          variant: 'destructive'
        });
        return;
      }
      
      // Update stock locally for immediate feedback
      setProducts(prev => prev.map(p => 
        p.id === product.id 
          ? { ...p, stock: stockResult.stock }
          : p
      ));
      
      // Mensagem WhatsApp é enviada automaticamente pelo trigger do banco (send_whatsapp_on_item_added)
      
      toast({
        title: 'Sucesso',
        description: !isNew 
          ? `Produto adicionado ao pedido existente: ${product.code} x${qty} para @${normalizeInstagram(instagram)}` 
          : `Novo pedido criado: ${product.code} x${qty} para @${normalizeInstagram(instagram)}. Subtotal: R$ ${subtotal.toFixed(2)}`,
      });

      // Pop-up de compra na live (OBS Studio), se estiver conectado e ligado em Integrações > OBS Studio
      obs.announcePurchase({
        name: customerResult.name,
        instagram: normalizeInstagram(instagram),
        city: customerResult.city,
        state: customerResult.state,
        product: product.name,
        image: product.image_url,
      });

      // Clear inputs for this product
      setInstagrams(prev => ({ ...prev, [product.id]: '' }));
      setQuantities(prev => ({ ...prev, [product.id]: 1 }));
      
      // Reload orders to show the new one
      loadOrders();

    } catch (error) {
      console.error('Error launching sale:', error);
      toast({
        title: 'Erro',
        description: 'Erro ao lançar venda',
        variant: 'destructive'
      });
    } finally {
      setProcessingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(product.id);
        return newSet;
      });
    }
  };

  const handleEditOrder = (order: Order) => {
    setEditingOrder(order);
    setEditPhone(order.customer_phone);
    setEditAmount(order.total_amount.toString());
  };

  const handleUpdateOrder = async () => {
    if (!editingOrder) return;

    try {
      const { error } = await supabaseTenant
        .from('orders')
        .update({
          customer_phone: normalizeForStorage(editPhone),
          total_amount: parseFloat(editAmount)
        })
        .eq('id', editingOrder.id);

      if (error) throw error;

      toast({
        title: 'Sucesso',
        description: 'Pedido atualizado com sucesso'
      });

      setEditingOrder(null);
      loadOrders();
    } catch (error) {
      console.error('Error updating order:', error);
      toast({
        title: 'Erro',
        description: 'Erro ao atualizar pedido',
        variant: 'destructive'
      });
    }
  };

  const handleDeleteOrder = async (orderId: number) => {
    const { data: ord } = await supabaseTenant
      .from('orders')
      .select('tenant_id, cart_id, is_paid, bagy_order_id, bling_order_id')
      .eq('id', orderId)
      .maybeSingle();
    const blingNote = ord?.bling_order_id
      ? '\n\nAtenção: este pedido já foi enviado ao Bling. Cancele-o lá também, porque o estoque do Bling não é devolvido automaticamente.'
      : '';
    if (!await confirmar(`Tem certeza que deseja excluir este pedido?${blingNote}`)) return;

    try {
      // Devolve o estoque antes de apagar (atômico e uma vez só; pedido pago nunca devolve por aqui).
      if (ord?.cart_id && !ord.is_paid) {
        const { error: restoreError } = await supabaseTenant.rpc('restore_order_stock', { p_order_id: orderId });
        if (restoreError) console.error('Erro ao devolver estoque do pedido excluído:', restoreError);

        // Pedido já exportado para a Bagy: devolve lá o estoque abatido
        if (ord.bagy_order_id && ord.tenant_id) {
          const { data: bagy, error: bagyError } = await supabase.functions.invoke('bagy-sync', {
            body: { action: 'restore_stock', tenant_id: ord.tenant_id, order_id: orderId, deleting: true },
          });
          if (bagyError || (bagy as any)?.success === false) {
            toast({
              title: 'Estoque da Bagy não atualizado',
              description: 'Não foi possível devolver o estoque na Bagy. Use "Sincronizar estoque" na integração da Bagy.',
              variant: 'destructive',
            });
          }
        }
      }

      const { error } = await supabaseTenant
        .from('orders')
        .delete()
        .eq('id', orderId);

      if (error) throw error;

      toast({
        title: 'Sucesso',
        description: 'Pedido excluído com sucesso'
      });

      loadOrders();
    } catch (error) {
      console.error('Error deleting order:', error);
      toast({
        title: 'Erro',
        description: 'Erro ao excluir pedido',
        variant: 'destructive'
      });
    }
  };

  const toggleOrderExpand = (orderId: number) => {
    setExpandedOrders(prev => {
      const newSet = new Set(prev);
      if (newSet.has(orderId)) newSet.delete(orderId);
      else newSet.add(orderId);
      return newSet;
    });
  };

  const handleDeleteCartItem = async (order: Order, item: CartItem) => {
    if (!await confirmar(`Remover "${item.product_name || item.product_code}" deste pedido?`)) return;
    
    setDeletingItems(prev => new Set(prev).add(item.id));
    try {
      // Delete the cart item
      const { error: deleteError } = await supabaseTenant.raw
        .from('cart_items')
        .delete()
        .eq('id', item.id);
      if (deleteError) throw deleteError;

      // Restore stock if product still exists and order is not paid
      if (item.product_id && !order.is_paid) {
        const { data: prod } = await supabaseTenant
          .from('products')
          .select('stock')
          .eq('id', item.product_id)
          .maybeSingle();
        if (prod) {
          await supabaseTenant
            .from('products')
            .update({ stock: prod.stock + item.qty })
            .eq('id', item.product_id);
        }
      }

      // Recalculate order total
      const remainingItems = (orderCartItems[order.id] || []).filter(i => i.id !== item.id);
      const newTotal = remainingItems.reduce((sum, i) => sum + (i.unit_price * i.qty), 0);

      if (remainingItems.length === 0) {
        // No items left - delete the order entirely
        if (order.cart_id) {
          await supabaseTenant.raw.from('carts').delete().eq('id', order.cart_id);
        }
        await supabaseTenant.from('orders').delete().eq('id', order.id);
        toast({ title: 'Sucesso', description: 'Pedido removido (sem itens restantes)' });
      } else {
        // Update order total
        await supabaseTenant.from('orders').update({ total_amount: newTotal }).eq('id', order.id);
        toast({ title: 'Sucesso', description: 'Produto removido do pedido' });
      }

      loadOrders();
      loadProducts(); // Refresh stock
    } catch (error) {
      console.error('Error deleting cart item:', error);
      toast({ title: 'Erro', description: 'Erro ao remover produto do pedido', variant: 'destructive' });
    } finally {
      setDeletingItems(prev => {
        const s = new Set(prev);
        s.delete(item.id);
        return s;
      });
    }
  };

  const fillDefaultInstagram = () => {
    if (!defaultInstagram) return;
    const newInstagrams: {[key: number]: string} = {};
    products.forEach(product => {
      newInstagrams[product.id] = defaultInstagram;
    });
    setInstagrams(newInstagrams);
  };

  return (
    <div className="min-h-screen bg-[#f9fafb]">
      <div className="p-6">
        <div className="container mx-auto space-y-6">
          <div>
            <h1 className="text-3xl font-bold text-foreground">Vendas Live</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Lançamento por {platformLabel}{tenant?.name ? <> · <span className="font-semibold text-foreground">{tenant.name}</span></> : null}
            </p>
          </div>

          <Tabs defaultValue="vendas" className="w-full">
            <TabsList className="grid w-full grid-cols-3 bg-muted/60 p-1 h-12 rounded-xl">
              <TabsTrigger value="vendas" className="flex items-center gap-2 data-[state=active]:bg-white data-[state=active]:shadow-sm rounded-lg">
                <Video className="h-4 w-4" />
                Lançar Vendas
              </TabsTrigger>
              <TabsTrigger value="pedidos" className="flex items-center gap-2 data-[state=active]:bg-white data-[state=active]:shadow-sm rounded-lg">
                <ClipboardList className="h-4 w-4" />
                Pedidos Live
              </TabsTrigger>
              <TabsTrigger value="cadastrar" className="flex items-center gap-2 data-[state=active]:bg-white data-[state=active]:shadow-sm rounded-lg">
                <UserPlus className="h-4 w-4" />
                Cadastrar Cliente
              </TabsTrigger>
            </TabsList>

            <TabsContent value="vendas" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>{platformLabel} Padrão</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex gap-2">
                    <Input
                      placeholder="@usuario"
                      value={defaultInstagram}
                      onChange={(e) => setDefaultInstagram(e.target.value)}
                    />
                    <Button onClick={fillDefaultInstagram}>Preencher Todos</Button>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex justify-between items-center">
                    <CardTitle>Produtos</CardTitle>
                    <Button onClick={loadProducts} variant="outline" size="sm">
                      <RefreshCw className="h-4 w-4 mr-2" />
                      Atualizar
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex gap-2">
                    <div className="flex-1 relative">
                      <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
                      <Input
                        placeholder="Buscar por código ou nome..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="pl-9"
                      />
                    </div>
                    <Select value={itemsPerPage} onValueChange={setItemsPerPage}>
                      <SelectTrigger className="w-32">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="10">10 itens</SelectItem>
                        <SelectItem value="20">20 itens</SelectItem>
                        <SelectItem value="50">50 itens</SelectItem>
                        <SelectItem value="100">100 itens</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {loading ? (
                    <div className="flex justify-center p-8">
                      <Loader2 className="h-8 w-8 animate-spin" />
                    </div>
                  ) : (
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Código</TableHead>
                            <TableHead>Foto</TableHead>
                            <TableHead>Nome</TableHead>
                            <TableHead>Variação</TableHead>
                            <TableHead>Preço</TableHead>
                            <TableHead>Preço Prom.</TableHead>
                            <TableHead>Estoque</TableHead>
                            <TableHead>{platformLabel}</TableHead>
                            <TableHead>Qtd</TableHead>
                            <TableHead>Ação</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {products.map((product) => (
                            <TableRow key={product.id}>
                              <TableCell className="font-medium">{product.code}</TableCell>
                              <TableCell onClick={(e) => e.stopPropagation()}>
                                <ZoomableImage
                                  src={product.image_url || ''}
                                  alt={product.name}
                                  className="w-12 h-12"
                                  containerClassName="w-12 h-12 rounded-md"
                                  fallback={
                                    <div className="w-12 h-12 bg-muted rounded-md flex items-center justify-center">
                                      <Package className="h-4 w-4 text-muted-foreground" />
                                    </div>
                                  }
                                />
                              </TableCell>
                              <TableCell>{product.name}</TableCell>
                              <TableCell className="text-xs text-muted-foreground">
                                {product.color || product.size ? (
                                  <div className="flex flex-col gap-0.5">
                                    {product.color && <span>{product.color}</span>}
                                    {product.size && <span>{product.size}</span>}
                                  </div>
                                ) : (
                                  <span>-</span>
                                )}
                              </TableCell>
                              <TableCell>{formatCurrency(product.price)}</TableCell>
                              <TableCell>
                                {product.promotional_price && product.promotional_price > 0 ? (
                                  <span className="text-green-600 font-semibold">{formatCurrency(product.promotional_price)}</span>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </TableCell>
                              <TableCell>
                                <span
                                  className={cn(
                                    "inline-flex items-center justify-center h-7 w-7 rounded-full text-xs font-semibold text-white",
                                    product.stock === 0
                                      ? "bg-red-500"
                                      : product.stock <= 3
                                        ? "bg-amber-500"
                                        : "bg-indigo-600"
                                  )}
                                >
                                  {product.stock}
                                </span>
                              </TableCell>
                              <TableCell>
                                <Input
                                  placeholder="@usuario"
                                  value={instagrams[product.id] || ''}
                                  onChange={(e) => handleInstagramChange(product.id, e.target.value)}
                                  className="w-40"
                                />
                              </TableCell>
                              <TableCell>
                                <Input
                                  type="number"
                                  min="1"
                                  value={quantities[product.id] || 1}
                                  onChange={(e) => handleQuantityChange(product.id, e.target.value)}
                                  className="w-20"
                                />
                              </TableCell>
                              <TableCell>
                                <Button
                                  onClick={() => handleLancarVenda(product)}
                                  disabled={product.stock === 0 || processingIds.has(product.id)}
                                  size="sm"
                                >
                                  {processingIds.has(product.id) ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    'Lançar'
                                  )}
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}

                  {/* Pagination */}
                  {totalPages > 1 && (
                    <div className="flex items-center justify-between mt-4 px-2">
                      <div className="text-sm text-muted-foreground">
                        Mostrando {((currentPage - 1) * parseInt(itemsPerPage)) + 1} - {Math.min(currentPage * parseInt(itemsPerPage), totalProducts)} de {totalProducts} produtos
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handlePageChange(currentPage - 1)}
                          disabled={currentPage === 1}
                        >
                          Anterior
                        </Button>
                        <div className="flex items-center gap-1">
                          {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                            let pageNum;
                            if (totalPages <= 5) {
                              pageNum = i + 1;
                            } else if (currentPage <= 3) {
                              pageNum = i + 1;
                            } else if (currentPage >= totalPages - 2) {
                              pageNum = totalPages - 4 + i;
                            } else {
                              pageNum = currentPage - 2 + i;
                            }
                            return (
                              <Button
                                key={pageNum}
                                variant={currentPage === pageNum ? "default" : "outline"}
                                size="sm"
                                onClick={() => handlePageChange(pageNum)}
                                className="w-8 h-8 p-0"
                              >
                                {pageNum}
                              </Button>
                            );
                          })}
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handlePageChange(currentPage + 1)}
                          disabled={currentPage === totalPages}
                        >
                          Próximo
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="pedidos" className="space-y-4">
              <Card>
                <CardHeader>
                  <div className="flex justify-between items-center">
                    <CardTitle>Pedidos da Live</CardTitle>
                    <Button onClick={loadOrders} variant="outline" size="sm">
                      <RefreshCw className="h-4 w-4 mr-2" />
                      Atualizar
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Filtros: Busca + Data */}
                  <div className="flex flex-col sm:flex-row gap-3">
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
                      <Input
                        placeholder="Buscar por telefone, código do produto ou nome..."
                        value={orderSearchQuery}
                        onChange={(e) => setOrderSearchQuery(e.target.value)}
                        className="pl-9"
                      />
                    </div>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          className={cn(
                            "w-full sm:w-[260px] justify-start text-left font-normal",
                            orderFilterDates.length === 0 && "text-muted-foreground"
                          )}
                        >
                          <CalendarIcon className="mr-2 h-4 w-4" />
                          {orderFilterDates.length === 0
                            ? "Filtrar por data"
                            : orderFilterDates.length === 1
                              ? format(orderFilterDates[0], "dd/MM/yyyy")
                              : `${orderFilterDates.length} dias selecionados`}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0" align="end">
                        <Calendar
                          mode="multiple"
                          selected={orderFilterDates}
                          onSelect={(dates) => setOrderFilterDates(dates || [])}
                          initialFocus
                          className={cn("p-3 pointer-events-auto")}
                          locale={ptBR}
                        />
                      </PopoverContent>
                    </Popover>
                    {orderFilterDates.length > 0 && (
                      <Button variant="ghost" size="icon" onClick={() => setOrderFilterDates([])}>
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>

                  {ordersLoading ? (
                    <div className="flex justify-center p-8">
                      <Loader2 className="h-8 w-8 animate-spin" />
                    </div>
                  ) : (
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-8"></TableHead>
                             <TableHead>ID</TableHead>
                             <TableHead>Foto</TableHead>
                             <TableHead>Cliente</TableHead>
                             <TableHead>Telefone</TableHead>
                             <TableHead>Data</TableHead>
                             <TableHead>Total</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Ações</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {orders.map((order) => (
                            <>
                              <TableRow key={order.id} className="cursor-pointer" onClick={() => toggleOrderExpand(order.id)}>
                                <TableCell className="w-8 px-2">
                                  {expandedOrders.has(order.id) ? (
                                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                                  ) : (
                                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                                  )}
                                </TableCell>
                                <TableCell>{order.id}</TableCell>
                                <TableCell onClick={(e) => e.stopPropagation()}>
                                  <div className="flex items-center gap-1">
                                    {(orderCartItems[order.id] || []).slice(0, 3).map(item => (
                                      <ZoomableImage
                                        key={item.id}
                                        src={item.product_image_url || ''}
                                        alt={item.product_name || ''}
                                        className="w-12 h-12"
                                        containerClassName="w-12 h-12 rounded-md"
                                        fallback={
                                          <div className="w-12 h-12 bg-muted rounded-md flex items-center justify-center">
                                            <Package className="h-4 w-4 text-muted-foreground" />
                                          </div>
                                        }
                                      />
                                    ))}
                                    {(orderCartItems[order.id] || []).length > 3 && (
                                      <span className="text-xs text-muted-foreground">+{(orderCartItems[order.id] || []).length - 3}</span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell>
                                  <div className="flex flex-col">
                                    <span className="font-medium">{order.customer_name || '-'}</span>
                                  </div>
                                </TableCell>
                                <TableCell>{formatPhoneForDisplay(order.customer_phone)}</TableCell>
                                <TableCell>{formatBrasiliaDate(order.created_at)}</TableCell>
                                <TableCell>{formatCurrency(order.total_amount)}</TableCell>
                                <TableCell>
                                  {!order.is_paid && !order.is_cancelled && order.payment_method === 'pay_on_pickup' ? (
                                    <Badge title="Pagar na retirada: o pagamento ainda não foi recebido" className="bg-[#fef9c3] text-[#dc2626] ring-2 ring-[#eab308] hover:bg-[#fef9c3] border-0">
                                      Pago
                                    </Badge>
                                  ) : (
                                    <Badge variant={order.is_paid ? "default" : "secondary"}>
                                      {order.is_paid ? 'Pago' : 'Pendente'}
                                    </Badge>
                                  )}
                                </TableCell>
                                <TableCell>
                                  <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
                                    <Button variant="ghost" size="sm" onClick={() => handleEditOrder(order)}>
                                      <Edit className="h-4 w-4" />
                                    </Button>
                                    <Button variant="ghost" size="sm" onClick={() => handleDeleteOrder(order.id)}>
                                      <Trash2 className="h-4 w-4" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                              {expandedOrders.has(order.id) && (
                                <TableRow key={`${order.id}-items`}>
                                  <TableCell colSpan={9} className="bg-muted/30 p-0">
                                    <div className="p-3">
                                      <p className="text-xs font-medium text-muted-foreground mb-2">Produtos do pedido:</p>
                                      {(orderCartItems[order.id] || []).length === 0 ? (
                                        <p className="text-xs text-muted-foreground italic">Nenhum produto encontrado</p>
                                      ) : (
                                        <div className="space-y-1">
                                          {(orderCartItems[order.id] || []).map(item => (
                                            <div key={item.id} className="flex items-center justify-between bg-background rounded p-2 text-sm">
                                              <div className="flex items-center gap-3 flex-wrap">
                                                {item.product_image_url ? (
                                                  <img src={item.product_image_url} alt="" className="w-8 h-8 rounded object-cover" />
                                                ) : (
                                                  <div className="w-8 h-8 bg-muted rounded flex items-center justify-center">
                                                    <Package className="h-3 w-3 text-muted-foreground" />
                                                  </div>
                                                )}
                                                <span className="font-medium">{item.product_code}</span>
                                                <span className="text-muted-foreground">{item.product_name}</span>
                                                <span>x{item.qty}</span>
                                                <span className="text-muted-foreground">{formatCurrency(item.unit_price * item.qty)}</span>
                                              </div>
                                              <Button
                                                variant="ghost"
                                                size="sm"
                                                className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                                                onClick={() => handleDeleteCartItem(order, item)}
                                                disabled={deletingItems.has(item.id)}
                                              >
                                                {deletingItems.has(item.id) ? (
                                                  <Loader2 className="h-3 w-3 animate-spin" />
                                                ) : (
                                                  <X className="h-3 w-3" />
                                                )}
                                              </Button>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  </TableCell>
                                </TableRow>
                              )}
                            </>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="cadastrar" className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <UserPlus className="h-5 w-5 text-indigo-600" />
                      Cadastrar Novo Cliente
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label className="text-sm font-medium">
                          Telefone <span className="text-destructive">*</span>
                        </label>
                        <Input
                          placeholder="(00) 00000-0000"
                          value={newClientPhone}
                          onChange={(e) => setNewClientPhone(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-medium">
                          Nome completo <span className="text-muted-foreground font-normal">(opcional)</span>
                        </label>
                        <Input
                          placeholder="Nome do cliente"
                          value={newClientName}
                          onChange={(e) => setNewClientName(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-medium">
                          {isTikTok ? '@ do TikTok' : 'Instagram'} <span className="text-muted-foreground font-normal">(@usuario)</span>
                        </label>
                        <Input
                          placeholder="@usuario"
                          value={newClientInstagram}
                          onChange={(e) => setNewClientInstagram(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="flex justify-end pt-2">
                      <Button onClick={handleCreateClient} disabled={savingClient} className="bg-indigo-600 hover:bg-indigo-700">
                        {savingClient ? (
                          <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        ) : (
                          <UserPlus className="h-4 w-4 mr-2" />
                        )}
                        Cadastrar Cliente
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </div>

      {/* Edit Order Dialog */}
      <Dialog open={!!editingOrder} onOpenChange={(open) => !open && setEditingOrder(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar Pedido</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium">Telefone</label>
              <Input
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
              />
            </div>
            <div>
              <label className="text-sm font-medium">Valor Total</label>
              <Input
                type="number"
                step="0.01"
                value={editAmount}
                onChange={(e) => setEditAmount(e.target.value)}
              />
            </div>
            <div className="flex gap-2">
              <Button onClick={handleUpdateOrder}>Salvar</Button>
              <Button variant="outline" onClick={() => setEditingOrder(null)}>Cancelar</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Blocked Customer Alert - Centered */}
      <AlertDialog open={!!blockedCustomerName} onOpenChange={(open) => !open && setBlockedCustomerName(null)}>
        <AlertDialogContent className="border-destructive">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-destructive text-xl flex items-center gap-2">
              ⚠️ CLIENTE BLOQUEADA
            </AlertDialogTitle>
            <AlertDialogDescription className="text-base">
              O perfil <strong>@{blockedCustomerName}</strong> possui restrições e não pode realizar novas compras.
              {'\n\n'}Uma mensagem automática de restrição foi enviada via WhatsApp.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setBlockedCustomerName(null)}>
              Entendi
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default Live;
