// Parte da tela do Checkout do sistema (/t/:slug/checkout), separada do PublicCheckout.tsx sem mudar o layout.
// O que a tela mostra é conferido pelo teste visual tests/visual/checkout.mjs.
// Escolha da forma de pagamento no checkout: Pix, Cartão e "Pagar na Retirada".
// Quem usa: src/pages/pedidos/PublicCheckout.tsx (que decide quais opções a loja aceita).
// Com InfinitePay a escolha Pix/Cartão não aparece (o próprio InfinitePay pergunta na página de pagamento).
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { CreditCard, Store } from 'lucide-react';
import { formatCurrency } from './tipos';

/** Formas de pagamento possíveis no checkout. */
export type MetodoPagamento = 'pix' | 'card' | 'pay_on_pickup';

/** Props: gateway ativo da loja, quais formas ela aceita, forma escolhida e dados do desconto Pix. */
export interface FormaPagamentoProps {
  activePaymentProvider: 'infinitepay' | 'mp' | 'pagarme' | null;
  acceptPix: boolean;
  acceptCard: boolean;
  paymentMethod: MetodoPagamento;
  setPaymentMethod: (v: MetodoPagamento | ((m: MetodoPagamento) => MetodoPagamento)) => void;
  pixDiscountLoading: boolean;
  effectivePixPercent: number;
  currentPixDiscount: number;
  showPayOnPickup: boolean;
}

/** Bloco de forma de pagamento do checkout público. */
export function FormaPagamento({ activePaymentProvider, acceptPix, acceptCard, paymentMethod, setPaymentMethod, pixDiscountLoading, effectivePixPercent, currentPixDiscount, showPayOnPickup }: FormaPagamentoProps) {
  return (
    <>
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
              {/* Opção PIX (com selo do % de desconto quando houver) */}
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
              {/* Opção Cartão de Crédito */}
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
      {/* "Pagar na Retirada": marcar escolhe pay_on_pickup; desmarcar volta para Pix (ou Cartão, se a loja não aceita Pix) */}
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
    </>
  );
}
