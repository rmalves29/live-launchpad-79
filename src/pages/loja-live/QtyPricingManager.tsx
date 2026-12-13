// Loja da Live > Preço por quantidade: faixas "N peças = R$ X", produtos que entram e frete grátis a partir de X itens.
// A regra é calculada no servidor (supabase/functions/_shared/live-qty-tiers.ts); a vitrine só mostra a mesma conta.
// Usada na aba "Preço por quantidade" da tela Loja da Live (./Index.tsx). A configuração fica em
// live_shop_settings.features.qtd (via hook useLiveFeatures); os produtos selecionados ficam marcados em
// products.live_qty_tier. A cotação de teste de frete usa calculateLiveShipping (@/lib/live-shop).

// ===== Seção: Tipos e ajudantes =====
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/hooks/use-toast';
import { Plus, Search, Trash2 } from 'lucide-react';
import { useLiveFeatures } from './useLiveFeatures';
import { calculateLiveShipping, onlyDigits, type ShippingOption } from '@/lib/live-shop';
import { qtyPricingConfig, type QtyFreeShip, type QtyPricingConfig } from '@/lib/live-qty-tiers';

/** Uma faixa do formulário (peças e valor como texto, do jeito que a pessoa digita). */
type TierRow = { qty: string; price: string };
/** Produto da live na lista de seleção (com a marca live_qty_tier). */
type Prod = { id: number; code: string; name: string; live_qty_tier: boolean };

