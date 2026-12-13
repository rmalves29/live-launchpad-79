/**
 * Olist ERP: ligação dos fretes do Cartzy com as formas de envio do Tiny e dos meios de pagamento com as formas de recebimento.
 * Sem ligação, o envio tenta achar a forma de frete pelo nome do serviço (PAC, SEDEX...) e, se não achar, usa a padrão.
 */
/*
 * Quem usa: OlistOrdersPanel (recebe "call", que chama a Edge Function da Olist). Actions usadas: shipping_options,
 * payment_options e save_settings. As ligações ficam nas configurações da integração (shipping_map, shipping_default, payment_map).
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Loader2, Truck, CreditCard } from 'lucide-react';

// ===== Seção: Tipos e constantes =====
/** Forma de envio do Olist com suas formas de frete. */
type Forma = { id: number; nome: string; formasFrete: Array<{ id: number; nome: string }> };
/** Frete usado nos pedidos do Cartzy (com quantos pedidos usaram). */
type CartzyFrete = { key: string; label: string; count: number };
/** Ligação de um frete do Cartzy a uma forma de envio/frete do Olist. */
type Link = { key: string; forma_envio_id: number; forma_frete_id?: number | null; label?: string };
/** Configuração salva: ligações de frete, frete padrão e ligação dos meios de pagamento. */
type Cfg = { shipping_map?: Link[]; shipping_default?: { forma_envio_id: number; forma_frete_id?: number } | null; payment_map?: Record<string, number> };

const selectCls = 'h-9 rounded-md border bg-background px-2 text-sm max-w-full';
/** Meios de pagamento do Cartzy que podem ser ligados a uma forma de recebimento do Olist. */
const PAY: Array<[string, string]> = [['pix', 'Pix'], ['credit_card', 'Cartão de crédito'], ['debit_card', 'Cartão de débito'], ['boleto', 'Boleto'], ['other', 'Outros']];

// valor do select = "envio:frete" (frete vazio = só a forma de envio)
const enc = (e?: number | null, f?: number | null) => (e ? `${e}:${f || ''}` : '');
const dec = (v: string) => { const [e, f] = v.split(':').map(Number); return e ? { forma_envio_id: e, forma_frete_id: f || null } : null; };

