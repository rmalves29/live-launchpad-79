/**
 * Diálogo "Oferta relâmpago" da Loja da Live: a loja escolhe um preço menor e a duração, e a oferta
 * entra no ar na vitrine na hora (máximo de 2 ofertas ao mesmo tempo; vale para o produto e as variações).
 * Usado pela lista de produtos da live (./LiveProductsManager.tsx).
 * Banco: grava na tabela `live_flash_offers` (status 'active' com starts_at/ends_at). O limite de 2 ofertas
 * e o "um produto por vez" são garantidos pelo banco (erros max_flash_offers e 23505).
 */
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from '@/hooks/use-toast';
import { Loader2, Zap } from 'lucide-react';

/** Produto que vai receber a oferta (dados vindos da lista de produtos). */
export type FlashTarget = { id: number; name: string; code: string | null; price: number | null; stock: number | null; inLive: boolean };

/** Durações prontas (minutos) mostradas como botões; "Outro" permite digitar. */
const DURATIONS = [5, 10, 15, 30];
/** Formata número como moeda brasileira (R$). */
const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// "39,90" ou "39.90" -> 39.9 ; inválido -> NaN
function parsePrice(v: string): number {
  const s = v.trim();
  if (!s) return NaN;
  return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
}

/** Diálogo da oferta relâmpago. Recebe o produto alvo, controle de abrir/fechar e `onStarted` (chamado após disparar para recarregar a lista). */
export function LiveFlashOfferDialog({ target, open, onOpenChange, onStarted }: {
  target: FlashTarget | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onStarted: () => void;
}) {
  const { tenant } = useTenant();
  const [price, setPrice] = useState('');
  const [minutes, setMinutes] = useState<number | 'other'>(15);
  const [other, setOther] = useState('');
  const [saving, setSaving] = useState(false);

  // Ao abrir (ou trocar de produto), limpa o formulário
  useEffect(() => {
    if (open) { setPrice(''); setMinutes(15); setOther(''); }
  }, [open, target?.id]);

  // Preço normal, preço digitado e % de desconto para mostrar ao lado do campo
  const normal = target?.price ?? null;
  const p = parsePrice(price);
  const off = normal && Number.isFinite(p) && p > 0 && p < normal ? Math.round((1 - p / normal) * 100) : 0;

  /** Valida preço/duração e grava a oferta em `live_flash_offers`. */
  async function start() {
    if (!tenant?.id || !target) return;
    const mins = minutes === 'other' ? Math.floor(Number(other)) : minutes;
    if (!Number.isFinite(p) || p <= 0) return toast({ title: 'Informe o preço da oferta', description: 'Use números, por exemplo 39,90.', variant: 'destructive' });
    if (normal != null && p >= normal) return toast({ title: 'O preço da oferta precisa ser menor que o normal', description: `Preço normal: ${money(normal)}.`, variant: 'destructive' });
    if (!Number.isFinite(mins) || mins < 1 || mins > 1440) return toast({ title: 'Duração inválida', description: 'Informe de 1 a 1440 minutos.', variant: 'destructive' });

    setSaving(true);
    const nowIso = new Date().toISOString();
    // oferta que já passou do prazo deixa de ocupar a vaga (no máximo 2 ofertas no ar ao mesmo tempo)
    await supabase.from('live_flash_offers' as any).update({ status: 'ended' } as any).eq('tenant_id', tenant.id).eq('status', 'active').lte('ends_at', nowIso);
    const { error } = await supabase.from('live_flash_offers' as any).insert({
      tenant_id: tenant.id,
      product_id: target.id,
      flash_price: Math.round(p * 100) / 100,
      starts_at: nowIso,
      ends_at: new Date(Date.now() + mins * 60_000).toISOString(),
      status: 'active',
    } as any);
    setSaving(false);
    // Traduz os erros do banco: limite de 2 ofertas (max_flash_offers) ou produto já em oferta (23505)
    if (error) {
      const full = String(error.message || '').includes('max_flash_offers');
      const dup = (error as any).code === '23505';
      toast({
        title: full ? 'Já existem 2 ofertas no ar' : dup ? 'Este produto já está em oferta' : 'Erro ao disparar a oferta',
        description: full ? 'Encerre uma delas antes de disparar outra.' : dup ? 'Encerre a oferta dele antes de disparar outra.' : error.message,
        variant: 'destructive',
      });
      return;
    }
    toast({ title: 'Oferta relâmpago no ar', description: `${target.name} por ${money(Math.round(p * 100) / 100)} durante ${mins} min. A vitrine atualiza sozinha.` });
    onOpenChange(false);
    onStarted();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Zap className="h-4 w-4 text-red-600" />Oferta relâmpago</DialogTitle>
          <DialogDescription>
            {target?.name}{target?.code ? ` (${target.code})` : ''}{normal != null ? ` · preço normal ${money(normal)}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* Campo: preço da oferta + % de desconto */}
          <div className="space-y-1">
            <Label htmlFor="fo-price">Preço da oferta (R$)</Label>
            <div className="flex items-center gap-2">
              <Input id="fo-price" inputMode="decimal" className="w-40" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="39,90" />
              {off > 0 && <span className="text-sm font-medium text-red-600">-{off}%</span>}
            </div>
          </div>

          {/* Botões de duração (5/10/15/30 min ou "Outro") */}
          <div className="space-y-1">
            <Label>Duração</Label>
            <div className="flex flex-wrap items-center gap-2">
              {DURATIONS.map((d) => (
                <button key={d} type="button" onClick={() => setMinutes(d)} aria-pressed={minutes === d}
                  className={`rounded-md border px-3 py-1 text-sm ${minutes === d ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'}`}>
                  {d} min
                </button>
              ))}
              <button type="button" onClick={() => setMinutes('other')} aria-pressed={minutes === 'other'}
                className={`rounded-md border px-3 py-1 text-sm ${minutes === 'other' ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'}`}>
                Outro
              </button>
              {minutes === 'other' && <Input className="w-24" inputMode="numeric" value={other} onChange={(e) => setOther(e.target.value)} placeholder="minutos" aria-label="Duração em minutos" />}
            </div>
          </div>

          <p className="text-xs text-muted-foreground">A oferta aparece na vitrine, logo abaixo da busca, na hora. Até 2 ao mesmo tempo. Vale para o produto e todas as suas variações; ao acabar o tempo o preço volta ao normal, inclusive no carrinho.</p>
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button disabled={saving} onClick={start}>{saving ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Disparando…</> : 'Disparar agora'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