/** Formata número como moeda brasileira (R$). */
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** Tira caracteres que quebrariam o filtro `.or()` do Supabase na busca. */
const clean = (t: string) => t.replace(/[%,()"\\]/g, '');

// ===== Seção: Componente =====
/** Tela do preço por quantidade: tipo de preço, faixas, produtos que entram e frete grátis a partir de X itens. */
export function QtyPricingManager() {
  const { tenant } = useTenant();
  const { features, loading, setFeature } = useLiveFeatures();
  const [cfg, setCfg] = useState<QtyPricingConfig>(qtyPricingConfig(null));
  const [rows, setRows] = useState<TierRow[]>([{ qty: '3', price: '' }]);
  const [saving, setSaving] = useState(false);
  const [prodQ, setProdQ] = useState('');
  const [prods, setProds] = useState<Prod[]>([]);
  const [testCep, setTestCep] = useState('');
  const [services, setServices] = useState<ShippingOption[]>([]);
  const [loadingServices, setLoadingServices] = useState(false);

  // Quando a configuração salva chega (live_shop_settings.features.qtd), preenche o formulário e as faixas
  useEffect(() => {
    const c = qtyPricingConfig(features.qtd);
    setCfg({ ...c, enabled: (features.qtd as any)?.enabled === true, free_ship: { ...c.free_ship, enabled: (features.qtd as any)?.free_ship?.enabled === true } });
    if (c.tiers.length) setRows(c.tiers.map((t) => ({ qty: String(t.qty), price: String(t.price) })));
  }, [features.qtd]);

  /** Lista produtos da live: com busca, procura por código/nome; sem busca, mostra só os já selecionados (até 50). */
  const loadProds = useCallback(async () => {
    if (!tenant?.id) return;
    // coluna nova (live_qty_tier) ainda fora dos tipos gerados: consulta sem tipos
    let q: any = (supabase as any).from('products').select('id, code, name, live_qty_tier')
      .eq('tenant_id', tenant.id).eq('is_active', true).is('parent_product_id', null).in('sale_type', ['LIVE', 'AMBOS']);
    const t = clean(prodQ.trim());
    q = t ? q.or(`code.ilike.%${t}%,name.ilike.%${t}%`) : q.eq('live_qty_tier', true);
    const { data } = await q.order('code').limit(50);
    setProds(((data as any[]) || []).map((p) => ({ ...p, live_qty_tier: p.live_qty_tier === true })));
  }, [tenant?.id, prodQ]);

  // Recarrega a lista de produtos 250 ms depois de digitar na busca
  useEffect(() => { const t = setTimeout(loadProds, 250); return () => clearTimeout(t); }, [loadProds]);

  /** Valida (faixas com 2+ peças e valor; frete grátis com mínimo e modalidade) e grava em live_shop_settings.features.qtd. */
  async function save(next: QtyPricingConfig, tierRows: TierRow[] = rows) {
    const tiers = tierRows
      .map((r) => ({ qty: Math.floor(Number(r.qty)), price: Math.round(Number(String(r.price).replace(',', '.')) * 100) / 100 }))
      .filter((t) => t.qty >= 2 && t.price > 0);
    if (next.enabled && !tiers.length) { toast({ title: 'Cadastre ao menos uma faixa (2 peças ou mais, com valor)', variant: 'destructive' }); return; }
    const fs = next.free_ship;
    if (fs.enabled && (!(fs.min_items >= 1) || !fs.service_id)) { toast({ title: 'Para o frete grátis, informe a quantidade mínima e escolha a modalidade', variant: 'destructive' }); return; }
    setSaving(true);
    try {
      await setFeature('qtd', { enabled: next.enabled, scope: next.scope, unit: next.unit, tiers, free_ship: fs });
      setCfg(next);
      toast({ title: 'Preço por quantidade salvo' });
    } catch (e: any) {
      toast({ title: 'Não foi possível salvar', description: e?.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  /** Marca/desmarca um produto como participante do preço por quantidade (products.live_qty_tier). */
  async function toggleProd(p: Prod, on: boolean) {
    const { error } = await (supabase as any).from('products').update({ live_qty_tier: on }).eq('id', p.id).eq('tenant_id', tenant!.id);
    if (error) { toast({ title: 'Não foi possível salvar', description: error.message, variant: 'destructive' }); return; }
    setProds((prev) => prev.map((x) => (x.id === p.id ? { ...x, live_qty_tier: on } : x)));
  }

  // Cotação de teste nas integrações de frete da loja: a lista de modalidades vem do que elas devolvem.
  async function loadServices() {
    const cep = onlyDigits(testCep);
    // ATENÇÃO: há try/finally sem catch; se a cotação der erro, nenhum aviso aparece para a pessoa.
    if (cep.length !== 8 || !tenant?.id) { toast({ title: 'Informe um CEP de teste com 8 dígitos', variant: 'destructive' }); return; }
    setLoadingServices(true);
    try {
      const res = await calculateLiveShipping({
        tenantId: tenant.id, cep, cartTotal: 0,
        lines: [{ product_id: 0, qty: 1, code: '', name: '', label: '', image_url: null, price: 100, was: null, stock: 1 }],
      });
      setServices(res.options);
      if (!res.options.length) toast({ title: 'Nenhuma modalidade encontrada', description: res.notice || 'Confira as integrações de frete em Configurações.', variant: 'destructive' });
    } finally {
      setLoadingServices(false);
    }
  }

  /** Guarda no rascunho a modalidade escolhida para o frete grátis (transportadora integrada usa o id bruto). */
  function pickService(id: string) {
    const o = services.find((s) => s.id === id);
    if (!o) return;
    const free_ship: QtyFreeShip = {
      ...cfg.free_ship,
      provider: o.provider || '',
      service_id: o.provider ? String(o.raw_id ?? o.id) : o.id,
      service_name: o.name,
      company: o.company,
    };
    setCfg({ ...cfg, free_ship });
  }

  // Texto da modalidade atual do frete grátis
  const fs = cfg.free_ship;
  const currentLabel = fs.service_id ? `${fs.company} · ${fs.service_name}` : 'Nenhuma escolhida';

  return (
    <div className="space-y-4">
      {/* Card: liga/desliga, tipo de preço, faixas, produtos que entram */}
      <Card className="p-4 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="qt-on" className="text-base font-semibold">Preço por quantidade</Label>
            <p className="text-sm text-muted-foreground mt-1">
              {cfg.unit === 'piece'
                ? 'Ex.: "3 peças a R$ 179 cada". Vale a maior faixa que couber e todas as peças do carrinho vão para esse preço, seja qual for o preço de cada uma.'
                : cfg.unit === 'order'
                  ? 'Ex.: "a partir de 3 peças, o pedido sai R$ 150". Vale a maior faixa que couber e o carrinho inteiro sai por esse valor (só quando fica mais barato que o normal).'
                  : 'Ex.: "3 peças por R$ 99,90". Vale a maior faixa que couber no carrinho, uma vez, e as outras peças saem pelo preço normal. A faixa cobre as peças mais caras e só entra quando sai mais barata que o preço normal.'}
            </p>
          </div>
          <Switch id="qt-on" checked={cfg.enabled} disabled={loading || saving} onCheckedChange={(on) => save({ ...cfg, enabled: on })} />
        </div>

        <div>
          <Label htmlFor="qt-unit">Tipo de preço</Label>
          <select id="qt-unit" className="mt-1 w-full max-w-sm h-10 rounded-md border bg-background px-3 text-sm" value={cfg.unit}
            onChange={(e) => setCfg({ ...cfg, unit: e.target.value === 'piece' || e.target.value === 'order' ? e.target.value : 'total' })}>
            <option value="total">Combo: N peças por R$ X, o resto a preço normal</option>
            <option value="piece">Preço fixo por peça: todas as peças a R$ X cada</option>
            <option value="order">Preço fixo do pedido: o carrinho inteiro por R$ X</option>
          </select>
        </div>

        {/* Faixas "N peças = R$ X" (com cálculo de ajuda ao lado) */}
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="flex items-end gap-2">
              <div className="w-28"><Label htmlFor={`qt-q-${i}`}>Peças</Label><Input id={`qt-q-${i}`} className="mt-1" type="number" min={2} value={r.qty} onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, qty: e.target.value } : x)))} /></div>
              <div className="w-36"><Label htmlFor={`qt-p-${i}`}>{cfg.unit === 'piece' ? 'Valor por peça (R$)' : cfg.unit === 'order' ? 'Valor do pedido (R$)' : 'Valor total (R$)'}</Label><Input id={`qt-p-${i}`} className="mt-1" type="number" min={0} step="0.01" value={r.price} onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, price: e.target.value } : x)))} /></div>
              <span className="text-sm text-muted-foreground pb-2">{Number(r.qty) >= 2 && Number(r.price) > 0 ? (cfg.unit === 'piece' ? `${brl(Number(r.price) * Number(r.qty))} com ${r.qty} peças` : cfg.unit === 'order' ? `a partir de ${r.qty} peças` : `${brl(Number(r.price) / Number(r.qty))} por peça`) : ''}</span>
              <Button variant="ghost" size="icon" onClick={() => setRows(rows.filter((_, k) => k !== i))} aria-label="Remover faixa" disabled={rows.length === 1}><Trash2 className="w-4 h-4" /></Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setRows([...rows, { qty: '', price: '' }])}><Plus className="w-4 h-4 mr-1" />Adicionar faixa</Button>
        </div>

        <div>
          <Label htmlFor="qt-scope">Produtos que entram</Label>
          <select id="qt-scope" className="mt-1 w-full max-w-sm h-10 rounded-md border bg-background px-3 text-sm" value={cfg.scope}
            onChange={(e) => setCfg({ ...cfg, scope: e.target.value === 'selected' ? 'selected' : 'all' })}>
            <option value="all">Todos os produtos da live</option>
            <option value="selected">Só os produtos selecionados abaixo</option>
          </select>
        </div>
        <p className="text-xs text-muted-foreground">As peças da faixa contam como preço promocional: cupom marcado para não valer em promoção não desconta em cima delas.</p>
        <Button onClick={() => save(cfg)} disabled={saving}>Salvar</Button>
      </Card>

      {/* Card: produtos selecionados (só quando "Só os produtos selecionados") */}
      {cfg.scope === 'selected' && (
        <Card className="p-4 space-y-3">
          <h3 className="font-semibold">Produtos selecionados</h3>
          <p className="text-sm text-muted-foreground">As variações seguem o produto. Sem busca, lista só os produtos já selecionados.</p>
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Buscar produto da live por código ou nome" value={prodQ} onChange={(e) => setProdQ(e.target.value)} />
          </div>
          {prods.length === 0 ? (
            <p className="text-sm text-muted-foreground">{prodQ ? 'Nenhum produto da live encontrado.' : 'Nenhum produto selecionado.'}</p>
          ) : (
            <div className="divide-y">
              {prods.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="text-sm"><b>{p.code}</b> · {p.name}</span>
                  <Switch checked={p.live_qty_tier} onCheckedChange={(on) => toggleProd(p, on)} aria-label={`Incluir ${p.code} no preço por quantidade`} />
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Card: frete grátis a partir de X itens (cotação de teste para escolher a modalidade) */}
      <Card className="p-4 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="qt-fs-on" className="text-base font-semibold">Frete grátis a partir de X itens</Label>
            <p className="text-sm text-muted-foreground mt-1">
              Com essa quantidade de itens no carrinho, a modalidade escolhida aparece como "Frete grátis". O pedido vai para o ERP com essa transportadora e frete R$ 0,00.
            </p>
          </div>
          <Switch id="qt-fs-on" checked={fs.enabled} disabled={loading || saving} onCheckedChange={(on) => setCfg({ ...cfg, free_ship: { ...fs, enabled: on } })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="qt-fs-min">A partir de (itens)</Label>
            <Input id="qt-fs-min" className="mt-1" type="number" min={1} value={fs.min_items || ''} onChange={(e) => setCfg({ ...cfg, free_ship: { ...fs, min_items: Math.max(0, Math.floor(Number(e.target.value) || 0)) } })} />
          </div>
          <div>
            <Label htmlFor="qt-fs-cep">CEP de teste</Label>
            <div className="mt-1 flex gap-2">
              <Input id="qt-fs-cep" inputMode="numeric" placeholder="00000-000" value={testCep} onChange={(e) => setTestCep(e.target.value)} />
              <Button variant="outline" onClick={loadServices} disabled={loadingServices}>{loadingServices ? 'Carregando…' : 'Carregar modalidades'}</Button>
            </div>
          </div>
          <div>
            <Label htmlFor="qt-fs-svc">Modalidade</Label>
            <select id="qt-fs-svc" className="mt-1 w-full h-10 rounded-md border bg-background px-3 text-sm" value="" onChange={(e) => pickService(e.target.value)} disabled={!services.length}>
              <option value="">{services.length ? 'Escolha uma modalidade' : 'Carregue as modalidades'}</option>
              {services.map((o) => <option key={o.id} value={o.id}>{o.company} · {o.name} ({brl(o.price)})</option>)}
            </select>
          </div>
        </div>
        <p className="text-sm">Modalidade atual: <b>{currentLabel}</b></p>
        <p className="text-xs text-muted-foreground">Se a cotação da cliente não trouxer essa modalidade, ela aparece mesmo assim como grátis (frete de transportadora). Frete da própria loja só fica grátis onde ele atende.</p>
        <Button onClick={() => save(cfg)} disabled={saving}>Salvar frete grátis</Button>
      </Card>
    </div>
  );
}
