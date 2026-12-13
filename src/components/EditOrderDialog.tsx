/**
 * EditOrderDialog — janela "Editar Pedido" usada na tela de pedidos.
 * Permite: adicionar produto (confere estoque), mudar quantidade, cancelar item (avisa a cliente no WhatsApp),
 * remover cupom (só pedido não pago) e editar status de pagamento, status de envio, rastreio, observação e "impresso".
 * Pedido PAGO: toda alteração pede "assinatura digital" (nome de quem alterou) e grava em `audit_logs`.
 * Tabelas: orders, carts, cart_items, products, audit_logs. Funções do banco: adjust_product_stock (estoque).
 * Edge function: zapi-send-product-canceled (mensagem de produto cancelado). A mensagem de produto adicionado
 * sai por gatilho do banco. O total do pedido é recalculado aqui: (produtos - cupom) + frete da tag [FRETE].
 */
import { useState, useEffect, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { useAuth } from '@/hooks/useAuth';
import { Loader2, Plus, Trash2, Search, Package, Truck, CheckCircle2, Clock } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { formatCurrency } from '@/lib/utils';
import { getBrasiliaDateISO } from '@/lib/date-utils';

/** Produto do catálogo (tabela `products`) usado na busca para adicionar ao pedido. */
interface Product {
  id: number;
  name: string;
  code: string;
  price: number;
  promotional_price?: number | null;
  image_url?: string;
}

/** Item do carrinho do pedido (tabela `cart_items`), com o produto ligado quando ainda existe. */
interface CartItem {
  id?: number;
  product_id: number;
  qty: number;
  unit_price: number;
  product?: Product;
  // cópia gravada no item (cart_items) — usada quando o produto foi apagado/alterado
  product_name?: string | null;
  product_code?: string | null;
  product_image_url?: string | null;
}

/** Pedido recebido da tela de pedidos (tabela `orders`). */
interface Order {
  id: number;
  tenant_order_number?: number;
  customer_phone: string;
  customer_name?: string;
  event_type: string;
  event_date: string;
  total_amount: number;
  cart_id?: number;
  is_paid?: boolean;
  printed?: boolean;
  observation?: string;
  melhor_envio_tracking_code?: string;
  order_status?: string | null;
  coupon_code?: string | null;
  coupon_discount?: number | null;

  cart_items?: {
    id: number;
    qty: number;
    unit_price: number;
    product: {
      name: string;
      code: string;
      image_url?: string;
    };
  }[];
}

/** Props: open/onOpenChange controlam a janela; order é o pedido; onOrderUpdated recarrega a lista de quem chamou. */
interface EditOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: Order | null;
  onOrderUpdated: () => void;
}

