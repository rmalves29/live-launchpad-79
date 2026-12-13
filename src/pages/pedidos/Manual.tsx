/**
 * Tela "Pedidos Manual" (menu Pedidos): lançamento de venda avulsa (bazar) pelo telefone da cliente.
 * Componente padrão exportado: PedidosManual.
 * O que faz: lista os produtos ativos do tipo BAZAR ou AMBOS; em cada linha a equipe digita o telefone e a quantidade
 * e clica em "Lançar". O lançamento reaproveita o pedido em aberto da cliente no dia (ou cria um pedido BAZAR novo),
 * cria o carrinho se precisar, grava o item e baixa o estoque.
 * Tabelas: products, customers (cliente bloqueada), orders, carts, cart_items e integration_whatsapp.
 * Edge function chamada: zapi-send-message (aviso de cliente bloqueada e de limite por cliente).
 * A mensagem de "item adicionado" no WhatsApp NÃO sai daqui: quem manda é o gatilho do banco send_whatsapp_on_item_added.
 * Regra: se a gravação do item falhar, o pedido e o carrinho criados nesta mesma tentativa são apagados (desfazer).
 * Tela parecida para lives: Live.tsx (lança pelo @ do Instagram ou TikTok).
 */
import { useState, useEffect } from 'react';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { supabase } from '@/integrations/supabase/client';
import { parsePurchaseLimitError, purchaseLimitCustomerMessage } from '@/lib/purchase-limit';
import { getBrasiliaDateISO, formatBrasiliaDate } from '@/lib/date-utils';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Loader2, Search, RefreshCw, Plus } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useTenant } from '@/hooks/useTenant';
import { normalizeForStorage, formatPhoneForDisplay } from '@/lib/phone-utils';
import { formatCurrency } from '@/lib/utils';


/** Produto como vem da tabela products (só os campos usados nesta tela). */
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


