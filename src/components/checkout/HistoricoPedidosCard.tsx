// Parte da tela do Checkout do sistema (/t/:slug/checkout), separada do PublicCheckout.tsx sem mudar o layout.
// O que a tela mostra é conferido pelo teste visual tests/visual/checkout.mjs.
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Loader2, Search, Phone, Eye, History } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { formatBrasiliaDateLong } from '@/lib/date-utils';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import type { CheckoutLookupType } from '@/lib/social-handle';
import { formatCurrency, isPickupAwaitingPayment, type Order } from './tipos';

export interface HistoricoPedidosCardProps {
  isAmarTheme: boolean;
  historyType: CheckoutLookupType;
  setHistoryType: (v: CheckoutLookupType) => void;
  historyHandle: string;
  setHistoryHandle: (v: string) => void;
  historyPhone: string;
  /** recebe o texto digitado; a página aplica a máscara */
  onHistoryPhoneChange: (v: string) => void;
  searchPaidOrdersHistory: () => void;
  loadingHistory: boolean;
  historySearched: boolean;
  paidOrders: Order[];
  selectedHistoryOrder: Order | null;
  setSelectedHistoryOrder: (o: Order | null) => void;
}

export function HistoricoPedidosCard({ isAmarTheme, historyType, setHistoryType, historyHandle, setHistoryHandle, historyPhone, onHistoryPhoneChange, searchPaidOrdersHistory, loadingHistory, historySearched, paidOrders, selectedHistoryOrder, setSelectedHistoryOrder }: HistoricoPedidosCardProps) {
  const { toast } = useToast();
  return (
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
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Buscar histórico por">
          {([
            { value: 'phone', label: 'Telefone' },
            { value: 'instagram', label: '@ Instagram' },
            { value: 'tiktok', label: '@ TikTok' },
          ] as const).map((opt) => (
            <Button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={historyType === opt.value}
              variant={historyType === opt.value ? 'default' : 'outline'}
              className="h-10"
              onClick={() => setHistoryType(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
        <div className="flex gap-3">
          <div className="relative flex-1">
            {historyType === 'phone' ? (
              <>
                <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  aria-label="Telefone"
                  placeholder="(31) 99999-9999"
                  value={historyPhone}
                  onChange={(e) => onHistoryPhoneChange(e.target.value)}
                  onKeyPress={(e) => e.key === 'Enter' && searchPaidOrdersHistory()}
                  className="pl-10 h-12 text-base border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-blue-500/20"
                />
              </>
            ) : (
              <>
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">@</span>
                <Input
                  aria-label={historyType === 'tiktok' ? 'Seu @ do TikTok' : 'Seu @ do Instagram'}
                  placeholder="seuusuario"
                  value={historyHandle}
                  autoCapitalize="none"
                  autoCorrect="off"
                  maxLength={61}
                  onChange={(e) => setHistoryHandle(e.target.value.replace(/^@+/, ''))}
                  onKeyPress={(e) => e.key === 'Enter' && searchPaidOrdersHistory()}
                  className="pl-9 h-12 text-base border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-blue-500/20"
                />
              </>
            )}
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
              <p className="text-sm text-muted-foreground/70 mt-1">{historyType === 'phone' ? 'Não há pedidos pagos para este telefone' : 'Não há pedidos pagos para este @. Tente pelo telefone.'}</p>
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
  );
}
