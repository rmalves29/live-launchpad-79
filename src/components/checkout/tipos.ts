// Tipos do Checkout do sistema (/t/:slug/checkout), usados pela página e pelas partes da tela.
/** Item (produto) de um pedido, como chega ao checkout público. */
export interface OrderItem {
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

/** Pedido mostrado no checkout público, com seus itens, cupom, presente e situação de envio. */
export interface Order {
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
export const isPickupAwaitingPayment = (o: { is_paid?: boolean; is_cancelled?: boolean; payment_method?: string | null }) =>
  !o.is_paid && !o.is_cancelled && o.payment_method === 'pay_on_pickup';

// Mesmo formato de valor da página (R$ 1.234,56)
export const formatCurrency = (value: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