// ===== Seção: Componente da tela =====
/** Tela de lançamento manual. Usa o cliente supabaseTenant, que já filtra os dados pela empresa logada. */
const PedidosManual = () => {
  const { toast } = useToast();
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
  // Estados da tela: produtos, busca, telefone padrão, itens por página, telefone e quantidade por produto e lançamentos em andamento.
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [defaultPhone, setDefaultPhone] = useState('');
  const [itemsPerPage, setItemsPerPage] = useState('10');
  const [phones, setPhones] = useState<{[key: number]: string}>({});
  const [quantities, setQuantities] = useState<{[key: number]: number}>({});
  const [processingIds, setProcessingIds] = useState<Set<number>>(new Set());

  // ===== Seção: Busca de produtos =====
  /** Carrega os produtos ativos de BAZAR ou AMBOS, ordenados por código, com busca por código (com ou sem "C") ou por nome. */
  const loadProducts = async () => {
    try {
      setLoading(true);
      let query = supabaseTenant
        .from('products')
        .select('*')
        .eq('is_active', true)
        .in('sale_type', ['BAZAR', 'AMBOS'])
        .order('code');

      if (searchQuery) {
        // Search by code (with or without C) or name
        const cleanCode = searchQuery.replace(/[^0-9]/g, '');
        const codeWithC = cleanCode ? `C${cleanCode}` : '';
        
        query = query.or(`code.ilike.%${searchQuery}%,name.ilike.%${searchQuery}%,code.ilike.%${codeWithC}%`);
      }

      const limit = parseInt(itemsPerPage);
      query = query.limit(limit);

      const { data, error } = await query;

      if (error) throw error;
      setProducts(data || []);
    } catch (error: any) {
      console.error('Error loading products:', error);
      toast({
        title: 'Erro',
        description: error?.message || 'Erro ao carregar produtos',
        variant: 'destructive'
      });
    } finally {
      setLoading(false);
    }
  };

  // Recarrega a lista quando muda a busca ou a quantidade de itens por página.
  useEffect(() => {
    loadProducts();
  }, [searchQuery, itemsPerPage]);

  // ===== Seção: Campos de telefone e quantidade =====
  /** Deixa o telefone no formato em que é salvo no banco. */
  const normalizePhone = (phone: string): string => {
    return normalizeForStorage(phone);
  };

  /** Formata o telefone para mostrar na tela. */
  // ATENÇÃO: esta função não é usada em nenhum lugar da tela (código morto).
  const formatPhone = (phone: string): string => {
    return formatPhoneForDisplay(phone);
  };

  /** Guarda o telefone digitado na linha de um produto. */
  const handlePhoneChange = (productId: number, value: string) => {
    setPhones(prev => ({ ...prev, [productId]: value }));
  };

  /** Guarda a quantidade digitada na linha de um produto (vazio ou inválido vira 1). */
  const handleQuantityChange = (productId: number, value: string) => {
    const qty = parseInt(value) || 1;
    setQuantities(prev => ({ ...prev, [productId]: qty }));
  };

  // ===== Seção: Lançar venda =====
  /**
   * Lança a venda de um produto para o telefone da linha (ou o telefone padrão).
   * Passos: valida telefone e estoque, barra cliente bloqueada, acha ou cria o pedido do dia, cria o carrinho,
   * grava ou soma o item e baixa o estoque. Em erro, desfaz pedido/carrinho órfãos e trata o limite por cliente.
   */
  const handleLancarVenda = async (product: Product) => {
    const phone = phones[product.id] || defaultPhone;
    const qty = quantities[product.id] || 1;

    // Validações antes de gravar: telefone preenchido e estoque suficiente.
    if (!phone) {
      toast({
        title: 'Erro',
        description: 'Informe o telefone do cliente',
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

    const normalizedPhone = normalizePhone(phone);
    // Validar telefone brasileiro (9 a 13 dígitos para permitir DDI 55 e números com ou sem o nono dígito)
    const phoneLength = normalizedPhone.length;
    if (phoneLength < 9 || phoneLength > 13) {
      toast({
        title: 'Erro',
        description: 'Telefone inválido. Use formato com DDD (ex: 31999999999)',
        variant: 'destructive'
      });
      return;
    }

    // Marca o produto como "lançando" (desabilita o botão da linha).
    setProcessingIds(prev => new Set(prev).add(product.id));

    // Rollback tracking — limpar pedido/carrinho órfãos se o cart_items falhar
    let createdOrderId: number | null = null;
    let createdCartId: number | null = null;
    let cartItemInserted = false;

    try {
      // Cliente bloqueada: avisa na tela, manda a mensagem de restrição pelo WhatsApp da loja (se ativo) e para aqui.
      // Check if customer is blocked
      const { data: customerData } = await supabaseTenant
        .from('customers')
        .select('is_blocked')
        .eq('phone', normalizedPhone)
        .maybeSingle();

      if (customerData?.is_blocked) {
        toast({
          title: '⚠️ CLIENTE BLOQUEADA',
          description: 'Este perfil possui restrições e não pode realizar novas compras.',
          variant: 'destructive',
          duration: 8000,
        });

        // Send WhatsApp blocked message
        try {
          const { data: whatsappConfig } = await supabaseTenant
            .from('integration_whatsapp')
            .select('blocked_customer_template, is_active')
            .maybeSingle();

          if (whatsappConfig?.is_active) {
            const blockedMessage = whatsappConfig.blocked_customer_template || 
              'Olá! Identificamos uma restrição em seu cadastro que impede a realização de novos pedidos no momento. ⛔\n\nPara entender melhor o motivo ou solicitar uma reavaliação, por favor, entre em contato diretamente com o suporte da loja.';
            
            await supabase.functions.invoke('zapi-send-message', {
              body: {
                phone: normalizedPhone,
                message: blockedMessage,
                tenant_id: tenant?.id || profile?.tenant_id,
              }
            });
            console.log('[Manual] 📤 Blocked customer WhatsApp message sent to', normalizedPhone);
          }
        } catch (err) {
          console.error('[Manual] Error sending blocked customer WhatsApp message:', err);
        }

        setProcessingIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(product.id);
          return newSet;
        });
        return;
      }

      // Preço que vale: o promocional (se maior que zero) ou o normal; subtotal = preço vezes quantidade. Data de hoje no horário de Brasília.
      const effectivePrice = (product.promotional_price && product.promotional_price > 0)
        ? product.promotional_price
        : product.price;
      const subtotal = effectivePrice * qty;
      const today = getBrasiliaDateISO();
      
      console.log('[Manual] 🛒 Iniciando lançamento:', {
        productId: product.id,
        productCode: product.code,
        phone: normalizedPhone,
        qty,
        subtotal,
        today
      });
      
      /**
       * Acha o pedido em aberto da cliente no dia (BAZAR ou MANUAL, não pago e não cancelado) e soma o subtotal nele;
       * se não houver, cria um pedido BAZAR com origem "manual". Se dois lançamentos tentarem criar ao mesmo tempo
       * (erro 23505 de duplicidade), busca de novo e usa o que já existe. Devolve id do pedido, id do carrinho e se é novo.
       */
      // Function to get or create order with retry logic
      const getOrCreateOrder = async (): Promise<{ orderId: number; cartId: number | null; isNew: boolean }> => {
        console.log('[Manual] 📦 Buscando pedido existente para:', normalizedPhone, today);
        // First attempt: Check for existing unpaid order
        const { data: existingOrders, error: searchError } = await supabaseTenant
          .from('orders')
          .select('*')
          .eq('customer_phone', normalizedPhone)
          .eq('event_date', today)
          .eq('is_paid', false)
          // IMPORTANT: never reuse cancelled orders
          .or('is_cancelled.is.null,is_cancelled.eq.false')
          .in('event_type', ['BAZAR', 'MANUAL'])
          .order('created_at', { ascending: false });

        if (searchError) {
          console.error('[Manual] ❌ Erro ao buscar pedido existente:', searchError);
          throw searchError;
        }
        
        console.log('[Manual] 📋 Pedidos existentes encontrados:', existingOrders?.length || 0, existingOrders);

        if (existingOrders && existingOrders.length > 0) {
          const existingOrder = existingOrders[0];
          
          // ATENÇÃO: o total novo é calculado com o valor lido antes (não é atômico); dois lançamentos simultâneos podem perder um valor.
          // Update existing order total
          const newTotal = existingOrder.total_amount + subtotal;
          
          const updatePayload: any = { total_amount: newTotal };

          const { error: updateError } = await supabaseTenant
            .from('orders')
            .update(updatePayload)
            .eq('id', existingOrder.id);

          if (updateError) throw updateError;
          
          return { 
            orderId: existingOrder.id, 
            cartId: existingOrder.cart_id, 
            isNew: false 
          };
        }

        // Try to create new order - Manual page always creates BAZAR orders
        try {
          const { data: newOrder, error: orderError } = await supabaseTenant
            .from('orders')
            .insert([{
              customer_phone: normalizedPhone,
              event_type: 'BAZAR',
              event_date: today,
              total_amount: subtotal,
              is_paid: false,
              source: 'manual'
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
                // IMPORTANT: never reuse cancelled orders
                .or('is_cancelled.is.null,is_cancelled.eq.false')
                .in('event_type', ['BAZAR', 'MANUAL'])
                .order('created_at', { ascending: false })
                .limit(1);

              if (retryError) throw retryError;
              if (retryOrders && retryOrders.length > 0) {
                const existingOrder = retryOrders[0];
                
                // Update total
                const newTotal = existingOrder.total_amount + subtotal;
                const { error: updateError } = await supabaseTenant
                  .from('orders')
                  .update({ total_amount: newTotal })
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

      // Guarda o id do pedido se ele foi criado agora (para poder apagar no desfazer).
      const { orderId, cartId: initialCartId, isNew } = await getOrCreateOrder();
      let cartId = initialCartId;
      if (isNew) createdOrderId = orderId;

      // Pedido sem carrinho: cria o carrinho (BAZAR se o produto é BAZAR, senão MANUAL) e liga o carrinho ao pedido.
      // Create cart if needed
      if (!cartId) {
        const cartEventType = product.sale_type === 'BAZAR' ? 'BAZAR' : 'MANUAL';
        const { data: newCart, error: cartError } = await supabaseTenant
          .from('carts')
          .insert({
            customer_phone: normalizedPhone,
            event_type: cartEventType,
            event_date: today,
            status: 'OPEN'
          })
          .select()
          .single();

        if (cartError) throw cartError;
        cartId = newCart.id;
        createdCartId = cartId;

        // Update order with cart_id
        await supabaseTenant
          .from('orders')
          .update({ cart_id: cartId })
          .eq('id', orderId);
      }

      // Item no carrinho: se o produto já está lá, soma a quantidade; senão insere uma linha nova.
      // Nos dois casos grava nome, código e foto do produto (cópia para quando o produto for apagado).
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
        console.log('[Manual] 📝 Atualizando item existente no carrinho:', existingCartItem.id);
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
          console.error('[Manual] ❌ Erro ao atualizar item no carrinho:', updateCartError);
          throw updateCartError;
        }
        console.log('[Manual] ✅ Item do carrinho atualizado');
        cartItemInserted = true;
      } else {
        console.log('[Manual] ➕ Inserindo novo item no carrinho:', {
          cart_id: cartId,
          product_id: product.id,
          qty
        });
        // Add new cart item with product snapshot for when product is deleted
        const { data: newCartItem, error: cartItemError } = await supabaseTenant
          .from('cart_items')
          .insert({
            cart_id: cartId,
            product_id: product.id,
            qty: qty,
            unit_price: (product.promotional_price && product.promotional_price > 0) ? product.promotional_price : product.price,
            product_name: product.name,
            product_code: product.code,
            product_image_url: product.image_url
          })
          .select();

        if (cartItemError) {
          console.error('[Manual] ❌ Erro ao inserir item no carrinho:', cartItemError);
          throw cartItemError;
        }
        console.log('[Manual] ✅ Item inserido com sucesso:', newCartItem);
        cartItemInserted = true;
      }

      // Baixa o estoque usando o valor que a tela tinha carregado.
      // ATENÇÃO: não é atômico (lê na tela e grava o resultado); dois lançamentos ao mesmo tempo podem deixar o estoque errado.
      // Update product stock in database
      const { error: stockError } = await supabaseTenant
        .from('products')
        .update({ stock: product.stock - qty })
        .eq('id', product.id);

      if (stockError) throw stockError;
      
      // Atualiza o estoque na tela na hora e mostra o aviso de sucesso.
      // Update stock locally for immediate feedback
      setProducts(prev => prev.map(p => 
        p.id === product.id 
          ? { ...p, stock: p.stock - qty }
          : p
      ));
      
      toast({
        title: 'Sucesso',
        description: !isNew 
          ? `Produto adicionado ao pedido existente: ${product.code} x${qty}` 
          : `Novo pedido criado: ${product.code} x${qty} para ${normalizedPhone}. Subtotal: R$ ${subtotal.toFixed(2)}`,
      });

      // Mensagem WhatsApp é enviada automaticamente pelo trigger do banco (send_whatsapp_on_item_added)

      // Clear inputs for this product
      setPhones(prev => ({ ...prev, [product.id]: '' }));
      setQuantities(prev => ({ ...prev, [product.id]: 1 }));



    // Em erro: apaga pedido/carrinho órfãos criados nesta tentativa; se o erro for de limite por cliente, avisa a cliente e para.
    } catch (error: any) {
      console.error('Error launching sale:', error);

      // ROLLBACK: se o cart_items não foi inserido, limpar pedido/carrinho órfãos criados nesta chamada
      if (!cartItemInserted && (createdOrderId || createdCartId)) {
        try {
          if (createdCartId) {
            await supabaseTenant.from('cart_items').delete().eq('cart_id', createdCartId);
            await supabaseTenant.from('carts').delete().eq('id', createdCartId);
            console.warn('[Manual] 🧹 Rollback: carrinho órfão removido', createdCartId);
          }
          if (createdOrderId) {
            await supabaseTenant.from('orders').delete().eq('id', createdOrderId);
            console.warn('[Manual] 🧹 Rollback: pedido órfão removido', createdOrderId);
          }
        } catch (cleanupErr) {
          console.error('[Manual] ❌ Falha no rollback de pedido órfão:', cleanupErr);
        }
      }

      if (await avisarLimiteCliente(error, normalizedPhone)) return;
      toast({
        title: 'Erro',
        description: error?.message || 'Erro ao lançar venda',
        variant: 'destructive'
      });
    // Sempre libera o botão da linha no fim.
    } finally {
      setProcessingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(product.id);
        return newSet;
      });
    }
  };

  // ===== Seção: Telefone padrão =====
  /** Copia o telefone padrão para o campo de telefone de todos os produtos da lista. */
  const fillDefaultPhone = () => {
    if (!defaultPhone) return;
    const newPhones: {[key: number]: string} = {};
    products.forEach(product => {
      newPhones[product.id] = defaultPhone;
    });
    setPhones(newPhones);
  };

  // ===== Seção: Tela (JSX) =====
  return (
    <div className="min-h-screen bg-background">
      <div className="p-6">
        <div className="container mx-auto space-y-6">
          {/* Título */}
          <div className="flex justify-between items-center">
            <h1 className="text-3xl font-bold">Pedidos Manual</h1>
          </div>

          <div className="space-y-6">
      {/* Toolbar */}
      <Card>
        <CardHeader>
          <CardTitle>Controles</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="flex space-x-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Buscar produto (C151 ou 151)..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>
            
            <div className="flex space-x-2">
              <Input
                placeholder="Telefone padrão"
                value={defaultPhone}
                onChange={(e) => setDefaultPhone(e.target.value)}
              />
              <Button onClick={fillDefaultPhone} variant="outline" size="sm">
                Aplicar
              </Button>
            </div>

            <Select value={itemsPerPage} onValueChange={setItemsPerPage}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="10">10 itens</SelectItem>
                <SelectItem value="15">15 itens</SelectItem>
                <SelectItem value="25">25 itens</SelectItem>
                <SelectItem value="50">50 itens</SelectItem>
              </SelectContent>
            </Select>

            <Button onClick={loadProducts} disabled={loading}>
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : (
                <RefreshCw className="h-4 w-4 mr-2" />
              )}
              Atualizar
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Products Table */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Celular</TableHead>
                  <TableHead>Cód</TableHead>
                  <TableHead>Nome</TableHead>
                  <TableHead>Variação</TableHead>
                  <TableHead>Estoque</TableHead>
                  <TableHead>Valor</TableHead>
                  <TableHead>Foto</TableHead>
                  <TableHead>Ação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {/* Linhas: carregando, lista vazia ou um produto por linha (telefone, código, nome, variação, estoque, preço, foto e Lançar) */}
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-8">
                      <Loader2 className="h-6 w-6 animate-spin mx-auto" />
                    </TableCell>
                  </TableRow>
                ) : products.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                      Nenhum produto encontrado
                    </TableCell>
                  </TableRow>
                ) : (
                  products.map((product) => (
                    <TableRow key={product.id}>
                      <TableCell>
                        <Input
                          placeholder="Telefone"
                          value={phones[product.id] || ''}
                          onChange={(e) => handlePhoneChange(product.id, e.target.value)}
                          className="w-32"
                        />
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">
                          {product.code.replace('C', '')}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-[200px] truncate">
                        {product.name}
                      </TableCell>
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
                      <TableCell>
                        <Badge variant={product.stock > 0 ? 'default' : 'destructive'}>
                          {product.stock}
                        </Badge>
                      </TableCell>
                      {/* ATENÇÃO: a coluna Valor mostra o preço normal, mas o lançamento usa o promocional quando existe */}
                      <TableCell>{formatCurrency(product.price)}</TableCell>
                      <TableCell>
                        {product.image_url ? (
                          <img 
                            src={product.image_url} 
                            alt={product.name}
                            className="w-12 h-12 object-cover rounded"
                          />
                        ) : (
                          <div className="w-12 h-12 bg-muted rounded flex items-center justify-center text-xs text-muted-foreground">
                            Sem foto
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center space-x-2">
                          <Input
                            type="number"
                            min="1"
                            max={product.stock}
                            value={quantities[product.id] || 1}
                            onChange={(e) => handleQuantityChange(product.id, e.target.value)}
                            className="w-16"
                          />
                          <Button
                            onClick={() => handleLancarVenda(product)}
                            disabled={processingIds.has(product.id) || product.stock === 0}
                            size="sm"
                          >
                            {processingIds.has(product.id) ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              'Lançar'
                            )}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
          </div>

        </div>
      </div>
    </div>
  );
};

export default PedidosManual;
