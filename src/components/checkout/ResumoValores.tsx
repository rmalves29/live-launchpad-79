// Parte da tela do Checkout do sistema (/t/:slug/checkout), separada do PublicCheckout.tsx sem mudar o layout.
// O que a tela mostra é conferido pelo teste visual tests/visual/checkout.mjs.
// Bloco de valores do checkout: subtotal, desconto Pix, frete, cupom, "leve X pague Y" e total.
// Quem usa: src/pages/pedidos/PublicCheckout.tsx. Só MOSTRA valores: o total vem do servidor (checkout-resumo).
import { Separator } from '@/components/ui/separator';
import { Loader2, Gift } from 'lucide-react';
import { formatCurrency } from './tipos';

/** Props: valores já calculados pela página (nada é calculado aqui, exceto ler o frete da opção escolhida). */
export interface ResumoValoresProps {
  quantidadeItens: number;
  combinedSubtotal: number;
  pixDiscountLoading: boolean;
  paymentMethod: string;
  currentPixDiscount: number;
  effectivePixPercent: number;
  selectedShipping: string;
  shippingOptions: any[];
  couponDiscount: number;
  bogoDiscount: number;
  bogo: { lines: { name: string; discount: number }[] };
  /** total ainda sendo confirmado pelo servidor (checkout-resumo) */
  carregandoTotal: boolean;
  totalNaTela: number;
}

/** Resumo de valores do checkout público. */
export function ResumoValores({ quantidadeItens, combinedSubtotal, pixDiscountLoading, paymentMethod, currentPixDiscount, effectivePixPercent, selectedShipping, shippingOptions, couponDiscount, bogoDiscount, bogo, carregandoTotal, totalNaTela }: ResumoValoresProps) {
  return (
    <div className="space-y-3">
      <div className="flex justify-between items-center">
        <span className="text-muted-foreground">Subtotal ({quantidadeItens} itens):</span>
        <span>{formatCurrency(combinedSubtotal)}</span>
      </div>

      {/* Desconto Pix (só aparece "calculando…" enquanto o servidor confirma) */}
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

      {/* Frete (não aparece em retirada na loja); lê o custom_price da opção escolhida */}
      {selectedShipping !== 'retirada' && (
        <div className="flex justify-between items-center">
          <span className="text-muted-foreground">Frete:</span>
          <span>{formatCurrency(parseFloat(shippingOptions.find(opt => opt.id === selectedShipping)?.custom_price || '0'))}</span>
        </div>
      )}

      {/* Desconto do cupom */}
      {couponDiscount > 0 && (
        <div className="flex justify-between items-center text-green-600">
          <span>Desconto Cupom:</span>
          <span>- {formatCurrency(couponDiscount)}</span>
        </div>
      )}

      {/* Descontos de promoções "leve X pague Y", uma linha por promoção */}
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

      {/* Total final (com ícone de carregando enquanto o servidor confirma) */}
      <div className="flex justify-between items-center text-xl font-bold">
        <span>Total:</span>
        <span className="text-green-600 inline-flex items-center gap-2">
          {carregandoTotal && <Loader2 className="h-4 w-4 animate-spin" />}
          {formatCurrency(totalNaTela)}
        </span>
      </div>
    </div>
  );
}