// ===== Seção: Componente =====
/** Painel de ligações de frete e pagamento. Recebe a configuração atual, a função de chamada e o aviso de "salvo". */
export default function OlistMappingPanel({ cfg, call, onSaved }: { cfg: Cfg; call: (b: Record<string, unknown>) => Promise<any>; onSaved: (next: any) => void }) {
  const [formas, setFormas] = useState<Forma[] | null>(null);
  const [fretes, setFretes] = useState<CartzyFrete[]>([]);
  const [receb, setReceb] = useState<Array<{ id: number; nome: string }> | null>(null);
  const [busy, setBusy] = useState('');
  const map = cfg.shipping_map || [];
  const pay = cfg.payment_map || {};

  /** Roda uma ação marcando o botão como ocupado e mostrando o erro em aviso. */
  async function run(k: string, fn: () => Promise<void>) {
    setBusy(k);
    try { await fn(); } catch (e: any) { toast.error(e?.message || 'Erro'); } finally { setBusy(''); }
  }
  /** Salva parte das configurações e devolve a configuração nova para o painel pai. */
  const save = (settings: Record<string, unknown>) => run('save', async () => {
    const r = await call({ action: 'save_settings', settings });
    onSaved(r.settings);
    toast.success('Salvo.');
  });

  /** Carrega as formas de envio do Olist e os fretes usados no Cartzy. */
  const loadShipping = () => run('ship', async () => {
    const r = await call({ action: 'shipping_options' });
    setFormas(r.formas || []);
    setFretes(r.cartzy || []);
    if (r.warning) toast.message(r.warning);
    if (!(r.formas || []).length) toast.error('Nenhuma forma de envio habilitada no Olist.');
  });
  /** Carrega as formas de recebimento do Olist. */
  const loadPay = () => run('pay', async () => {
    const r = await call({ action: 'payment_options' });
    setReceb(r.formas || []);
    if (!(r.formas || []).length) toast.error('Nenhuma forma de recebimento habilitada no Olist.');
  });

  // Opções do <select>: cada forma de envio sozinha e combinada com cada forma de frete
  const options = (formas || []).flatMap((f) => [
    <option key={`${f.id}:`} value={enc(f.id, null)}>{f.nome} (sem forma de frete)</option>,
    ...f.formasFrete.map((x) => <option key={`${f.id}:${x.id}`} value={enc(f.id, x.id)}>{f.nome} · {x.nome}</option>),
  ]);

  /** Liga (ou desliga, se vazio) um frete do Cartzy a uma forma do Olist e salva na hora. */
  function setLink(fr: CartzyFrete, v: string) {
    const d = dec(v);
    const next = map.filter((l) => l.key !== fr.key);
    if (d) next.push({ key: fr.key, ...d, label: fr.label });
    save({ shipping_map: next });
  }

  // ===== Seção: Tela =====
  return (
    <div className="space-y-4 border-t pt-3">
      {/* Ligação de fretes: padrão + um seletor por frete usado nos últimos 90 dias */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium text-sm flex items-center gap-2"><Truck className="h-4 w-4" /> Transportadora no Olist</p>
          <Button size="sm" variant="outline" onClick={loadShipping} disabled={!!busy}>
            {busy === 'ship' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{formas ? 'Recarregar formas de envio' : 'Carregar formas de envio do Olist'}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Ligue cada frete do Cartzy a uma forma de envio do Olist. Sem ligação, o Cartzy procura uma forma de frete com o mesmo nome do serviço
          (PAC, SEDEX...) e, se não achar, usa a padrão. Frete grátis vai com a modalidade escolhida e valor R$ 0. {map.length} ligação(ões) salva(s).
        </p>
        {formas && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">Padrão</span>
              <select className={selectCls} value={enc(cfg.shipping_default?.forma_envio_id, cfg.shipping_default?.forma_frete_id)}
                onChange={(e) => save({ shipping_default: dec(e.target.value) })}>
                <option value="">Nenhuma (vai só o valor do frete)</option>
                {options}
              </select>
            </div>
            {fretes.length === 0 ? <p className="text-xs text-muted-foreground">Nenhum frete usado nos pedidos dos últimos 90 dias.</p> : (
              <div className="divide-y rounded-md border">
                {fretes.map((fr) => {
                  const l = map.find((x) => x.key === fr.key);
                  return (
                    <div key={fr.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                      <span>{fr.label} <span className="text-xs text-muted-foreground">({fr.count} pedido{fr.count === 1 ? '' : 's'})</span></span>
                      <select className={selectCls} value={enc(l?.forma_envio_id, l?.forma_frete_id)} onChange={(e) => setLink(fr, e.target.value)} disabled={busy === 'save'}>
                        <option value="">Automático (pelo nome / padrão)</option>
                        {options}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Ligação dos meios de pagamento com as formas de recebimento */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium text-sm flex items-center gap-2"><CreditCard className="h-4 w-4" /> Forma de pagamento no Olist</p>
          <Button size="sm" variant="outline" onClick={loadPay} disabled={!!busy}>
            {busy === 'pay' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{receb ? 'Recarregar' : 'Carregar formas de recebimento do Olist'}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          O pedido vai com a forma de recebimento e as parcelas. O total no Olist fica igual ao pago pela cliente (cupom e desconto do Pix entram como desconto).
          Sem forma escolhida, o pedido vai sem pagamento, como hoje.
        </p>
        {receb && (
          <div className="grid gap-2 sm:grid-cols-2">
            {PAY.map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-2 text-sm">
                <span>{label}</span>
                <select className={selectCls} value={pay[k] || ''} disabled={busy === 'save'}
                  onChange={(e) => save({ payment_map: { ...pay, [k]: Number(e.target.value) || undefined } })}>
                  <option value="">{k === 'other' ? 'Nenhuma' : 'Usar a de "Outros"'}</option>
                  {receb.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
