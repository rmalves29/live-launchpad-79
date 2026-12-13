// Loja da Live > Roleta: liga/desliga, regra dos giros, prêmios, giros extras por produto e resultados.
// O sorteio acontece no banco quando o pedido da Loja da Live é pago (public.live_roulette_draw).
// Usada na aba "Roleta" da tela Loja da Live (./Index.tsx). Banco: configuração em live_shop_settings.features.roleta
// (via useLiveFeatures), prêmios em `live_roulette_prizes`, giros extras em products.live_extra_spins e
// resultados (só leitura) em `live_roulette_results`. A prévia usa o mesmo desenho da vitrine (../live/RouletteWheel).

// ===== Seção: Tipos, constantes e ajudantes =====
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
import RouletteWheel from '../live/RouletteWheel';
import '../live/live-shop.css';
import { NO_LUCK, ROULETTE_DEFAULT_COLORS, ROULETTE_DEFAULT_RING, ROULETTE_PRESETS, rouletteColors, rouletteRing, rouletteSegments } from '@/lib/live-roulette';

/** Prêmio da roleta (peso = chance relativa; quantity null = sem limite; awarded_count = quantos já saíram). */
type Prize = { id: string; name: string; weight: number; quantity: number | null; awarded_count: number; is_active: boolean; sort: number };
/** Resultado de um giro já sorteado (pedido, nº do giro e prêmio). */
type Result = { id: string; order_id: number; spin_index: number; prize_name: string; created_at: string };
/** Produto da live com a quantidade de giros extras por unidade comprada. */
type Prod = { id: number; code: string; name: string; live_extra_spins: number };
/** Regra dos giros: por pedido ou a cada R$ X (step), com máximo por pedido (0 = sem limite). */
type Cfg = { enabled: boolean; mode: 'per_order' | 'per_value'; step: number; max: number };

