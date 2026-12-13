/**
 * CarouselCardsEditor — editor dos cartões de uma mensagem "Carrossel" do Fluxo de Envio.
 *
 * O que faz: lista/edita os cartões (foto, título, descrição, texto do botão, link do produto), permite
 * reordenar, remover, criar cartão manual ou puxar produto ativo do catálogo (janela de busca).
 * Limites de quantidade/tamanho e validação de link vêm de src/lib/fe-carousel.
 *
 * Quem usa: MessageComposer e SequenceSteps (quando o tipo de mensagem é carrossel).
 * Banco: lê a tabela products (só ativos da loja, até 40, busca por nome ou código).
 * Não grava nada: devolve a lista nova de cartões pelo onChange.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ArrowDown, ArrowUp, ImageOff, Loader2, Package, Plus, Trash2 } from 'lucide-react';
import {
  CAROUSEL_LIMITS, CAROUSEL_MAX_CARDS, CAROUSEL_MIN_CARDS,
  cardFromProduct, carouselProductPrice, emptyCarouselCard, isHttpsUrl,
  type CarouselCard, type CarouselProduct,
} from '@/lib/fe-carousel';
import { formatCurrency } from '@/lib/utils';

/** Props: cartões atuais, função que recebe a lista nova e id da loja (para buscar o catálogo). */
interface Props {
  cards: CarouselCard[];
  onChange: (cards: CarouselCard[]) => void;
  tenantId: string;
}

/** Produto do catálogo como vem da busca (com código, cor e tamanho para mostrar na lista). */
type CatalogProduct = CarouselProduct & { code: string; color?: string | null; size?: string | null };

