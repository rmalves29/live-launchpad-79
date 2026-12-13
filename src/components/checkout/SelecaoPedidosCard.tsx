// Parte da tela do Checkout do sistema (/t/:slug/checkout), separada do PublicCheckout.tsx sem mudar o layout.
// O que a tela mostra é conferido pelo teste visual tests/visual/checkout.mjs.
// Cartão "Selecione os Pedidos": lista os pedidos em aberto do cliente para ele escolher quais pagar juntos.
// Quem usa: src/pages/pedidos/PublicCheckout.tsx (que guarda a seleção e calcula o subtotal).
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { CreditCard, CheckCircle2, Ban } from 'lucide-react';
import { formatBrasiliaDate } from '@/lib/date-utils';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import { formatCurrency, type Order } from './tipos';

/** Props: pedidos encontrados, ids selecionados/expandidos e as funções de seleção vindas da página. */
export interface SelecaoPedidosCardProps {
  orders: Order[];
  selectedOrderIds: number[];
  expandedOrders: number[];
  setExpandedOrders: (fn: (prev: number[]) => number[]) => void;
  toggleOrderSelection: (orderId: number) => void;
  selectAllOrders: () => void;
  combinedSubtotal: number;
  proceedToCheckout: () => void;
}

/** Cartão de seleção de pedidos do checkout público. */
export function SelecaoPedidosCard({ orders, selectedOrderIds, expandedOrders, setExpandedOrders, toggleOrderSelection, selectAllOrders, combinedSubtotal, proceedToCheckout }: SelecaoPedidosCardProps) {
  return (
    <Card className="overflow-hidden border-0 shadow-xl shadow-slate-200/50 dark:shadow-slate-900/50 bg-white dark:bg-slate-800/50 backdrop-blur-sm">
      <CardHeader className="bg-gradient-to-r from-violet-500/10 to-purple-500/10 border-b border-slate-100 dark:border-slate-700/50">
        {/* Título e botão Selecionar/Desmarcar Todos */}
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
        {/* Um cartão por pedido; pedido cancelado fica apagado e não pode ser selecionado */}
        <div className="space-y-3">
          {orders.map((order) => {
            // Clicar em qualquer lugar do cartão marca/desmarca o pedido (menos se estiver cancelado).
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
                  {/* Valor do pedido (cancelado mostra R$ 0,00 riscado) */}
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
  );
}
