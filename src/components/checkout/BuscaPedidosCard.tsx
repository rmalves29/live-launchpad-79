// Parte da tela do Checkout do sistema (/t/:slug/checkout), separada do PublicCheckout.tsx sem mudar o layout.
// O que a tela mostra é conferido pelo teste visual tests/visual/checkout.mjs.
// Cartão "Buscar Pedidos em Aberto": o cliente escolhe buscar por telefone, @ do Instagram ou @ do TikTok.
// Quem usa: src/pages/pedidos/PublicCheckout.tsx, que faz a busca de verdade (função searchOrders).
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, Search, Phone } from 'lucide-react';
import type { CheckoutLookupType } from '@/lib/social-handle';

/** Props: tipo de busca escolhido, valores digitados e a função de busca que vem da página. */
export interface BuscaPedidosCardProps {
  isAmarTheme: boolean;
  lookupType: CheckoutLookupType;
  setLookupType: (v: CheckoutLookupType) => void;
  phone: string;
  /** recebe o texto digitado; a página aplica a máscara */
  onPhoneChange: (v: string) => void;
  handleInput: string;
  setHandleInput: (v: string) => void;
  searchOrders: () => void;
  loadingOrders: boolean;
  searched: boolean;
}

/** Cartão de busca de pedidos em aberto do checkout público. */
export function BuscaPedidosCard({ isAmarTheme, lookupType, setLookupType, phone, onPhoneChange, handleInput, setHandleInput, searchOrders, loadingOrders, searched }: BuscaPedidosCardProps) {
  return (
    <Card className="overflow-hidden border-0 shadow-xl shadow-slate-200/50 dark:shadow-slate-900/50 bg-white dark:bg-slate-800/50 backdrop-blur-sm">
      <CardHeader className="border-b border-slate-100 dark:border-slate-700/50 pb-5">
        <CardTitle className={`flex items-center gap-3 text-lg ${isAmarTheme ? 'text-pink-500' : ''}`}>
          <Search className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
          Buscar Pedidos em Aberto
        </CardTitle>
      </CardHeader>
      <CardContent className="p-6">
        {/* Botões para escolher buscar por Telefone, @ Instagram ou @ TikTok */}
        <div className="grid grid-cols-3 gap-2 mb-4" role="radiogroup" aria-label="Buscar pedidos por">
          {([
            { value: 'phone', label: 'Telefone' },
            { value: 'instagram', label: '@ Instagram' },
            { value: 'tiktok', label: '@ TikTok' },
          ] as const).map((opt) => (
            <Button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={lookupType === opt.value}
              variant={lookupType === opt.value ? 'default' : 'outline'}
              className="h-10"
              onClick={() => setLookupType(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
        {/* Rótulo do campo muda conforme o tipo de busca */}
        <label className="text-sm font-medium mb-2 block">
          {lookupType === 'phone' ? 'Telefone do cliente' : lookupType === 'tiktok' ? 'Seu @ do TikTok' : 'Seu @ do Instagram'}
        </label>
        {/* Campo de busca (telefone com máscara ou @ sem o símbolo "@") e botão Buscar; Enter também busca */}
        <div className="flex gap-3">
          <div className="relative flex-1">
            {lookupType === 'phone' ? (
              <>
                <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="(11) 98765-4321"
                  value={phone}
                  onChange={(e) => onPhoneChange(e.target.value)}
                  onKeyPress={(e) => e.key === 'Enter' && searchOrders()}
                  className="pl-10 h-12 text-base border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-indigo-500/20"
                />
              </>
            ) : (
              <>
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">@</span>
                <Input
                  placeholder="seuusuario"
                  value={handleInput}
                  autoCapitalize="none"
                  autoCorrect="off"
                  maxLength={61}
                  onChange={(e) => setHandleInput(e.target.value.replace(/^@+/, ''))}
                  onKeyPress={(e) => e.key === 'Enter' && searchOrders()}
                  className="pl-9 h-12 text-base border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-indigo-500/20"
                />
              </>
            )}
          </div>
          <Button 
            onClick={searchOrders} 
            disabled={loadingOrders} 
            className="h-12 px-6 bg-indigo-600 hover:bg-indigo-700 text-white shadow-md transition-all duration-200"
          >
            {loadingOrders ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />}
            <span className="ml-2 font-medium">Buscar Pedidos</span>
          </Button>
        </div>
        {/* Dica que aparece antes da primeira busca */}
        {!searched && (
          <div className="mt-6 text-center py-6 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
            <Search className="h-10 w-10 mx-auto text-slate-300 dark:text-slate-600 mb-3" />
            <p className="text-muted-foreground">
              {lookupType === 'phone' ? 'Digite seu telefone para localizar pedidos pendentes' : 'Digite seu @ para localizar pedidos pendentes'}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