/** Editor dos cartões do carrossel: escolhe produtos ativos do catálogo ou cria cartões na mão. */
export default function CarouselCardsEditor({ cards, onChange, tenantId }: Props) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const full = cards.length >= CAROUSEL_MAX_CARDS;

    // Busca no catálogo (só roda com a janela aberta); limpa caracteres que quebram o filtro .or() do Supabase
  const term = search.trim();
  const { data: products = [], isFetching } = useQuery({
    queryKey: ['fe-carousel-products', tenantId, term],
    enabled: pickerOpen && !!tenantId,
    queryFn: async () => {
      let q = supabase
        .from('products')
        .select('id, code, name, price, promotional_price, image_url, color, size')
        .eq('tenant_id', tenantId)
        .eq('is_active', true)
        .order('name')
        .limit(40);
      if (term) {
        const safe = term.replace(/[%_,()\\]/g, ' ').trim();
        if (safe) q = q.or(`name.ilike.%${safe}%,code.ilike.%${safe}%`);
      }
      const { data, error } = await q;
      if (error) throw error;
      return (data || []) as CatalogProduct[];
    },
  });

    // ===== Seção: Ações nos cartões (editar, remover, mover, adicionar do catálogo) =====
    /** Altera campos de um cartão. */
  const update = (idx: number, patch: Partial<CarouselCard>) =>
    onChange(cards.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
    /** Remove um cartão. */
  const remove = (idx: number) => onChange(cards.filter((_, i) => i !== idx));
    /** Move um cartão uma posição para cima (-1) ou para baixo (+1). */
  const move = (idx: number, dir: -1 | 1) => {
    const to = idx + dir;
    if (to < 0 || to >= cards.length) return;
    const next = [...cards];
    [next[idx], next[to]] = [next[to], next[idx]];
    onChange(next);
  };
    /** Adiciona um cartão a partir de um produto do catálogo (se ainda há vaga). */
  const addProduct = (p: CatalogProduct) => {
    if (full) return;
    onChange([...cards, cardFromProduct(p)]);
  };

    /** Contador "usados/máximo" de caracteres de um campo (vermelho se passar). */
  const counter = (value: string, max: number) => (
    <span className={`text-[10px] ml-auto ${value.length > max ? 'text-destructive' : 'text-muted-foreground'}`}>{value.length}/{max}</span>
  );
    /** Aviso em vermelho quando o link não começa com https://. */
  const urlHint = (value: string) =>
    value.trim() && !isHttpsUrl(value) ? <p className="text-[11px] text-destructive mt-0.5">O link precisa começar com https://</p> : null;

    // ===== Seção: Tela =====
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Label>Cartões do carrossel (de {CAROUSEL_MIN_CARDS} a {CAROUSEL_MAX_CARDS})</Label>
        <Badge variant={cards.length < CAROUSEL_MIN_CARDS ? 'outline' : 'secondary'}>{cards.length} de {CAROUSEL_MAX_CARDS}</Badge>
      </div>

      {cards.length === 0 && (
        <p className="text-sm text-muted-foreground p-3 rounded-lg border border-dashed border-border">
          Nenhum cartão ainda. Escolha produtos do catálogo ou crie um cartão manual.
        </p>
      )}

            {/* Um bloco de edição por cartão */}
      {cards.map((c, idx) => (
        <div key={idx} className="p-3 rounded-lg border border-border bg-muted/30 space-y-2" data-testid={`carousel-card-${idx + 1}`}>
          <div className="flex items-center gap-2">
            {isHttpsUrl(c.image_url) ? (
              <img src={c.image_url.trim()} alt="" className="h-10 w-10 rounded object-cover border border-border" />
            ) : (
              <div className="h-10 w-10 rounded border border-border flex items-center justify-center text-muted-foreground"><ImageOff className="h-4 w-4" /></div>
            )}
            <span className="text-sm font-medium text-foreground">Cartão {idx + 1}</span>
            <Badge variant="outline" className="text-[10px]">{c.product_id ? 'Do catálogo' : 'Manual'}</Badge>
            <div className="ml-auto flex">
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" disabled={idx === 0} onClick={() => move(idx, -1)} aria-label={`Mover cartão ${idx + 1} para cima`}>
                <ArrowUp className="h-4 w-4" />
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" disabled={idx === cards.length - 1} onClick={() => move(idx, 1)} aria-label={`Mover cartão ${idx + 1} para baixo`}>
                <ArrowDown className="h-4 w-4" />
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => remove(idx)} aria-label={`Remover cartão ${idx + 1}`}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div>
            <div className="flex items-center"><Label htmlFor={`cc-title-${idx}`} className="text-xs">Título</Label>{counter(c.title, CAROUSEL_LIMITS.title)}</div>
            <Input id={`cc-title-${idx}`} value={c.title} maxLength={CAROUSEL_LIMITS.title} placeholder="Nome do produto"
              onChange={(e) => update(idx, { title: e.target.value })} />
          </div>
          <div>
            <div className="flex items-center"><Label htmlFor={`cc-desc-${idx}`} className="text-xs">Descrição</Label>{counter(c.description, CAROUSEL_LIMITS.description)}</div>
            <Input id={`cc-desc-${idx}`} value={c.description} maxLength={CAROUSEL_LIMITS.description} placeholder="Ex: R$ 49,90"
              onChange={(e) => update(idx, { description: e.target.value })} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-end">
            <div>
              <div className="flex items-center"><Label htmlFor={`cc-btn-${idx}`} className="text-xs">Texto do botão</Label>{counter(c.button_text, CAROUSEL_LIMITS.button_text)}</div>
              <Input id={`cc-btn-${idx}`} value={c.button_text} maxLength={CAROUSEL_LIMITS.button_text} placeholder="Comprar"
                onChange={(e) => update(idx, { button_text: e.target.value })} />
            </div>
            <div>
              <Label htmlFor={`cc-url-${idx}`} className="text-xs">Link do produto (https)</Label>
              <Input id={`cc-url-${idx}`} value={c.product_url} inputMode="url" placeholder="https://sualoja.com.br/produto"
                onChange={(e) => update(idx, { product_url: e.target.value })} />
              {urlHint(c.product_url)}
            </div>
          </div>
          <div>
            <Label htmlFor={`cc-img-${idx}`} className="text-xs">Link da imagem (https)</Label>
            <Input id={`cc-img-${idx}`} value={c.image_url} inputMode="url" placeholder="https://.../foto.jpg"
              onChange={(e) => update(idx, { image_url: e.target.value })} />
            {urlHint(c.image_url)}
          </div>
          {c.product_id && !c.product_url.trim() && (
            <p className="text-[11px] text-muted-foreground">O catálogo não guarda o link do produto. Cole aqui o endereço da página dele.</p>
          )}
        </div>
      ))}

            {/* Botões para adicionar cartão (do catálogo ou manual) */}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={full} onClick={() => setPickerOpen(true)}>
          <Package className="h-4 w-4 mr-1" />Escolher produto do catálogo
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={full} onClick={() => onChange([...cards, emptyCarouselCard()])}>
          <Plus className="h-4 w-4 mr-1" />Cartão manual
        </Button>
      </div>
      {full && <p className="text-xs text-muted-foreground">Limite de {CAROUSEL_MAX_CARDS} cartões por mensagem atingido.</p>}

            {/* Janela de escolha de produto do catálogo */}
      <Dialog open={pickerOpen} onOpenChange={(o) => { setPickerOpen(o); if (!o) setSearch(''); }}>
        <DialogContent className="max-h-[90vh] flex flex-col">
          <DialogHeader><DialogTitle>Escolher produto do catálogo</DialogTitle></DialogHeader>
          <Input placeholder="Buscar por nome ou código..." value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
          <p className="text-xs text-muted-foreground">
            Só produtos ativos. {cards.length} de {CAROUSEL_MAX_CARDS} cartões usados.
          </p>
          <div className="flex-1 overflow-y-auto space-y-1 min-h-[120px]">
            {isFetching && products.length === 0 ? (
              <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : products.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">Nenhum produto ativo encontrado</p>
            ) : products.map((p) => {
              const used = cards.filter((c) => c.product_id === p.id).length;
              const hasPromo = carouselProductPrice(p) !== Number(p.price);
              return (
                <div key={p.id} className="flex items-center gap-2 p-2 rounded-lg border border-border">
                  {p.image_url ? (
                    <img src={p.image_url} alt="" className="h-10 w-10 rounded object-cover border border-border" />
                  ) : (
                    <div className="h-10 w-10 rounded border border-border flex items-center justify-center text-muted-foreground"><ImageOff className="h-4 w-4" /></div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-foreground truncate">{p.name}</p>
                    <p className="text-xs text-muted-foreground truncate">
                      {p.code}{[p.color, p.size].filter(Boolean).length ? ` · ${[p.color, p.size].filter(Boolean).join(' / ')}` : ''} ·{' '}
                      {hasPromo && <span className="line-through mr-1">{formatCurrency(Number(p.price))}</span>}
                      <span className="text-foreground">{formatCurrency(carouselProductPrice(p))}</span>
                    </p>
                  </div>
                  {used > 0 && <Badge variant="secondary" className="text-[10px]">Adicionado</Badge>}
                  <Button type="button" size="sm" variant="outline" disabled={full} onClick={() => addProduct(p)} aria-label={`Adicionar ${p.name}`}>
                    <Plus className="h-4 w-4 mr-1" />Adicionar
                  </Button>
                </div>
              );
            })}
          </div>
          <Button type="button" onClick={() => setPickerOpen(false)}>Concluir</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