/** Regra padrão enquanto nada foi salvo. */
const DEFAULT_CFG: Cfg = { enabled: false, mode: 'per_value', step: 100, max: 0 };
const fmtDate = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// ===== Seção: Componente =====
/** Tela da roleta: regra dos giros, prêmios, aparência (cores), giros extras por produto e resultados. */
export function RouletteManager() {
  const { tenant } = useTenant();
  const { features, loading: loadingFeatures, setFeature } = useLiveFeatures();
  const [cfg, setCfg] = useState<Cfg>(DEFAULT_CFG);
  // aparência: cores das fatias e da borda (a prévia muda na hora; só vale para a cliente depois de "Salvar cores")
  const [colors, setColors] = useState<string[]>(ROULETTE_DEFAULT_COLORS);
  const [ring, setRing] = useState<string>(ROULETTE_DEFAULT_RING);
  const [savingColors, setSavingColors] = useState(false);
  const [previewRot, setPreviewRot] = useState(0);
  const [previewSpinning, setPreviewSpinning] = useState(false);
  const [savingCfg, setSavingCfg] = useState(false);
  const [prizes, setPrizes] = useState<Prize[]>([]);
  const [results, setResults] = useState<Result[]>([]);
  const [newPrize, setNewPrize] = useState({ name: '', weight: '1', quantity: '' });
  const [prodQ, setProdQ] = useState('');
  const [prods, setProds] = useState<Prod[]>([]);

  // Quando a configuração salva chega (live_shop_settings.features.roleta), preenche regra e cores
  useEffect(() => {
    const r = features.roleta;
    if (r) setCfg({ enabled: r.enabled === true, mode: r.mode === 'per_order' ? 'per_order' : 'per_value', step: Number(r.step) || 0, max: Number(r.max) || 0 });
    setColors(rouletteColors(r?.colors));
    setRing(rouletteRing(r?.ring));
  }, [features.roleta]);

  // ===== Seção: Carregar dados =====
  /** Carrega os prêmios da empresa em ordem. */
  const loadPrizes = useCallback(async () => {
    if (!tenant?.id) return;
    const { data, error } = await supabase.from('live_roulette_prizes' as any)
      .select('id, name, weight, quantity, awarded_count, is_active, sort').eq('tenant_id', tenant.id).order('sort').order('created_at');
    if (error) { toast({ title: 'Não foi possível carregar os prêmios', description: error.message, variant: 'destructive' }); return; }
    setPrizes((data as any[]) || []);
  }, [tenant?.id]);

  /** Carrega os últimos 300 resultados de giros. */
  const loadResults = useCallback(async () => {
    if (!tenant?.id) return;
    const { data } = await supabase.from('live_roulette_results' as any)
      .select('id, order_id, spin_index, prize_name, created_at').eq('tenant_id', tenant.id).order('created_at', { ascending: false }).limit(300);
    setResults((data as any[]) || []);
  }, [tenant?.id]);

  /** Lista produtos da live: com busca, por código/nome; sem busca, só os que já têm giros extras (até 50). */
  const loadProds = useCallback(async () => {
    if (!tenant?.id) return;
    // tabela tipada sem a coluna nova (live_extra_spins): consulta sem tipos para não estourar o TS
    let q: any = (supabase as any).from('products').select('id, code, name, live_extra_spins')
      .eq('tenant_id', tenant.id).eq('is_active', true).is('parent_product_id', null).in('sale_type', ['LIVE', 'AMBOS']);
    const t = prodQ.trim();
    q = t ? q.or(`code.ilike.%${t.replace(/[%,()"\\]/g, '')}%,name.ilike.%${t.replace(/[%,()"\\]/g, '')}%`) : q.gt('live_extra_spins', 0);
    const { data } = await q.order('code').limit(50);
    setProds(((data as any[]) || []).map((p) => ({ ...p, live_extra_spins: Number(p.live_extra_spins) || 0 })));
  }, [tenant?.id, prodQ]);

  useEffect(() => { loadPrizes(); loadResults(); }, [loadPrizes, loadResults]);
  useEffect(() => { const t = setTimeout(loadProds, 250); return () => clearTimeout(t); }, [loadProds]);

  // ===== Seção: Salvar regra e cores =====
  /** Valida e grava a regra dos giros em live_shop_settings.features.roleta, mantendo as cores já salvas. */
  async function saveCfg(next: Cfg) {
    if (next.enabled && next.mode === 'per_value' && !(next.step > 0)) {
      toast({ title: 'Informe o valor para cada giro', variant: 'destructive' });
      return;
    }
    setSavingCfg(true);
    try {
      // mantém as cores já salvas (gravar a regra não pode apagá-las)
      await setFeature('roleta', { enabled: next.enabled, mode: next.mode, step: Math.round(next.step * 100) / 100, max: Math.max(0, Math.floor(next.max)), colors: features.roleta?.colors, ring: features.roleta?.ring });
      setCfg(next);
      toast({ title: 'Roleta salva' });
    } catch (e: any) {
      toast({ title: 'Não foi possível salvar', description: e?.message, variant: 'destructive' });
    } finally {
      setSavingCfg(false);
    }
  }

  /** Grava as cores das fatias e da borda em live_shop_settings.features.roleta. */
  // ATENÇÃO: usa o `cfg` da tela, então também grava a regra que estiver editada e ainda não salva em "Salvar regra".
  async function saveColors() {
    setSavingColors(true);
    try {
      await setFeature('roleta', { ...cfg, step: Math.round(cfg.step * 100) / 100, max: Math.max(0, Math.floor(cfg.max)), colors, ring });
      toast({ title: 'Cores da roleta salvas' });
    } catch (e: any) {
      toast({ title: 'Não foi possível salvar', description: e?.message, variant: 'destructive' });
    } finally {
      setSavingColors(false);
    }
  }

  /** Só anima a prévia da roleta (não sorteia nada). */
  function testSpin() {
    if (previewSpinning) return;
    setPreviewSpinning(true);
    setPreviewRot((r) => r + 360 * 4 + Math.floor(Math.random() * 360));
    window.setTimeout(() => setPreviewSpinning(false), 3300);
  }

  // ===== Seção: Prêmios e giros extras =====
  /** Cria um prêmio novo (peso entre 1 e 1000; quantidade vazia = sem limite). */
  async function addPrize() {
    const name = newPrize.name.trim();
    const weight = Math.max(1, Math.min(1000, Math.floor(Number(newPrize.weight) || 1)));
    const quantity = newPrize.quantity.trim() === '' ? null : Math.max(0, Math.floor(Number(newPrize.quantity) || 0));
    if (!name) { toast({ title: 'Dê um nome ao prêmio', variant: 'destructive' }); return; }
    const { error } = await supabase.from('live_roulette_prizes' as any)
      .insert({ tenant_id: tenant!.id, name, weight, quantity, sort: prizes.length } as any);
    if (error) { toast({ title: 'Não foi possível salvar', description: error.message, variant: 'destructive' }); return; }
    setNewPrize({ name: '', weight: '1', quantity: '' });
    loadPrizes();
  }

  /** Atualiza campos de um prêmio no banco e na lista da tela. */
  async function updatePrize(id: string, patch: Partial<Prize>) {
    const { error } = await supabase.from('live_roulette_prizes' as any).update({ ...patch, updated_at: new Date().toISOString() } as any).eq('id', id);
    if (error) { toast({ title: 'Não foi possível salvar', description: error.message, variant: 'destructive' }); return; }
    setPrizes((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }

  /** Exclui um prêmio depois de confirmar (o histórico de resultados continua). */
  async function removePrize(p: Prize) {
    if (!window.confirm(`Excluir o prêmio "${p.name}"? Os resultados já sorteados continuam no histórico.`)) return;
    const { error } = await supabase.from('live_roulette_prizes' as any).delete().eq('id', p.id);
    if (error) { toast({ title: 'Não foi possível excluir', description: error.message, variant: 'destructive' }); return; }
    loadPrizes();
  }

  /** Define os giros extras por unidade de um produto (0 a 50) em products.live_extra_spins. */
  async function setExtra(p: Prod, value: number) {
    const v = Math.max(0, Math.min(50, Math.floor(value || 0)));
    const { error } = await supabase.from('products').update({ live_extra_spins: v } as any).eq('id', p.id).eq('tenant_id', tenant!.id);
    if (error) { toast({ title: 'Não foi possível salvar', description: error.message, variant: 'destructive' }); return; }
    setProds((prev) => prev.map((x) => (x.id === p.id ? { ...x, live_extra_spins: v } : x)));
    toast({ title: v ? `${p.code}: +${v} ${v > 1 ? 'giros' : 'giro'} por unidade` : `${p.code}: sem giros extras` });
  }

  // Dados da prévia: nomes dos prêmios ativos (ou exemplo), se as cores mudaram e soma dos pesos disponíveis (para a % de chance)
  const wheelNames = prizes.filter((p) => p.is_active).map((p) => p.name);
  const previewSegs = rouletteSegments(wheelNames.length ? wheelNames : ['Prêmio 1', 'Prêmio 2', 'Prêmio 3', 'Prêmio 4'], []);
  const colorsChanged = JSON.stringify(colors) !== JSON.stringify(rouletteColors(features.roleta?.colors)) || ring !== rouletteRing(features.roleta?.ring);
  const setColorAt = (i: number, v: string) => setColors((cur) => cur.map((c, k) => (k === i ? v : c)));
  const totalWeight = prizes.filter((p) => p.is_active && (p.quantity == null || p.awarded_count < p.quantity)).reduce((s, p) => s + p.weight, 0);

  // ===== Seção: Tela =====
  return (
    <div className="space-y-4">
      {/* Card: liga/desliga e regra dos giros */}
      <Card className="p-4 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="rl-on" className="text-base font-semibold">Roleta de prêmios</Label>
            <p className="text-sm text-muted-foreground mt-1">
              Os giros são sorteados automaticamente quando o pedido da live é pago. A cliente consulta o prêmio pelo número do pedido (botão 🎁 na vitrine).
            </p>
          </div>
          <Switch id="rl-on" checked={cfg.enabled} disabled={loadingFeatures || savingCfg} onCheckedChange={(on) => saveCfg({ ...cfg, enabled: on })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="rl-mode">Como ganha giros</Label>
            <select id="rl-mode" className="mt-1 w-full h-10 rounded-md border bg-background px-3 text-sm" value={cfg.mode}
              onChange={(e) => setCfg({ ...cfg, mode: e.target.value === 'per_order' ? 'per_order' : 'per_value' })}>
              <option value="per_value">1 giro a cada R$ X</option>
              <option value="per_order">1 giro por compra</option>
            </select>
          </div>
          {cfg.mode === 'per_value' && (
            <div>
              <Label htmlFor="rl-step">Valor para cada giro (R$)</Label>
              <Input id="rl-step" className="mt-1" type="number" min={1} step="0.01" value={cfg.step || ''} onChange={(e) => setCfg({ ...cfg, step: Number(e.target.value) })} />
            </div>
          )}
          <div>
            <Label htmlFor="rl-max">Máximo de giros por pedido</Label>
            <Input id="rl-max" className="mt-1" type="number" min={0} value={cfg.max || ''} placeholder="Sem limite" onChange={(e) => setCfg({ ...cfg, max: Number(e.target.value) })} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Os giros contam o valor dos produtos menos o cupom (frete não conta), mais os giros extras de cada produto.</p>
        <Button onClick={() => saveCfg(cfg)} disabled={savingCfg}>Salvar regra</Button>
      </Card>

      {/* Card: prêmios (tabela editável + novo prêmio) */}
      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">Prêmios</h3>
        <p className="text-sm text-muted-foreground">A chance de cada prêmio é o peso dele sobre a soma dos pesos. Quantidade vazia = sem limite. Para ter "Não foi dessa vez", cadastre como um prêmio.</p>
        {prizes.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted-foreground border-b">
                <th className="py-2 pr-3">Prêmio</th><th className="py-2 pr-3">Peso</th><th className="py-2 pr-3">Chance</th><th className="py-2 pr-3">Quantidade</th><th className="py-2 pr-3">Sorteados</th><th className="py-2 pr-3">Ativo</th><th />
              </tr></thead>
              <tbody>
                {prizes.map((p) => {
                  const available = p.is_active && (p.quantity == null || p.awarded_count < p.quantity);
                  return (
                    <tr key={p.id} className="border-b last:border-0">
                      <td className="py-2 pr-3"><Input key={`n-${p.id}-${p.name}`} defaultValue={p.name} maxLength={80} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== p.name && updatePrize(p.id, { name: e.target.value.trim() })} /></td>
                      <td className="py-2 pr-3 w-24"><Input key={`w-${p.id}-${p.weight}`} type="number" min={1} max={1000} defaultValue={p.weight} onBlur={(e) => { const w = Math.max(1, Math.min(1000, Math.floor(Number(e.target.value) || 1))); if (w !== p.weight) updatePrize(p.id, { weight: w }); }} /></td>
                      <td className="py-2 pr-3 whitespace-nowrap">{available && totalWeight ? `${Math.round((p.weight / totalWeight) * 1000) / 10}%` : '—'}</td>
                      <td className="py-2 pr-3 w-28"><Input key={`q-${p.id}-${p.quantity}`} type="number" min={0} placeholder="Sem limite" defaultValue={p.quantity ?? ''} onBlur={(e) => { const v = e.target.value.trim() === '' ? null : Math.max(0, Math.floor(Number(e.target.value) || 0)); if (v !== p.quantity) updatePrize(p.id, { quantity: v }); }} /></td>
                      <td className="py-2 pr-3">{p.awarded_count}{p.quantity != null && p.awarded_count >= p.quantity ? ' (esgotado)' : ''}</td>
                      <td className="py-2 pr-3"><Switch checked={p.is_active} onCheckedChange={(on) => updatePrize(p.id, { is_active: on })} aria-label={`Ativar ${p.name}`} /></td>
                      <td className="py-2 text-right"><Button variant="ghost" size="icon" onClick={() => removePrize(p)} aria-label={`Excluir ${p.name}`}><Trash2 className="w-4 h-4" /></Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap gap-2 items-end">
          <div className="flex-1 min-w-[180px]"><Label htmlFor="rl-np-name">Novo prêmio</Label><Input id="rl-np-name" className="mt-1" placeholder="Ex.: Brinco de presente" maxLength={80} value={newPrize.name} onChange={(e) => setNewPrize({ ...newPrize, name: e.target.value })} /></div>
          <div className="w-24"><Label htmlFor="rl-np-w">Peso</Label><Input id="rl-np-w" className="mt-1" type="number" min={1} max={1000} value={newPrize.weight} onChange={(e) => setNewPrize({ ...newPrize, weight: e.target.value })} /></div>
          <div className="w-28"><Label htmlFor="rl-np-q">Quantidade</Label><Input id="rl-np-q" className="mt-1" type="number" min={0} placeholder="Sem limite" value={newPrize.quantity} onChange={(e) => setNewPrize({ ...newPrize, quantity: e.target.value })} /></div>
          <Button onClick={addPrize}><Plus className="w-4 h-4 mr-1" />Adicionar</Button>
        </div>
        {cfg.enabled && totalWeight === 0 && <p className="text-sm text-amber-600">Nenhum prêmio disponível: os pedidos pagos não vão girar até você cadastrar um.</p>}
      </Card>

      {/* Card: aparência da roleta (prévia + cores) */}
      <Card className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold">Aparência da roleta</h3>
            <p className="text-sm text-muted-foreground">É assim que a roleta aparece para a cliente depois do pagamento. Escolha as cores e veja a prévia na hora.</p>
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,260px)_1fr] items-start">
          <div className="ls-root" style={{ minHeight: 0, background: 'transparent' }}>
            <div className="rs-box" style={{ margin: '12px auto 6px' }}>
              <div className="rs-pointer" aria-hidden="true" />
              <RouletteWheel segs={previewSegs} colors={colors} ring={ring} rot={previewRot} durationMs={3200} />
              <div className="rs-hub" aria-hidden="true">🎁</div>
            </div>
            <p className="text-xs text-muted-foreground text-center">{wheelNames.length ? 'Com os seus prêmios ativos.' : 'Exemplo: cadastre prêmios para ver os nomes reais.'}{' '}O prêmio que sai de verdade é o sorteado no pagamento.</p>
            <div className="text-center mt-2"><Button type="button" variant="outline" size="sm" onClick={testSpin} disabled={previewSpinning}>{previewSpinning ? 'Girando…' : 'Girar para testar'}</Button></div>
          </div>
          <div className="space-y-4">
            <div>
              <Label>Combinações prontas</Label>
              <div className="flex flex-wrap gap-2 mt-1">
                {ROULETTE_PRESETS.map((pr) => (
                  <Button key={pr.name} type="button" variant="outline" size="sm" onClick={() => { setColors(pr.colors); setRing(pr.ring); }}>
                    <span className="inline-flex mr-2">{pr.colors.slice(0, 4).map((c) => <span key={c} style={{ background: c, width: 10, height: 14, display: 'inline-block' }} />)}</span>{pr.name}
                  </Button>
                ))}
              </div>
            </div>
            <div>
              <Label>Cores das fatias</Label>
              <p className="text-xs text-muted-foreground mb-2">As fatias usam as cores em ordem e voltam ao começo se houver mais prêmios que cores. "{NO_LUCK}" fica sempre cinza.</p>
              <div className="flex flex-wrap gap-3">
                {colors.map((c, i) => (
                  <label key={i} className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
                    <input type="color" value={c} onChange={(e) => setColorAt(i, e.target.value)} aria-label={`Cor da fatia ${i + 1}`} style={{ width: 44, height: 36, padding: 0, border: '1px solid #ddd', borderRadius: 6, cursor: 'pointer', background: 'none' }} />
                    {i + 1}
                  </label>
                ))}
                <label className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
                  <input type="color" value={ring} onChange={(e) => setRing(e.target.value)} aria-label="Cor da borda" style={{ width: 44, height: 36, padding: 0, border: '1px solid #ddd', borderRadius: 6, cursor: 'pointer', background: 'none' }} />
                  Borda
                </label>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={saveColors} disabled={savingColors || !colorsChanged}>Salvar cores</Button>
              <Button variant="outline" onClick={() => { setColors(ROULETTE_DEFAULT_COLORS); setRing(ROULETTE_DEFAULT_RING); }}>Voltar ao padrão</Button>
            </div>
          </div>
        </div>
      </Card>

      {/* Card: giros extras por produto */}
      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">Giros extras por produto</h3>
        <p className="text-sm text-muted-foreground">Cada unidade comprada soma esses giros (aparece "+N giros" no card da vitrine). Sem busca, lista só os produtos que já têm giros extras.</p>
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder="Buscar produto da live por código ou nome" value={prodQ} onChange={(e) => setProdQ(e.target.value)} />
        </div>
        {prods.length === 0 ? (
          <p className="text-sm text-muted-foreground">{prodQ ? 'Nenhum produto da live encontrado.' : 'Nenhum produto com giros extras.'}</p>
        ) : (
          <div className="divide-y">
            {prods.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3 py-2">
                <span className="text-sm"><b>{p.code}</b> · {p.name}</span>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">+</span>
                  <Input key={`${p.id}-${p.live_extra_spins}`} className="w-20" type="number" min={0} max={50} defaultValue={p.live_extra_spins} aria-label={`Giros extras de ${p.code}`}
                    onBlur={(e) => { const v = Number(e.target.value); if (v !== p.live_extra_spins) setExtra(p, v); }} />
                  <span className="text-sm text-muted-foreground">giros</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Card: resultados dos giros */}
      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Resultados</h3>
          <Button variant="outline" size="sm" onClick={loadResults}>Atualizar</Button>
        </div>
        {results.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum giro ainda. Os resultados aparecem quando um pedido da live com giros é pago.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted-foreground border-b"><th className="py-2 pr-3">Pedido</th><th className="py-2 pr-3">Giro</th><th className="py-2 pr-3">Prêmio</th><th className="py-2 pr-3">Quando</th></tr></thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">#{r.order_id}</td><td className="py-2 pr-3">{r.spin_index}º</td><td className="py-2 pr-3">{r.prize_name}</td><td className="py-2 pr-3 whitespace-nowrap">{fmtDate(r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {cfg.mode === 'per_value' && cfg.step > 0 && <p className="text-xs text-muted-foreground">Regra atual: 1 giro a cada {brl(cfg.step)}{cfg.max > 0 ? `, no máximo ${cfg.max} por pedido` : ''}.</p>}
      </Card>
    </div>
  );
}