/** Componente da janela de edição do pedido. */
export const EditOrderDialog = ({ open, onOpenChange, order, onOrderUpdated }: EditOrderDialogProps) => {
  const { toast } = useToast();
  const { profile } = useAuth();
  const [loading, setLoading] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [cartSearchQuery, setCartSearchQuery] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [unitPrice, setUnitPrice] = useState(0);
  const [cartId, setCartId] = useState<number | null>(null);
  const [isPaid, setIsPaid] = useState<boolean>(false);
  const [trackingCode, setTrackingCode] = useState<string>('');
  const [observation, setObservation] = useState<string>('');
  const [printed, setPrinted] = useState<boolean>(false);
  const [orderStatus, setOrderStatus] = useState<'em_separacao' | 'envio_pendente' | 'enviado' | 'liberado_retirada' | 'entregue' | ''>('');
  const [savingMeta, setSavingMeta] = useState(false);
  const [couponCode, setCouponCode] = useState<string | null>(null);
  const [couponDiscount, setCouponDiscount] = useState<number>(0);
  const [removingCoupon, setRemovingCoupon] = useState(false);


  // ===== Assinatura digital para edição de pedidos pagos =====
  // IMPORTANTE: a assinatura é solicitada a CADA alteração (não é cacheada).
  const [signerName, setSignerName] = useState<string>('');
  const [signaturePromptOpen, setSignaturePromptOpen] = useState(false);
  const [signatureInput, setSignatureInput] = useState('');
  const signatureResolverRef = useRef<((name: string | null) => void) | null>(null);

  /**
   * Pede o nome de quem está alterando (só se o pedido estiver pago).
   * Devolve: '' quando não é pago, o nome digitado, ou null se a pessoa cancelou.
   * ATENÇÃO: usa o estado isPaid da tela; se o lojista trocar o select para "Pendente" antes, alterações em pedido pago passam sem assinatura e sem registro em audit_logs.
   */
  const ensureSignature = (): Promise<string | null> => {
    if (!isPaid) return Promise.resolve('');
    // Sempre abre o prompt — nunca reaproveita assinatura anterior
    return new Promise((resolve) => {
      signatureResolverRef.current = resolve;
      setSignatureInput('');
      setSignaturePromptOpen(true);
    });
  };

  /** Grava a alteração assinada em `audit_logs` (ação paid_order_edited_with_signature). Erro aqui não bloqueia. */
  const logSignedEdit = async (
    signature: string,
    actionType: string,
    description: string,
    details: Record<string, any>,
  ) => {
    if (!isPaid || !signature?.trim() || !order) return;
    try {
      await (supabase as any).from('audit_logs').insert({
        entity: 'order',
        entity_id: String(order.id),
        action: 'paid_order_edited_with_signature',
        tenant_id: profile?.tenant_id,
        meta: {
          signer_name: signature.trim(),
          action_type: actionType,
          description,
          user_id: profile?.id,
          user_email: profile?.email,
          order_id: order.id,
          tenant_order_number: order.tenant_order_number,
          changed_at: new Date().toISOString(),
          ...details,
        },
      });
    } catch (e) {
      console.error('Erro ao registrar assinatura digital:', e);
    }
  };

  /** Soma/subtrai estoque do produto pela função do banco `adjust_product_stock`. Devolve o novo número. */
  const adjustProductStock = async (productId: number, quantityDelta: number) => {
    const { data, error } = await supabase.rpc('adjust_product_stock', {
      p_product_id: productId,
      p_quantity_delta: quantityDelta,
    });

    if (error) throw error;
    return Number(data);
  };

// ===== Seção: Carregar dados ao abrir a janela =====
// Copia os dados do pedido para os campos da tela e busca o cupom mais atual no banco.
useEffect(() => {
  if (open && order) {
    setCartId(order.cart_id ?? null);
    setIsPaid(!!order.is_paid);
    setTrackingCode(order.melhor_envio_tracking_code || '');
    setObservation(order.observation || '');
    setPrinted(!!order.printed);
    setOrderStatus((order.order_status as any) || '');
    setCouponCode(order.coupon_code ?? null);
    setCouponDiscount(Number(order.coupon_discount || 0));
    setSignerName('');
    setSignaturePromptOpen(false);
    setSignatureInput('');
    // Buscar cupom mais atual do banco (caso a lista tenha vindo sem esses campos)
    (async () => {
      try {
        const { data } = await supabaseTenant
          .from('orders')
          .select('coupon_code, coupon_discount')
          .eq('id', order.id)
          .maybeSingle();
        if (data) {
          setCouponCode((data as any).coupon_code ?? null);
          setCouponDiscount(Number((data as any).coupon_discount || 0));
        }
      } catch (e) {
        console.error('Erro ao carregar cupom do pedido:', e);
      }
    })();

  }
}, [open, order]);

// Quando já existe carrinho, carrega os itens dele.
useEffect(() => {
  if (open && cartId) {
    loadCartItems(cartId);
  }
}, [open, cartId]);


  /** Busca até 200 produtos ativos, filtrando por código ou nome (tira % , ( ) do texto para não quebrar o filtro). */
  const loadProducts = async (term: string = '') => {
    try {
      let query: any = supabaseTenant
        .from('products')
        .select('*')
        .eq('is_active', true);
      const t = term.trim().replace(/[%,()]/g, '');
      if (t) query = query.or(`code.ilike.%${t}%,name.ilike.%${t}%`);
      const { data, error } = await query.order('name').limit(200);

      if (error) throw error;
      setProducts((data as any) || []);
    } catch (error: any) {
      console.error('Error loading products:', error);
      toast({
        title: 'Erro',
        description: error?.message || 'Erro ao carregar produtos',
        variant: 'destructive'
      });
    }
  };

  // Busca de produtos com espera de 300 ms depois da digitação.
  useEffect(() => {
    if (!open) return;
    const h = setTimeout(() => loadProducts(searchQuery), 300);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, open]);

  /** Carrega os itens do carrinho do pedido junto com os dados do produto. */
  const loadCartItems = async (id?: number | null) => {
    const effectiveId = id ?? cartId;
    if (!effectiveId) return;

    try {
      const { data, error } = await supabaseTenant
        .from('cart_items')
        .select(`
          *,
          product:products!cart_items_product_id_fkey (*)
        `)
        .eq('cart_id', effectiveId);

      if (error) throw error;
      setCartItems((data as any) || []);
    } catch (error: any) {
      console.error('Error loading cart items:', error);
      toast({
        title: 'Erro',
        description: error?.message || 'Erro ao carregar itens do pedido',
        variant: 'destructive'
      });
    }
  };

  /** Garante que o pedido tem carrinho: se não tiver, cria um em `carts` e liga ao pedido. Devolve o id ou null. */
  const createCartIfNeeded = async (): Promise<number | null> => {
    if (order?.cart_id) return order.cart_id;

    try {
      const { data, error } = await supabaseTenant
        .from('carts')
        .insert({
          customer_phone: order?.customer_phone || '',
          event_type: order?.event_type || 'BAZAR',
          event_date: order?.event_date || getBrasiliaDateISO(),
          status: 'OPEN'
        })
        .select()
        .single();

      if (error) throw error;

      // Update order with cart_id
      const { error: updateError } = await supabaseTenant
        .from('orders')
        .update({ cart_id: data.id })
        .eq('id', order?.id || 0);

      if (updateError) throw updateError;

      // keep local state in sync
      setCartId(data.id);
      onOrderUpdated?.();

      return data.id;
    } catch (error) {
      console.error('Error creating cart:', error);
      return null;
    }
  };

  // ===== Seção: Adicionar, cancelar e mudar quantidade de itens =====
  /** Adiciona o produto escolhido ao pedido (ou soma à quantidade, se já estiver lá). */
  const addProductToOrder = async () => {
    if (!selectedProduct || !order) return;

    // Pedido pago: precisa da assinatura; null = cancelou.
    const signature = await ensureSignature();
    if (signature === null) return;

    setLoading(true);
    try {
      // STOCK VALIDATION: Fresh read from DB to prevent race conditions
      const existingItem = cartItems.find(item => item.product_id === selectedProduct.id);

      const { data: freshProduct, error: freshError } = await supabaseTenant
        .from('products')
        .select('stock')
        .eq('id', selectedProduct.id)
        .single();

      if (freshError || !freshProduct) {
        toast({ title: 'Erro', description: 'Não foi possível verificar estoque atual', variant: 'destructive' });
        setLoading(false);
        return;
      }

      if (quantity > freshProduct.stock) {
        toast({
          title: 'Estoque insuficiente',
          description: `Estoque disponível: ${freshProduct.stock}. Não é possível adicionar ${quantity} unidade(s).`,
          variant: 'destructive'
        });
        setLoading(false);
        return;
      }

      // Preço: o digitado; se zero, o promocional (se houver) ou o normal.
      const targetCartId = await createCartIfNeeded();
      if (!targetCartId) throw new Error('Não foi possível criar/obter carrinho');

      const effectiveUnitPrice = unitPrice || ((selectedProduct.promotional_price && selectedProduct.promotional_price > 0)
        ? selectedProduct.promotional_price
        : selectedProduct.price);

      // Reserva o estoque atomicamente antes de alterar o item do pedido.
      await adjustProductStock(selectedProduct.id, quantity);

      // Se gravar o item falhar, devolve o estoque reservado.
      try {
        if (existingItem) {
          const { error } = await supabaseTenant
            .from('cart_items')
            .update({
              qty: existingItem.qty + quantity,
              unit_price: effectiveUnitPrice
            })
            .eq('id', existingItem.id);

          if (error) throw error;
        } else {
          const { error } = await supabaseTenant
            .from('cart_items')
            .insert({
              cart_id: targetCartId,
              product_id: selectedProduct.id,
              qty: quantity,
              unit_price: effectiveUnitPrice,
              product_name: selectedProduct.name,
              product_code: selectedProduct.code,
              product_image_url: selectedProduct.image_url
            });

          if (error) throw error;
        }
      } catch (cartError) {
        await adjustProductStock(selectedProduct.id, -quantity);
        throw cartError;
      }

      // Mensagem enviada automaticamente via trigger do banco

      // Reload cart items
      await loadCartItems(targetCartId);
      await updateOrderTotal(targetCartId);

      // Reset form
      setSelectedProduct(null);
      setQuantity(1);
      setUnitPrice(0);

      await logSignedEdit(
        signature,
        'add_product',
        `Adicionou ${quantity}x ${selectedProduct.code} - ${selectedProduct.name} (${formatCurrency(effectiveUnitPrice)} cada)`,
        {
          product_id: selectedProduct.id,
          product_code: selectedProduct.code,
          product_name: selectedProduct.name,
          qty: quantity,
          unit_price: effectiveUnitPrice,
        },
      );

      toast({
        title: 'Sucesso',
        description: 'Produto adicionado e mensagem enviada'
      });
    } catch (error: any) {
      console.error('Error adding product:', error);
      toast({
        title: 'Erro',
        description: error?.message || 'Erro ao adicionar produto',
        variant: 'destructive'
      });
    } finally {
      setLoading(false);
    }
  };

  /**
   * Cancela um item do pedido: registra a assinatura (se pago), avisa a cliente por WhatsApp,
   * devolve o estoque e apaga o item. Depois recalcula o total.
   * ATENÇÃO: o registro em audit_logs é gravado antes da remoção; se a remoção falhar, o log fica mesmo assim.
   */
  const removeItem = async (itemId: number) => {
    const item = cartItems.find(i => i.id === itemId);
    if (!item) return;

    const productName = item.product?.name || item.product_name || 'produto';
    const productCode = item.product?.code || item.product_code || '';
    const qtyToReturn = item.qty || 1;
    
    if (!confirm(`Tem certeza que deseja cancelar ${productName}? Uma mensagem será enviada ao cliente.`)) {
      return;
    }

    const signature = await ensureSignature();
    if (signature === null) return;

    setLoading(true);
    try {
      await logSignedEdit(
        signature,
        'remove_product',
        `Removeu ${qtyToReturn}x ${productCode} - ${productName}`,
        {
          item_id: itemId,
          product_id: item.product_id,
          product_code: productCode,
          product_name: productName,
          qty: qtyToReturn,
        },
      );
      // Enviar mensagem de cancelamento via Z-API
      const { error: zapiError } = await supabase.functions.invoke('zapi-send-product-canceled', {
        body: {
          tenant_id: profile?.tenant_id,
          customer_phone: order?.customer_phone,
          product_name: productName,
          product_code: productCode
        }
      });

      if (zapiError) {
        console.error('Erro ao enviar mensagem Z-API:', zapiError);
      }

      // Devolve o estoque antes de apagar; se apagar falhar, desfaz a devolução.
      if (item.product_id) {
        await adjustProductStock(item.product_id, -qtyToReturn);
      }

      // Remover item do carrinho após devolver o estoque.
      const { error } = await supabaseTenant
        .from('cart_items')
        .delete()
        .eq('id', itemId);

      if (error) {
        if (item.product_id) await adjustProductStock(item.product_id, qtyToReturn);
        throw error;
      }

      await loadCartItems(cartId);
      await updateOrderTotal(cartId);

      toast({
        title: 'Produto Cancelado',
        description: zapiError 
          ? 'Produto removido e estoque devolvido (erro ao enviar mensagem)' 
          : 'Produto removido, estoque devolvido e mensagem de cancelamento enviada'
      });
    } catch (error: any) {
      console.error('Error removing item:', error);
      toast({
        title: 'Erro',
        description: error?.message || 'Erro ao cancelar produto',
        variant: 'destructive'
      });
    } finally {
      setLoading(false);
    }
  };

  /** Muda a quantidade de um item: ajusta o estoque pela diferença e grava a nova quantidade. */
  const updateItemQuantity = async (itemId: number, newQty: number) => {
    if (newQty <= 0) return;

    const existing = cartItems.find(i => i.id === itemId);
    const oldQty = existing?.qty;
    if (oldQty === undefined || oldQty === newQty) return;

    const delta = newQty - oldQty;
    const productId = existing?.product_id;

    const signature = await ensureSignature();
    if (signature === null) return;

    try {
      if (productId) {
        await adjustProductStock(productId, delta);
      }

      const { error } = await supabaseTenant
        .from('cart_items')
        .update({ qty: newQty })
        .eq('id', itemId);

      if (error) {
        if (productId) await adjustProductStock(productId, -delta);
        throw error;
      }


      await logSignedEdit(
        signature,
        'update_quantity',
        `Alterou quantidade de ${existing?.product?.code || ''} - ${existing?.product?.name || ''} de ${oldQty} para ${newQty}`,
        {
          item_id: itemId,
          product_id: existing?.product_id,
          product_code: existing?.product?.code,
          product_name: existing?.product?.name,
          old_qty: oldQty,
          new_qty: newQty,
        },
      );

      await loadCartItems(cartId);
      await updateOrderTotal(cartId);
    } catch (error: any) {
      console.error('Error updating quantity:', error);
      toast({
        title: 'Erro',
        description: error?.message || 'Erro ao atualizar quantidade',
        variant: 'destructive'
      });
    }
  };

  // ===== Seção: Cálculo do total do pedido =====
  // Extrai valor do frete do campo observation
  const extractFreightFromObservation = (observation: string | null | undefined): number => {
    if (!observation) return 0;

    // Só considerar frete quando a tag [FRETE] estiver presente.
    // Evita capturar valores de outras tags como [COUPON_DISCOUNT] R$ 44.00,
    // [PIX_DISCOUNT] R$ 10.00, [PRESENTE] R$ 5.00 etc. — que quebravam o total do pedido.
    const freteTagMatch = observation.match(/\[FRETE\][^\[]*?R\$\s*([\d]+[.,][\d]{2})/i);
    if (freteTagMatch) {
      return parseFloat(freteTagMatch[1].replace(',', '.')) || 0;
    }

    return 0;
  };

  /**
   * Recalcula e grava `orders.total_amount` = (soma dos itens - desconto do cupom) + frete.
   * O frete vem da observação (tag [FRETE] R$ x,xx).
   */
  const updateOrderTotal = async (id?: number | null) => {
    const effectiveId = id ?? cartId;
    if (!effectiveId || !order) return;

    try {
      // Buscar itens do carrinho
      const { data, error } = await supabaseTenant
        .from('cart_items')
        .select('qty, unit_price')
        .eq('cart_id', effectiveId);

      if (error) throw error;

      // Buscar observation + descontos do pedido
      const { data: orderData, error: orderError } = await supabaseTenant
        .from('orders')
        .select('observation, coupon_discount')
        .eq('id', order.id)
        .maybeSingle();

      if (orderError) throw orderError;

      // Calcular total dos produtos
      const productsTotal = (data || []).reduce((sum: number, item: any) => sum + (item.qty * item.unit_price), 0);

      // Extrair frete real da observation (só se tiver tag [FRETE])
      const freightValue = extractFreightFromObservation(orderData?.observation);

      // Desconto de cupom (já congelado no pedido)
      const couponDiscount = Number(orderData?.coupon_discount || 0);

      // Fórmula oficial: (subtotal - coupon_discount) + freight
      const total = Math.max(0, productsTotal - couponDiscount) + freightValue;

      console.log(`[updateOrderTotal] Pedido #${order.id}: Produtos=${productsTotal}, Frete=${freightValue}, Cupom=${couponDiscount}, Total=${total}`);

      const { error: updateError } = await supabaseTenant
        .from('orders')
        .update({ total_amount: total })
        .eq('id', order.id);

      if (updateError) throw updateError;
    } catch (error) {
      console.error('Error updating order total:', error);
    }
  };


  // Filtro local da lista de produtos pelo texto digitado.
  const filteredProducts = products.filter(product =>
    product.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    product.code.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // Soma dos itens (sem frete e sem cupom) mostrada no topo da lista.
  const currentTotal = cartItems.reduce((sum, item) => sum + (item.qty * item.unit_price), 0);

  /** Remove o cupom do pedido (só em pedido não pago) e recalcula o total. */
  const handleRemoveCoupon = async () => {
    if (!order || isPaid) return;
    if (!couponCode && !couponDiscount) return;
    if (!confirm(`Remover o cupom "${couponCode || ''}" deste pedido? O total será recalculado.`)) return;
    setRemovingCoupon(true);
    try {
      const { error } = await supabaseTenant
        .from('orders')
        .update({ coupon_code: null, coupon_discount: 0 })
        .eq('id', order.id);
      if (error) throw error;
      setCouponCode(null);
      setCouponDiscount(0);
      await updateOrderTotal(cartId);
      toast({ title: 'Cupom removido', description: 'O total do pedido foi recalculado.' });
      onOrderUpdated();
    } catch (e: any) {
      console.error('Erro ao remover cupom:', e);
      toast({ title: 'Erro ao remover cupom', description: e?.message || 'Tente novamente.', variant: 'destructive' });
    } finally {
      setRemovingCoupon(false);
    }
  };


  // ===== Seção: Tela =====
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Editar Pedido #{order?.tenant_order_number || order?.id}</DialogTitle>
          <DialogDescription>Gerencie itens, quantidades e valores do pedido.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Left column: Add products */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold">Adicionar Produtos</h3>
            
            {/* Busca, escolha do produto, quantidade, preço e botão adicionar */}
            <div className="space-y-3">
              <div>
                <Label>Buscar Produto</Label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
                  <Input
                    placeholder="Nome ou código do produto"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-10"
                  />
                </div>
              </div>

              <div>
                <Label>Produto</Label>
                <Select
                  value={selectedProduct?.id.toString() || ''}
                  onValueChange={(value) => {
                    const product = products.find(p => p.id.toString() === value);
                    setSelectedProduct(product || null);
                    setUnitPrice((product?.promotional_price && product.promotional_price > 0) ? product.promotional_price : (product?.price || 0));
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione um produto" />
                  </SelectTrigger>
                  <SelectContent>
                    {filteredProducts.map((product) => (
                      <SelectItem key={product.id} value={product.id.toString()}>
                        {product.name} - {product.code} ({formatCurrency(product.price)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Quantidade</Label>
                  <Input
                    type="number"
                    min="1"
                    value={quantity}
                    onChange={(e) => setQuantity(parseInt(e.target.value) || 1)}
                  />
                </div>
                <div>
                  <Label>Preço Unitário</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(parseFloat(e.target.value) || 0)}
                  />
                </div>
              </div>

              <Button 
                onClick={addProductToOrder} 
                disabled={!selectedProduct || loading}
                className="w-full"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Plus className="h-4 w-4 mr-2" />}
                Adicionar Produto
              </Button>
            </div>
          </div>

          {/* Right column: Current items */}
          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-lg font-semibold">Itens do Pedido</h3>
              <Badge variant="outline">Total: {formatCurrency(currentTotal)}</Badge>
            </div>

            {/* Busca dentro dos itens já no pedido */}
            <Input
              placeholder="Buscar nos itens do pedido (nome ou código)..."
              value={cartSearchQuery}
              onChange={(e) => setCartSearchQuery(e.target.value)}
            />

            {/* Lista de itens do pedido (com foto, quantidade editável e botão cancelar) */}
            <div className="space-y-3 max-h-96 overflow-y-auto">
              {cartItems.length === 0 ? (
                <Card>
                  <CardContent className="p-6 text-center text-muted-foreground">
                    Nenhum item no pedido
                  </CardContent>
                </Card>
              ) : (() => {
                const q = cartSearchQuery.trim().toLowerCase();
                const filtered = q
                  ? cartItems.filter((item) => {
                      const name = (item.product?.name || item.product_name || '').toLowerCase();
                      const code = (item.product?.code || item.product_code || '').toLowerCase();
                      return name.includes(q) || code.includes(q);
                    })
                  : cartItems;
                if (filtered.length === 0) {
                  return (
                    <Card>
                      <CardContent className="p-6 text-center text-muted-foreground">
                        Nenhum item encontrado para "{cartSearchQuery}"
                      </CardContent>
                    </Card>
                  );
                }
                return filtered.map((item) => {
                  const productName = item.product?.name || item.product_name || 'Produto deletado';
                  const productCode = item.product?.code || item.product_code || 'N/A';
                  const productImage = item.product?.image_url || item.product_image_url;
                  
                  return (
                    <Card key={item.id}>
                      <CardContent className="p-4">
                        <div className="flex justify-between items-start gap-3">
                          {/* Product Image */}
                          <div className="flex-shrink-0">
                            {productImage ? (
                              <img 
                                src={productImage} 
                                alt={productName}
                                className="w-12 h-12 object-cover rounded border"
                              />
                            ) : (
                              <div className="w-12 h-12 bg-muted rounded border flex items-center justify-center text-xs text-muted-foreground">
                                Sem foto
                              </div>
                            )}
                          </div>
                          <div className="flex-1">
                            <h4 className="font-medium">{productName}</h4>
                            <p className="text-sm text-muted-foreground">
                              Código: {productCode}
                            </p>
                            <p className="text-sm">
                              {formatCurrency(item.unit_price)} × {item.qty} = {formatCurrency(item.qty * item.unit_price)}
                            </p>
                          </div>
                        <div className="flex items-center gap-2">
                          <Input
                            type="number"
                            min="1"
                            value={item.qty}
                            onChange={(e) => updateItemQuantity(item.id!, parseInt(e.target.value) || 1)}
                            className="w-20"
                          />
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => removeItem(item.id!)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                  );
                });
              })()}
            </div>
          </div>
        </div>

        {/* Cupom aplicado */}
        {(couponCode || couponDiscount > 0) && (
          <div className="pt-4 border-t">
            <Label>Cupom aplicado</Label>
            <div className="mt-2 flex items-center justify-between gap-3 rounded-md border border-dashed border-emerald-300 bg-emerald-50 px-3 py-2">
              <div className="text-sm">
                <div className="font-semibold text-emerald-800">
                  {couponCode || '—'}
                </div>
                <div className="text-emerald-700">
                  Desconto: {formatCurrency(couponDiscount)}
                </div>
              </div>
              {isPaid ? (
                <span className="text-[11px] text-muted-foreground">Pedido pago — cupom bloqueado</span>
              ) : (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={handleRemoveCoupon}
                  disabled={removingCoupon}
                >
                  {removingCoupon ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4 mr-1" />}
                  Remover cupom
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Status / Rastreio / Observação / Impresso */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t">

          <div>
            <Label>Status Pagamento</Label>
            <Select value={isPaid ? 'pago' : 'pendente'} onValueChange={(v) => setIsPaid(v === 'pago')}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="pago">Pago</SelectItem>
                <SelectItem value="pendente">Pendente</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex gap-2 mt-2">
              <button
                type="button"
                onClick={() => setOrderStatus(orderStatus === 'em_separacao' ? '' : 'em_separacao')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                  orderStatus === 'em_separacao'
                    ? 'bg-[#fef3c7] text-[#b45309] border-[#fcd34d]'
                    : 'bg-white text-[#6b7280] border-[#e5e7eb] hover:bg-[#f9fafb]'
                }`}
              >
                <Package className="w-3 h-3" /> Em Separação
              </button>
              <button
                type="button"
                onClick={() => setOrderStatus(orderStatus === 'envio_pendente' ? '' : 'envio_pendente')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                  orderStatus === 'envio_pendente'
                    ? 'bg-[#ffedd5] text-[#c2410c] border-[#fdba74]'
                    : 'bg-white text-[#6b7280] border-[#e5e7eb] hover:bg-[#f9fafb]'
                }`}
              >
                <Clock className="w-3 h-3" /> Envio Pendente
              </button>
              <button
                type="button"
                onClick={() => setOrderStatus(orderStatus === 'enviado' ? '' : 'enviado')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                  orderStatus === 'enviado'
                    ? 'bg-[#dcfce7] text-[#15803d] border-[#86efac]'
                    : 'bg-white text-[#6b7280] border-[#e5e7eb] hover:bg-[#f9fafb]'
                }`}
              >
                <Truck className="w-3 h-3" /> Enviado
              </button>
              <button
                type="button"
                onClick={() => setOrderStatus(orderStatus === 'liberado_retirada' ? '' : 'liberado_retirada')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                  orderStatus === 'liberado_retirada'
                    ? 'bg-[#e0e7ff] text-[#4338ca] border-[#a5b4fc]'
                    : 'bg-white text-[#6b7280] border-[#e5e7eb] hover:bg-[#f9fafb]'
                }`}
              >
                <Package className="w-3 h-3" /> Liberado para Retirada
              </button>
              <button
                type="button"
                onClick={() => setOrderStatus(orderStatus === 'entregue' ? '' : 'entregue')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                  orderStatus === 'entregue'
                    ? 'bg-[#bbf7d0] text-[#166534] border-[#4ade80]'
                    : 'bg-white text-[#6b7280] border-[#e5e7eb] hover:bg-[#f9fafb]'
                }`}
              >
                <CheckCircle2 className="w-3 h-3" /> Entregue
              </button>
            </div>
          </div>

          <div>
            <Label>Código de Rastreio</Label>
            <Input
              value={trackingCode}
              onChange={(e) => setTrackingCode(e.target.value)}
              placeholder="Ex.: AA123456789BR"
            />
            <p className="text-[11px] text-muted-foreground mt-1">
              Ao preencher o rastreio o status muda automaticamente para "Enviado".
            </p>
          </div>

          <div className="md:col-span-2">
            <Label>Observação</Label>
            <Textarea
              rows={3}
              value={observation}
              onChange={(e) => setObservation(e.target.value)}
              placeholder="Ex.: [FRETE] Envio Fedex Express"
            />
          </div>

          <div className="md:col-span-2 flex items-center gap-2">
            <Checkbox id="printed-check" checked={printed} onCheckedChange={(c) => setPrinted(!!c)} />
            <Label htmlFor="printed-check" className="cursor-pointer">Marcar como Impresso</Label>
          </div>
        </div>

        {/* Botões cancelar e salvar dados do pedido */}
        <div className="flex justify-end gap-2 pt-4 border-t">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={savingMeta}>
            Cancelar
          </Button>
          <Button
            disabled={savingMeta}
            onClick={async () => {
              if (!order) return;

              // Status final: "entregue" ganha; senão, ter rastreio vira "enviado"; senão, o status escolhido.
              // Detectar mudanças relevantes em campos meta de pedido pago
              const trimmedTracking = trackingCode.trim();
              const finalStatus = orderStatus === 'entregue'
                ? 'entregue'
                : (trimmedTracking ? 'enviado' : (orderStatus || null));

              const metaChanged =
                (!!order.is_paid) !== isPaid ||
                (order.melhor_envio_tracking_code || '') !== trimmedTracking ||
                (order.observation || '') !== (observation || '') ||
                (!!order.printed) !== printed ||
                (order.order_status || null) !== finalStatus;

              // Pedido pago com mudança: pede assinatura antes de salvar.
              let metaSignature: string | null = null;
              if (order.is_paid && metaChanged) {
                metaSignature = await ensureSignature();
                if (metaSignature === null) return;
              }

              setSavingMeta(true);
              try {
                const { error } = await (supabaseTenant as any)
                  .from('orders')
                  .update({
                    is_paid: isPaid,
                    melhor_envio_tracking_code: trimmedTracking || null,
                    // Código digitado manualmente = lojista marcou como enviado
                    ...(trimmedTracking && (order.melhor_envio_tracking_code || '') !== trimmedTracking && !/retir/i.test(trimmedTracking)
                      ? { tracking_posted: true }
                      : {}),
                    observation: observation || null,
                    printed,
                    order_status: finalStatus,
                  })
                  .eq('id', order.id);

                if (error) throw error;

                // Pedido pago: registra em audit_logs o que mudou (antes -> depois).
                if (order.is_paid && metaChanged && metaSignature) {
                  const changes: string[] = [];
                  if ((!!order.is_paid) !== isPaid) changes.push(`pago: ${order.is_paid} → ${isPaid}`);
                  if ((order.melhor_envio_tracking_code || '') !== trimmedTracking)
                    changes.push(`rastreio: "${order.melhor_envio_tracking_code || ''}" → "${trimmedTracking}"`);
                  if ((order.observation || '') !== (observation || ''))
                    changes.push(`observação alterada`);
                  if ((!!order.printed) !== printed) changes.push(`impresso: ${order.printed} → ${printed}`);
                  if ((order.order_status || null) !== finalStatus)
                    changes.push(`status: "${order.order_status || ''}" → "${finalStatus || ''}"`);

                  await logSignedEdit(
                    metaSignature,
                    'update_order_meta',
                    `Alterou dados do pedido: ${changes.join('; ')}`,
                    {
                      previous: {
                        is_paid: order.is_paid,
                        tracking_code: order.melhor_envio_tracking_code || null,
                        observation: order.observation || null,
                        printed: !!order.printed,
                        order_status: order.order_status || null,
                      },
                      next: {
                        is_paid: isPaid,
                        tracking_code: trimmedTracking || null,
                        observation: observation || null,
                        printed,
                        order_status: finalStatus,
                      },
                    },
                  );
                }

                // Recalcular subtotal e total após salvar (garante consistência mesmo
                // quando algo escapou dos gatilhos locais — remoção de item, cupom, frete etc.)
                await updateOrderTotal(cartId);

                toast({ title: 'Pedido atualizado', description: 'Alterações salvas e total recalculado.' });
                onOrderUpdated();
                onOpenChange(false);

              } catch (e: any) {
                console.error('Erro ao salvar pedido:', e);
                toast({
                  title: 'Erro ao salvar',
                  description: e?.message || 'Não foi possível atualizar o pedido.',
                  variant: 'destructive',
                });
              } finally {
                setSavingMeta(false);
              }
            }}
          >
            {savingMeta && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
            Salvar Alterações
          </Button>
        </div>
      </DialogContent>

      {/* Modal de assinatura digital para edição de pedidos pagos */}
      <Dialog
        open={signaturePromptOpen}
        onOpenChange={(o) => {
          if (!o && signatureResolverRef.current) {
            signatureResolverRef.current(null);
            signatureResolverRef.current = null;
          }
          setSignaturePromptOpen(o);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Assinatura digital</DialogTitle>
            <DialogDescription>
              Este pedido já está pago. Informe seu nome completo para registrar quem está realizando esta alteração.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Label htmlFor="signer-name">Seu nome</Label>
            <Input
              id="signer-name"
              autoFocus
              value={signatureInput}
              onChange={(e) => setSignatureInput(e.target.value)}
              placeholder="Ex.: Maria Silva"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && signatureInput.trim().length >= 2) {
                  const name = signatureInput.trim();
                  setSignerName(name);
                  setSignaturePromptOpen(false);
                  signatureResolverRef.current?.(name);
                  signatureResolverRef.current = null;
                }
              }}
              maxLength={120}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setSignaturePromptOpen(false);
                signatureResolverRef.current?.(null);
                signatureResolverRef.current = null;
              }}
            >
              Cancelar
            </Button>
            <Button
              disabled={signatureInput.trim().length < 2}
              onClick={() => {
                const name = signatureInput.trim();
                setSignerName(name);
                setSignaturePromptOpen(false);
                signatureResolverRef.current?.(name);
                signatureResolverRef.current = null;
              }}
            >
              Confirmar e assinar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
};