// Loja da Live > Selos: liga/desliga, selo automático "Mais vendido", selos da loja (nome + cor) e marcação por produto.
// A vitrine percebe a mudança sozinha em poucos segundos (os selos entram na versão do catálogo).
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
import { textColorFor } from '@/lib/live-badges';

/** Um selo da loja (tabela live_badges): nome, cor e ordem. */
type BadgeRow = { id: string; name: string; color: string; sort: number };
/** Produto mostrado na marcação de selos. */
type Prod = { id: number; code: string; name: string };

const db = supabase as any; // tabelas novas ainda fora dos tipos gerados
/** Limpa o texto da busca (tira caracteres que quebrariam o filtro .or do Supabase). */
const clean = (t: string) => t.replace(/[%,()"\\]/g, '').trim();

/**
 * Tela Loja da Live > Selos. Liga/desliga os selos (live_features "selos"), cria/edita/apaga selos (live_badges)
 * e marca quais produtos têm quais selos (live_product_badges).
 */
export function BadgesManager() {
  const { tenant } = useTenant();
  const { features, loading, setFeature } = useLiveFeatures();
  const cfg: any = features.selos || {};
  const [saving, setSaving] = useState(false);
  const [badges, setBadges] = useState<BadgeRow[]>([]);
  const [links, setLinks] = useState<Set<string>>(new Set()); // `${product_id}:${badge_id}`
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState('#7c3aed');
  const [q, setQ] = useState('');
  const [prods, setProds] = useState<Prod[]>([]);

  /** Carrega os selos da loja e as marcações produto↔selo. */
  const load = useCallback(async () => {
    if (!tenant?.id) return;
    const [{ data: b, error }, { data: l }] = await Promise.all([
      db.from('live_badges').select('id, name, color, sort').eq('tenant_id', tenant.id).order('sort').order('created_at'),
      db.from('live_product_badges').select('product_id, badge_id').eq('tenant_id', tenant.id).limit(5000),
    ]);
    if (error) { toast({ title: 'Não foi possível carregar os selos', description: error.message, variant: 'destructive' }); return; }
    setBadges(b || []);
    setLinks(new Set((l || []).map((x: any) => `${x.product_id}:${x.badge_id}`)));
  }, [tenant?.id]);

  useEffect(() => { load(); }, [load]);

  // Sem busca: lista os produtos que já têm selo. Com busca: produtos da live (pai ou avulso).
  const loadProds = useCallback(async () => {
    if (!tenant?.id) return;
    const t = clean(q);
    let query = db.from('products').select('id, code, name').eq('tenant_id', tenant.id).eq('is_active', true).is('parent_product_id', null);
    if (t) query = query.in('sale_type', ['LIVE', 'AMBOS']).or(`code.ilike.%${t}%,name.ilike.%${t}%`);
    else {
      const ids = Array.from(new Set(Array.from(links).map((k) => Number(k.split(':')[0]))));
      if (!ids.length) { setProds([]); return; }
      query = query.in('id', ids.slice(0, 200));
    }
    const { data } = await query.order('code').limit(50);
    setProds(data || []);
  }, [tenant?.id, q, links]);

  useEffect(() => { const t = setTimeout(loadProds, 250); return () => clearTimeout(t); }, [loadProds]);

  /** Salva as chaves "selos ligados" e "Mais vendido automático" nas configurações da live. */
  async function saveCfg(next: { enabled: boolean; mais_vendido: boolean }) {
    setSaving(true);
    try {
      await setFeature('selos' as any, next as any);
      toast({ title: 'Selos salvos' });
    } catch (e: any) {
      toast({ title: 'Não foi possível salvar', description: e?.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  /** Cria um selo novo (nome até 24 letras, cor em #rrggbb) no fim da lista. */
  async function addBadge() {
    const name = newName.trim().replace(/\s+/g, ' ').slice(0, 24);
    if (!name) { toast({ title: 'Dê um nome ao selo', variant: 'destructive' }); return; }
    if (!/^#[0-9a-fA-F]{6}$/.test(newColor)) { toast({ title: 'Cor inválida', variant: 'destructive' }); return; }
    const { error } = await db.from('live_badges').insert({ tenant_id: tenant!.id, name, color: newColor.toLowerCase(), sort: badges.length });
    if (error) { toast({ title: 'Não foi possível salvar', description: error.message, variant: 'destructive' }); return; }
    setNewName('');
    load();
  }

  /** Altera nome ou cor de um selo e atualiza a lista na tela. */
  async function updateBadge(b: BadgeRow, patch: Partial<BadgeRow>) {
    const { error } = await db.from('live_badges').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', b.id);
    if (error) { toast({ title: 'Não foi possível salvar', description: error.message, variant: 'destructive' }); return; }
    setBadges((prev) => prev.map((x) => (x.id === b.id ? { ...x, ...patch } : x)));
  }

  /** Exclui um selo depois de confirmar (ele sai de todos os produtos). */
  async function removeBadge(b: BadgeRow) {
    if (!window.confirm(`Excluir o selo "${b.name}"? Ele sai de todos os produtos.`)) return;
    const { error } = await db.from('live_badges').delete().eq('id', b.id);
    if (error) { toast({ title: 'Não foi possível excluir', description: error.message, variant: 'destructive' }); return; }
    load();
  }

  /** Marca ou desmarca um selo num produto. Erro 23505 (já existia) é ignorado. */
  async function toggleLink(p: Prod, b: BadgeRow, on: boolean) {
    const key = `${p.id}:${b.id}`;
    const { error } = on
      ? await db.from('live_product_badges').insert({ tenant_id: tenant!.id, product_id: p.id, badge_id: b.id })
      : await db.from('live_product_badges').delete().eq('product_id', p.id).eq('badge_id', b.id);
    if (error && error.code !== '23505') { toast({ title: 'Não foi possível salvar', description: error.message, variant: 'destructive' }); return; }
    setLinks((prev) => { const n = new Set(prev); if (on) n.add(key); else n.delete(key); return n; });
  }

  return (
    <div className="space-y-4">
      {/* Cartão 1: ligar selos e selo automático "Mais vendido" */}
      <Card className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="bd-on" className="text-base font-semibold">Selos dinâmicos</Label>
            <p className="text-sm text-muted-foreground mt-1">
              Crie selos com nome e cor e marque nos produtos. Dá para trocar durante a live: as vitrines abertas atualizam em poucos segundos. Até 3 selos por produto aparecem no card.
            </p>
          </div>
          <Switch id="bd-on" checked={cfg.enabled === true} disabled={loading || saving}
            onCheckedChange={(on) => saveCfg({ enabled: on, mais_vendido: cfg.mais_vendido === true })} />
        </div>
        <div className="flex items-start justify-between gap-4 border-t pt-3">
          <div>
            <Label htmlFor="bd-best" className="font-medium">Selo automático "Mais vendido"</Label>
            <p className="text-sm text-muted-foreground mt-1">Vai para os 3 produtos com mais peças vendidas em pedidos pagos da live nos últimos 7 dias (mínimo de 2 peças). Atualiza a cada minuto.</p>
          </div>
          <Switch id="bd-best" checked={cfg.mais_vendido === true} disabled={loading || saving || cfg.enabled !== true}
            onCheckedChange={(on) => saveCfg({ enabled: cfg.enabled === true, mais_vendido: on })} />
        </div>
      </Card>

      {/* Cartão 2: selos da loja (editar nome/cor, excluir, criar novo) */}
      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">Selos da loja</h3>
        {badges.length > 0 && (
          <div className="space-y-2">
            {badges.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center gap-2">
                <span className="rounded px-2 py-0.5 text-xs font-semibold" style={{ background: b.color, color: textColorFor(b.color) }}>{b.name}</span>
                <Input key={`n-${b.id}-${b.name}`} className="w-48" defaultValue={b.name} maxLength={24} aria-label={`Nome do selo ${b.name}`}
                  onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== b.name) updateBadge(b, { name: v }); }} />
                <input type="color" value={b.color} aria-label={`Cor do selo ${b.name}`} className="h-9 w-12 rounded border"
                  onChange={(e) => updateBadge(b, { color: e.target.value.toLowerCase() })} />
                <Button variant="ghost" size="icon" onClick={() => removeBadge(b)} aria-label={`Excluir ${b.name}`}><Trash2 className="w-4 h-4" /></Button>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-56"><Label htmlFor="bd-new">Novo selo</Label><Input id="bd-new" className="mt-1" placeholder="Ex.: Lançamento" maxLength={24} value={newName} onChange={(e) => setNewName(e.target.value)} /></div>
          <div><Label htmlFor="bd-color">Cor</Label><input id="bd-color" type="color" className="mt-1 block h-10 w-14 rounded border" value={newColor} onChange={(e) => setNewColor(e.target.value)} /></div>
          <Button onClick={addBadge}><Plus className="w-4 h-4 mr-1" />Adicionar</Button>
        </div>
      </Card>

      {/* Cartão 3: busca de produtos e marcação dos selos em cada um */}
      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">Selos por produto</h3>
        <p className="text-sm text-muted-foreground">As variações seguem o produto. Sem busca, lista só os produtos que já têm selo.</p>
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder="Buscar produto da live por código ou nome" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {!badges.length ? (
          <p className="text-sm text-muted-foreground">Crie um selo acima para marcar os produtos.</p>
        ) : prods.length === 0 ? (
          <p className="text-sm text-muted-foreground">{q ? 'Nenhum produto da live encontrado.' : 'Nenhum produto com selo.'}</p>
        ) : (
          <div className="divide-y">
            {prods.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-sm"><b>{p.code}</b> · {p.name}</span>
                <div className="flex flex-wrap gap-1.5">
                  {badges.map((b) => {
                    const on = links.has(`${p.id}:${b.id}`);
                    return (
                      <button key={b.id} type="button" aria-pressed={on} onClick={() => toggleLink(p, b, !on)}
                        className="rounded px-2 py-0.5 text-xs font-semibold border transition-opacity"
                        style={on ? { background: b.color, color: textColorFor(b.color), borderColor: b.color } : { opacity: 0.55, borderColor: b.color, color: b.color }}>
                        {on ? '✓ ' : ''}{b.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
