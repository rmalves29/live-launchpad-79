// Loja da Live > Kits: kit com escolha das peças ("3 peças por R$ 49,90"). A loja cria o kit e escolhe os modelos
// (produto pai ou avulso; variações seguem). O preço é aplicado no servidor a cada grupo completo de peças elegíveis.
// Usada na aba "Kits" da tela Loja da Live (./Index.tsx). Banco: `live_kits` (o kit: nome, nº de peças, valor,
// ativo, "todos os produtos") e `live_kit_products` (quais modelos entram no kit); liga/desliga em
// live_shop_settings.features.kits via hook useLiveFeatures. Quem aplica o preço do kit no carrinho é a função `live-shop`.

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

/** Linha da tabela `live_kits`. */
type KitRow = { id: string; name: string; pieces: number; price: number; is_active: boolean; sort: number; all_products?: boolean };
/** Produto resumido (id, código, nome) usado na busca e nas etiquetas de modelos. */
type Prod = { id: number; code: string; name: string };

const db = supabase as any; // tabelas novas ainda fora dos tipos gerados
/** Formata número como moeda brasileira (R$). */
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** Limpa o texto da busca: tira caracteres que quebrariam o filtro `.or()` do Supabase (%, vírgula, parênteses, aspas, barra). */
const clean = (t: string) => t.replace(/[%,()"\\]/g, '').trim();

// ===== Seção: Componente =====
/** Gerenciador de kits: liga/desliga a função, lista/edita/exclui kits, cria kit novo e escolhe os modelos de cada kit. */
export function KitsManager() {
  const { tenant } = useTenant();
  const { features, loading, setFeature } = useLiveFeatures();
  const on = (features as any).kits?.enabled === true;
  const [saving, setSaving] = useState(false);
  const [kits, setKits] = useState<KitRow[]>([]);
  const [links, setLinks] = useState<Map<string, Set<number>>>(new Map());
  const [names, setNames] = useState<Map<number, Prod>>(new Map());
  const [form, setForm] = useState({ name: '', pieces: '3', price: '' });
  const [editing, setEditing] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Prod[]>([]);

  /** Carrega os kits, os vínculos kit→produto e o nome/código dos produtos vinculados. */
  const load = useCallback(async () => {
    if (!tenant?.id) return;
    const [{ data: k, error }, { data: l }] = await Promise.all([
      db.from('live_kits').select('*').eq('tenant_id', tenant.id).order('sort').order('created_at'),
      db.from('live_kit_products').select('kit_id, product_id').eq('tenant_id', tenant.id).limit(5000),
    ]);
    if (error) { toast({ title: 'Não foi possível carregar os kits', description: error.message, variant: 'destructive' }); return; }
    setKits((k || []).map((x: any) => ({ ...x, price: Number(x.price) })));
    // Monta o mapa kit_id -> conjunto de product_id
    const m = new Map<string, Set<number>>();
    for (const x of l || []) { const s = m.get(x.kit_id) || new Set<number>(); s.add(Number(x.product_id)); m.set(x.kit_id, s); }
    setLinks(m);
    // Busca nome/código só dos produtos vinculados
    // ATENÇÃO: só os 500 primeiros ids têm nome buscado; além disso a etiqueta mostra só "#id".
    const ids = Array.from(new Set((l || []).map((x: any) => Number(x.product_id))));
    if (ids.length) {
      const { data: ps } = await db.from('products').select('id, code, name').eq('tenant_id', tenant.id).in('id', ids.slice(0, 500));
      setNames(new Map((ps || []).map((p: any) => [Number(p.id), p])));
    }
  }, [tenant?.id]);

  useEffect(() => { load(); }, [load]);

  // Busca de produtos para adicionar ao kit (espera 250 ms depois da digitação). Só produtos pai/avulsos ativos de LIVE/AMBOS.
  useEffect(() => {
    const t = clean(q);
    if (!t || !tenant?.id) { setFound([]); return; }
    const h = setTimeout(async () => {
      const { data } = await db.from('products').select('id, code, name').eq('tenant_id', tenant.id).eq('is_active', true).is('parent_product_id', null)
        .in('sale_type', ['LIVE', 'AMBOS']).or(`code.ilike.%${t}%,name.ilike.%${t}%`).order('code').limit(30);
      setFound(data || []);
    }, 250);
    return () => clearTimeout(h);
  }, [q, tenant?.id]);

  /** Liga/desliga a função "Kits" na vitrine (live_shop_settings.features.kits.enabled). */
  async function toggleFeature(next: boolean) {
    setSaving(true);
    try {
      await setFeature('kits' as any, { enabled: next } as any);
      toast({ title: next ? 'Kits ligados' : 'Kits desligados' });
    } catch (e: any) {
      toast({ title: 'Não foi possível salvar', description: e?.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  /** Cria um kit novo após validar nome, nº de peças (2 a 20) e valor (> 0); já abre a escolha de modelos dele. */
  async function addKit() {
    const name = form.name.trim().slice(0, 60);
    const pieces = Math.floor(Number(form.pieces));
    const price = Math.round(Number(String(form.price).replace(',', '.')) * 100) / 100;
    if (!name) { toast({ title: 'Dê um nome ao kit', variant: 'destructive' }); return; }
    if (!(pieces >= 2 && pieces <= 20)) { toast({ title: 'O kit precisa ter de 2 a 20 peças', variant: 'destructive' }); return; }
    if (!(price > 0)) { toast({ title: 'Informe o valor do kit', variant: 'destructive' }); return; }
    // Grava o kit e abre a edição de modelos do kit recém-criado
    const { data, error } = await db.from('live_kits').insert({ tenant_id: tenant!.id, name, pieces, price, sort: kits.length }).select('id').single();
    if (error) { toast({ title: 'Não foi possível salvar', description: error.message, variant: 'destructive' }); return; }
    setForm({ name: '', pieces: '3', price: '' });
    setEditing(data?.id || null);
    load();
  }

  /** Atualiza campos de um kit no banco e na lista da tela (usado ao sair dos campos e nos interruptores). */
  async function updateKit(k: KitRow, patch: Partial<KitRow>) {
    const { error } = await db.from('live_kits').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', k.id);
    if (error) { toast({ title: 'Não foi possível salvar', description: error.message, variant: 'destructive' }); return; }
    setKits((prev) => prev.map((x) => (x.id === k.id ? { ...x, ...patch } : x)));
  }

  /** Exclui um kit depois de confirmar (pedidos já feitos não mudam). */
  async function removeKit(k: KitRow) {
    if (!window.confirm(`Excluir o kit "${k.name}"? Pedidos já feitos não mudam.`)) return;
    const { error } = await db.from('live_kits').delete().eq('id', k.id);
    if (error) { toast({ title: 'Não foi possível excluir', description: error.message, variant: 'destructive' }); return; }
    if (editing === k.id) setEditing(null);
    load();
  }

  /** Adiciona ou tira um modelo do kit em `live_kit_products` (erro 23505 = já estava vinculado, é ignorado). */
  async function toggleModel(k: KitRow, p: Prod, add: boolean) {
    const { error } = add
      ? await db.from('live_kit_products').insert({ tenant_id: tenant!.id, kit_id: k.id, product_id: p.id })
      : await db.from('live_kit_products').delete().eq('kit_id', k.id).eq('product_id', p.id);
    if (error && error.code !== '23505') { toast({ title: 'Não foi possível salvar', description: error.message, variant: 'destructive' }); return; }
    setLinks((prev) => { const m = new Map(prev); const s = new Set(m.get(k.id) || []); if (add) s.add(p.id); else s.delete(p.id); m.set(k.id, s); return m; });
    setNames((prev) => new Map(prev).set(p.id, p));
  }

  // Kit que está aberto para escolher modelos e os ids dos modelos dele
  const current = kits.find((k) => k.id === editing) || null;
  const currentIds = current ? links.get(current.id) || new Set<number>() : new Set<number>();

  return (
    <div className="space-y-4">
      {/* Card: liga/desliga a função de kits */}
      <Card className="p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="kt-on" className="text-base font-semibold">Kit com escolha das peças</Label>
            <p className="text-sm text-muted-foreground mt-1">
              Ex.: "3 peças por R$ 49,90". Na vitrine a cliente monta o kit escolhendo os modelos (pode repetir). O preço vale para cada grupo completo de peças
              do kit no carrinho, mesmo que ela adicione pelo card normal; o que sobrar sai pelo preço normal. Cada modelo usa o próprio estoque.
            </p>
          </div>
          <Switch id="kt-on" checked={on} disabled={loading || saving} onCheckedChange={toggleFeature} />
        </div>
      </Card>

      {/* Card: lista de kits (edição inline) + formulário de novo kit */}
      <Card className="p-4 space-y-3">
        <h3 className="font-semibold">Kits</h3>
        {kits.length > 0 && (
          <div className="divide-y">
            {kits.map((k) => (
              <div key={k.id} className="flex flex-wrap items-center gap-2 py-2">
                <Input key={`n-${k.id}-${k.name}`} className="w-48" defaultValue={k.name} maxLength={60} aria-label="Nome do kit"
                  onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== k.name) updateKit(k, { name: v }); }} />
                <Input key={`p-${k.id}-${k.pieces}`} className="w-20" type="number" min={2} max={20} defaultValue={k.pieces} aria-label="Peças"
                  onBlur={(e) => { const v = Math.floor(Number(e.target.value)); if (v >= 2 && v <= 20 && v !== k.pieces) updateKit(k, { pieces: v }); }} />
                <span className="text-sm text-muted-foreground">peças por</span>
                <Input key={`v-${k.id}-${k.price}`} className="w-28" type="number" min={0} step="0.01" defaultValue={k.price} aria-label="Valor do kit"
                  onBlur={(e) => { const v = Math.round(Number(e.target.value) * 100) / 100; if (v > 0 && v !== k.price) updateKit(k, { price: v }); }} />
                <span className="text-sm text-muted-foreground">{k.all_products ? 'todos os produtos' : `${links.get(k.id)?.size || 0} modelos`}</span>
                <Switch checked={k.is_active} onCheckedChange={(v) => updateKit(k, { is_active: v })} aria-label={`Ativar ${k.name}`} />
                <Button variant={editing === k.id ? 'default' : 'outline'} size="sm" onClick={() => setEditing(editing === k.id ? null : k.id)}>Modelos</Button>
                <Button variant="ghost" size="icon" onClick={() => removeKit(k)} aria-label={`Excluir ${k.name}`}><Trash2 className="w-4 h-4" /></Button>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-56"><Label htmlFor="kt-name">Novo kit</Label><Input id="kt-name" className="mt-1" placeholder="Ex.: Kit 3 brincos" maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div className="w-20"><Label htmlFor="kt-pc">Peças</Label><Input id="kt-pc" className="mt-1" type="number" min={2} max={20} value={form.pieces} onChange={(e) => setForm({ ...form, pieces: e.target.value })} /></div>
          <div className="w-32"><Label htmlFor="kt-pr">Valor (R$)</Label><Input id="kt-pr" className="mt-1" type="number" min={0} step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></div>
          <Button onClick={addKit}><Plus className="w-4 h-4 mr-1" />Criar kit</Button>
        </div>
      </Card>

      {/* Card: modelos do kit selecionado (etiquetas removíveis + busca para adicionar) */}
      {current && (
        <Card className="p-4 space-y-3">
          <h3 className="font-semibold">Modelos do kit "{current.name}" · {current.pieces} peças por {brl(current.price)}</h3>
          <label className="flex items-start gap-3 text-sm">
            <Switch checked={current.all_products === true} onCheckedChange={(v) => updateKit(current, { all_products: v })} aria-label="Todos os produtos da live" />
            <span><span className="font-medium">Todos os produtos da live</span><br />
              <span className="text-xs text-muted-foreground">Qualquer produto da live entra no kit, inclusive os cadastrados depois. Desligue para escolher os modelos um a um.</span></span>
          </label>
          {current.all_products ? null : currentIds.size > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {Array.from(currentIds).map((id) => {
                const p = names.get(id) || { id, code: `#${id}`, name: '' };
                return (
                  <button key={id} type="button" className="rounded-full border px-2.5 py-0.5 text-xs hover:bg-muted" onClick={() => toggleModel(current, p, false)} aria-label={`Tirar ${p.code} do kit`}>
                    <b>{p.code}</b> {p.name} ×
                  </button>
                );
              })}
            </div>
          ) : <p className="text-sm text-muted-foreground">Nenhum modelo ainda. Busque abaixo e adicione.</p>}
          {!current.all_products && (<>
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Buscar produto da live por código ou nome" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {found.length > 0 && (
            <div className="divide-y">
              {found.map((p) => {
                const inKit = currentIds.has(p.id);
                return (
                  <div key={p.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="text-sm"><b>{p.code}</b> · {p.name}</span>
                    <Button size="sm" variant={inKit ? 'outline' : 'default'} onClick={() => toggleModel(current, p, !inKit)}>{inKit ? 'Tirar' : 'Adicionar'}</Button>
                  </div>
                );
              })}
            </div>
          )}
          </>)}
          <p className="text-xs text-muted-foreground">As variações do modelo entram junto. Só aparecem na vitrine os modelos que estão na live e com estoque.</p>
        </Card>
      )}
    </div>
  );
}
