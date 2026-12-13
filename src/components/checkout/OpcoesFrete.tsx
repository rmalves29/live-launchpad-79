// Parte da tela do Checkout do sistema (/t/:slug/checkout), separada do PublicCheckout.tsx sem mudar o layout.
// O que a tela mostra é conferido pelo teste visual tests/visual/checkout.mjs.
// Mostra as opções de frete como cartões clicáveis (rádio); a escolhida fica destacada.
// Quem usa: src/pages/pedidos/PublicCheckout.tsx, que calcula as opções e trata a troca.
import { Truck } from 'lucide-react';
import { formatCurrency } from './tipos';

/** Props: lista de opções de frete, id da escolhida, função de troca e função que formata o prazo. */
export interface OpcoesFreteProps {
  shippingOptions: any[];
  selectedShipping: string;
  handleShippingChange: (id: string) => void;
  formatDeliveryTime: (originalTime: string, companyName: string, optionId?: string) => string;
}

/** Lista de opções de frete do checkout público. */
export function OpcoesFrete({ shippingOptions, selectedShipping, handleShippingChange, formatDeliveryTime }: OpcoesFreteProps) {
  return (
    <div>
      <h4 className="font-medium mb-4 flex items-center gap-2">
        <Truck className="h-4 w-4 text-indigo-600" />
        Opções de Frete *
      </h4>
      {!selectedShipping && (
        <p className="text-xs text-red-500 mb-2">Selecione uma opção de frete para continuar</p>
      )}
      <div className="space-y-2">
        {shippingOptions.map((option) => {
          // Para cada opção: preço = custom_price (preço ajustado pela loja) ou price; preço zero = "Grátis".
          const isSelected = selectedShipping === option.id;
          const price = parseFloat(option.custom_price || option.price);
          const isFree = !price;
          return (
            <div
              key={option.id}
              onClick={() => handleShippingChange(option.id)}
              className={`flex items-start gap-3 p-3 sm:p-4 border-2 rounded-lg cursor-pointer transition-all ${
                isSelected
                  ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/20'
                  : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
              }`}
            >
              <input
                type="radio"
                id={option.id}
                name="frete"
                value={option.id}
                checked={isSelected}
                onChange={(e) => handleShippingChange(e.target.value)}
                className="w-4 h-4 mt-1 shrink-0 accent-indigo-600"
              />
              {/* Nome da opção, transportadora (quando faz sentido) e prazo */}
              <label htmlFor={option.id} className="flex-1 min-w-0 cursor-pointer">
                <span className="block font-medium leading-snug break-words">{option.name}</span>
                <p className="mt-1 text-sm text-muted-foreground leading-relaxed break-words">
                  {option.id !== 'retirada' && !String(option.id).startsWith('custom_') && option.company && option.company !== 'Envio'
                    ? `${option.company} · `
                    : ''}
                  {formatDeliveryTime(option.delivery_time, option.company, option.id)}
                </p>
              </label>
              {/* Preço ou "Grátis" */}
              <span className={`shrink-0 self-start font-bold whitespace-nowrap ${isFree ? 'text-emerald-600' : ''}`}>
                {isFree ? 'Grátis' : formatCurrency(price)}
              </span>
            </div>

          );
        })}
      </div>
    </div>
  );
}
