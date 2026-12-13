// Loja da Live > Recursos da vitrine: liga/desliga e ajustes dos recursos menores da vitrine
// (cada recurso desligado some da vitrine inteira).
// Usada na aba "Recursos da vitrine" da tela Loja da Live (./Index.tsx). Tudo é gravado em live_shop_settings.features
// (via useLiveFeatures): prova_social, cupom_destaque, barra_rodape, mostrando_agora e upsell. Lê também a tabela
// `coupons` (cupons ativos do canal live, sem afiliada) e `products` (busca do produto do upsell).

// ===== Seção: Constantes =====
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/hooks/use-toast';
import { useLiveFeatures } from './useLiveFeatures';

/** Limites do intervalo entre avisos da prova social (segundos). */
const PROOF_MIN = 8;
const PROOF_MAX = 600;

// ===== Seção: Componente =====
/** Tela com os recursos menores da vitrine; cada card salva o próprio recurso. */
export function VitrineFeaturesManager() {
  const { tenant } = useTenant();
  const { features, loading, setFeature } = useLiveFeatures();
  // --- Cupom em destaque: estado e lista de cupons da live que podem ser escolhidos ---
  const [fcOn, setFcOn] = useState(false);
  const [fcCode, setFcCode] = useState('');
  const [codes, setCodes] = useState<string[]>([]);

  useEffect(() => {
    const c: any = features.cupom_destaque || {};
    setFcOn(c.enabled === true);
    setFcCode(String(c.code || ''));
  }, [features.cupom_destaque]);

  useEffect(() => {
    if (!tenant?.id) return;
    supabase.from('coupons').select('code').eq('tenant_id', tenant.id).eq('channel', 'live').eq('is_active', true).is('affiliate_id' as any, null).order('code')
      .then(({ data }) => setCodes(((data as any[]) || []).map((c) => String(c.code))));
  }, [tenant?.id]);
  // --- Upsell: estado, carregamento do produto já escolhido e busca de produtos ---
  const [upOn, setUpOn] = useState(false);
  const [upPct, setUpPct] = useState('10');
  const [upProd, setUpProd] = useState<{ id: number; code: string; name: string } | null>(null);
  const [upQ, setUpQ] = useState('');
  const [upList, setUpList] = useState<Array<{ id: number; code: string; name: string }>>([]);

  useEffect(() => {
    const u: any = features.upsell || {};
    setUpOn(u.enabled === true);
    if (Number(u.discount_pct) > 0) setUpPct(String(u.discount_pct));
    const id = Number(u.product_id);
    if (id > 0 && tenant?.id) {
      supabase.from('products').select('id, code, name').eq('tenant_id', tenant.id).eq('id', id).maybeSingle()
        .then(({ data }) => setUpProd((data as any) || { id, code: `#${id}`, name: 'Produto' }));
    }
  }, [features.upsell, tenant?.id]);

  // Busca de produto para o upsell (250 ms depois de digitar)
  useEffect(() => {
    const t = upQ.replace(/[%,()"\\]/g, '').trim();
    if (!t || !tenant?.id) { setUpList([]); return; }
    const h = setTimeout(() => {
      supabase.from('products').select('id, code, name').eq('tenant_id', tenant.id).eq('is_active', true).is('parent_product_id', null)
        .in('sale_type', ['LIVE', 'AMBOS']).or(`code.ilike.%${t}%,name.ilike.%${t}%`).order('code').limit(20)
        .then(({ data }) => setUpList((data as any[]) || []));
    }, 250);
    return () => clearTimeout(h);
  }, [upQ, tenant?.id]);

  /** Monta o valor do upsell para salvar (só liga se houver produto; desconto entre 1% e 90%). */
  const upValue = (enabled: boolean) => ({
    enabled: enabled && !!upProd,
    product_id: upProd?.id || 0,
    discount_pct: Math.min(90, Math.max(1, Math.round(Number(String(upPct).replace(',', '.')) * 100) / 100 || 0)),
  });
  // --- Barra do rodapé, "Mostrando agora" e prova social: estado de cada interruptor ---
  const [barOn, setBarOn] = useState(false);
  useEffect(() => { setBarOn((features as any).barra_rodape?.enabled === true); }, [features]);
  const [nowOn, setNowOn] = useState(false);
  useEffect(() => { setNowOn((features as any).mostrando_agora?.enabled === true); }, [features]);
  const [proofOn, setProofOn] = useState(false);
  const [proofSec, setProofSec] = useState('20');
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    const p: any = features.prova_social || {};
    setProofOn(p.enabled === true);
    if (Number(p.interval_sec) > 0) setProofSec(String(p.interval_sec));
  }, [features.prova_social]);

  /** Grava um recurso em live_shop_settings.features e mostra o aviso; devolve true se deu certo (o interruptor só muda se salvou). */
  async function save<K extends keyof typeof features>(key: K, value: (typeof features)[K], label: string) {
    setSaving(String(key));
    try {
      await setFeature(key, value);
      toast({ title: `${label} salvo` });
      return true;
    } catch (e: any) {
      toast({ title: 'Não foi possível salvar', description: e?.message, variant: 'destructive' });
      return false;
    } finally {
      setSaving(null);
    }
  }

  /** Monta o valor da prova social (intervalo limitado entre PROOF_MIN e PROOF_MAX; padrão 20 s). */
  const proofValue = (enabled: boolean) => ({
    enabled,
    interval_sec: Math.min(PROOF_MAX, Math.max(PROOF_MIN, Math.floor(Number(proofSec) || 20))),
  });

  return (
    <div className="space-y-4">
      {/* Card: prova social */}
      <Card className="p-4 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="vf-proof" className="text-base font-semibold">Prova social</Label>
            <p className="text-sm text-muted-foreground mt-1">
              Aviso no canto da vitrine: "Ana comprou Brinco Gota". Só vendas reais da live pagas nas últimas 24 horas, com o primeiro nome da cliente.
              A cliente pode tocar em "Não mostrar mais".
            </p>
          </div>
          <Switch id="vf-proof" checked={proofOn} disabled={loading || saving === 'prova_social'}
            onCheckedChange={async (on) => { if (await save('prova_social', proofValue(on), 'Prova social')) setProofOn(on); }} />
        </div>
        <div className="flex items-end gap-2">
          <div className="w-44">
            <Label htmlFor="vf-proof-sec">Intervalo entre avisos (segundos)</Label>
            <Input id="vf-proof-sec" className="mt-1" type="number" min={PROOF_MIN} max={PROOF_MAX} value={proofSec} onChange={(e) => setProofSec(e.target.value)} />
          </div>
          <Button onClick={() => save('prova_social', proofValue(proofOn), 'Prova social')} disabled={saving === 'prova_social'}>Salvar</Button>
        </div>
      </Card>

      {/* Card: cupom da live em destaque */}
      <Card className="p-4 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="vf-fc" className="text-base font-semibold">Cupom da live em destaque</Label>
            <p className="text-sm text-muted-foreground mt-1">
              O cupom aparece no topo da vitrine com o botão "Copiar". Ao copiar, a cliente vê "Cupom copiado — 5 minutos para usar" e o código já fica no campo do cupom.
              O prazo de validade do cupom continua o que está em Cupons.
            </p>
          </div>
          <Switch id="vf-fc" checked={fcOn} disabled={loading || saving === 'cupom_destaque' || (!fcOn && !fcCode)}
            onCheckedChange={async (on) => { if (await save('cupom_destaque', { enabled: on, code: fcCode }, 'Cupom em destaque')) setFcOn(on); }} />
        </div>
        <div className="flex items-end gap-2">
          <div className="w-64">
            <Label htmlFor="vf-fc-code">Cupom</Label>
            <select id="vf-fc-code" className="mt-1 w-full h-10 rounded-md border bg-background px-3 text-sm" value={fcCode} onChange={(e) => setFcCode(e.target.value)}>
              <option value="">{codes.length ? 'Escolha um cupom da live' : 'Nenhum cupom ativo da live'}</option>
              {codes.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <Button onClick={() => save('cupom_destaque', { enabled: fcOn && !!fcCode, code: fcCode }, 'Cupom em destaque')} disabled={saving === 'cupom_destaque'}>Salvar</Button>
        </div>
      </Card>

      {/* Card: barra fixa no rodapé */}
      <Card className="p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="vf-bar" className="text-base font-semibold">Barra fixa no rodapé</Label>
            <p className="text-sm text-muted-foreground mt-1">
              A barra do carrinho no rodapé da vitrine mostra o total já com descontos (faixa de quantidade, upsell e cupom) e "Você economiza R$ X".
            </p>
          </div>
          <Switch id="vf-bar" checked={barOn} disabled={loading || saving === 'barra_rodape'}
            onCheckedChange={async (on) => { if (await save('barra_rodape' as any, { enabled: on } as any, 'Barra do rodapé')) setBarOn(on); }} />
        </div>
      </Card>

      {/* Card: "Mostrando agora" (o botão aparece na aba Produtos) */}
      <Card className="p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="vf-now" className="text-base font-semibold">Card "Mostrando agora"</Label>
            <p className="text-sm text-muted-foreground mt-1">
              Em Produtos, cada produto da live ganha o botão "Mostrar agora". O produto escolhido aparece em destaque no topo da vitrine de todas as clientes
              em poucos segundos. Um por vez: escolher outro troca o destaque.
            </p>
          </div>
          <Switch id="vf-now" checked={nowOn} disabled={loading || saving === 'mostrando_agora'}
            onCheckedChange={async (on) => { if (await save('mostrando_agora' as any, { enabled: on } as any, 'Mostrando agora')) setNowOn(on); }} />
        </div>
      </Card>

      {/* Card: upsell "Só aparece uma vez" */}
      <Card className="p-4 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="vf-up" className="text-base font-semibold">Upsell "Só aparece uma vez"</Label>
            <p className="text-sm text-muted-foreground mt-1">
              Ao tocar em "Ver carrinho", a cliente vê uma vez a oferta deste produto com desconto. O desconto vale em 1 unidade e só com outro produto no pedido
              (calculado no servidor). A unidade da oferta não entra no preço por quantidade.
            </p>
          </div>
          <Switch id="vf-up" checked={upOn} disabled={loading || saving === 'upsell' || (!upOn && !upProd)}
            onCheckedChange={async (on) => { if (await save('upsell', upValue(on), 'Upsell')) setUpOn(on); }} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Label htmlFor="vf-up-q">Produto da oferta</Label>
            <Input id="vf-up-q" className="mt-1" placeholder="Buscar produto da live por código ou nome" value={upQ} onChange={(e) => setUpQ(e.target.value)} />
            {upList.length > 0 && (
              <div className="mt-1 border rounded-md divide-y max-h-56 overflow-auto">
                {upList.map((p) => (
                  <button key={p.id} type="button" className="w-full text-left text-sm px-3 py-2 hover:bg-muted" onClick={() => { setUpProd(p); setUpQ(''); setUpList([]); }}>
                    <b>{p.code}</b> · {p.name}
                  </button>
                ))}
              </div>
            )}
            <p className="text-sm mt-2">Escolhido: <b>{upProd ? `${upProd.code} · ${upProd.name}` : 'nenhum'}</b></p>
          </div>
          <div>
            <Label htmlFor="vf-up-pct">Desconto (%)</Label>
            <Input id="vf-up-pct" className="mt-1" type="number" min={1} max={90} step="0.5" value={upPct} onChange={(e) => setUpPct(e.target.value)} />
          </div>
        </div>
        <Button onClick={() => save('upsell', upValue(upOn), 'Upsell')} disabled={saving === 'upsell'}>Salvar</Button>
      </Card>
    </div>
  );
}
