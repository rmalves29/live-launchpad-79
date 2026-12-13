/**
 * Importar produtos da Bagy para o Cartzy.
 * Passo 1: "Buscar produtos" traz TODOS os produtos da Bagy (nada é gravado) e guarda a lista neste navegador;
 * o filtro por nome/SKU e a paginação (25/50/100) funcionam na lista salva, sem falar com a Bagy.
 * Passo 2: "Importar selecionados" cria no Cartzy.
 * O SKU da Bagy vai para o SKU ERP; o código do sistema é a próxima sequência C001, C002...;
 * produtos com variação viram pai + filhos; o estoque é o disponível da Bagy (saldo menos reservado).
 */
// Quem usa: BagyIntegration (aparece com a integração ativa e com token).
// Edge Function: "bagy-import-products" com action 'preview' (lista da Bagy, por grupos de páginas) e 'import' (cria/vincula no Cartzy).
// Guarda a lista no localStorage do navegador na chave "bagy-import-cache:<tenant_id>".
import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { Download, Loader2, Search, Package, ZoomIn, X } from 'lucide-react';

/** Props: id da loja. */
interface Props {
  tenantId: string;
}

/** Produto da Bagy na lista: status 'novo' (vai criar), 'existe' (mesmo SKU já no Cartzy, vai vincular) ou 'vinculado' (já ligado). */
interface PreviewRow {
  bagy_id: number;
  codigo: string;
  nome: string;
  preco: number;
  formato: string;
  saldo: number | null;
  children_count?: number | null;
  imagem: string | null;
  status: 'novo' | 'existe' | 'vinculado';
  cartzy_id: number | null;
}

/** Resultado da importação de um produto devolvido pelo servidor. */
interface ImportResult {
  bagy_id: number;
  status: 'criado' | 'vinculado' | 'ja_vinculado' | 'erro';
  children?: number;
  error?: string;
  note?: string;
}

/** Formata número como R$. */
const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** Quantos produtos são importados por chamada ao servidor. */
const CHUNK = 8;

/** Opções de produtos por página na lista. */
const PAGE_SIZES = [25, 50, 100];
const MAX_PAGES = 300; // trava de segurança: evita laço infinito se a Bagy nunca avisar que acabou

// Lista completa guardada no navegador (localStorage): permite filtrar na hora, sem falar com a Bagy.
// "Buscar produtos" sempre refaz do zero e sobrescreve. Foto só vai para o cache se o link for curto.
type CacheEntry = { key: string; at: number; rows: PreviewRow[] };
const cacheKey = (tenantId: string) => `bagy-import-cache:${tenantId}`;
/** Lê a lista salva no navegador (ou null se não existe ou está corrompida). */
function readCache(tenantId: string): CacheEntry | null {
  try { const raw = localStorage.getItem(cacheKey(tenantId)); return raw ? (JSON.parse(raw) as CacheEntry) : null; } catch { return null; }
}
/** Salva a lista no navegador; fotos com link longo (> 160 caracteres) não são guardadas para economizar espaço. */
function writeCache(tenantId: string, entry: CacheEntry) {
  try {
    const slim = entry.rows.map((r) => ({ ...r, imagem: r.imagem && r.imagem.length <= 160 ? r.imagem : null }));
    localStorage.setItem(cacheKey(tenantId), JSON.stringify({ ...entry, rows: slim }));
  } catch { /* sem espaço ou sem armazenamento: a lista só vale nesta visita */ }
}
/** Texto sem acentos e em minúsculas, para o filtro. */
const norm = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Chama a Edge Function bagy-import-products e lança erro se o servidor devolver erro. */
async function call(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('bagy-import-products', { body });
  if (error) throw new Error(error.message || 'Falha ao falar com o servidor');
  if ((data as any)?.error) throw new Error((data as any).error);
  return data as any;
}

// ===== Seção: Componente =====
/** Painel de importação: buscar tudo da Bagy, filtrar/paginar no navegador, marcar e importar. */
export default function BagyProductsImportPanel({ tenantId }: Props) {
  const [search, setSearch] = useState('');
  const [saleType, setSaleType] = useState<'BAZAR' | 'LIVE' | 'AMBOS'>('AMBOS');
  const [onlyStock, setOnlyStock] = useState(true);
  const [zoom, setZoom] = useState<{ src: string; top: number; left: number } | null>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [debug, setDebug] = useState<any>(null);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(0);
  const cancelRef = useRef(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<Record<number, ImportResult>>({});

  const listKey = `${onlyStock}`;

    // ===== Seção: Carregar lista (cache do navegador ou Bagy) =====
  // lista salva de uma visita anterior (mesmo filtro de estoque)
  useEffect(() => {
    const c = readCache(tenantId);
    if (c && c.key === listKey && c.rows.length) { setRows(c.rows); setSavedAt(c.at); } else { setRows([]); setSavedAt(null); }
    setPage(0); setSelected(new Set()); setResults({}); setDebug(null); setSearched(false);
  }, [tenantId, listKey]);

  // Traz TODOS os produtos da Bagy (página por página, até acabar) e guarda a lista no navegador.
  async function load() {
    setLoading(true);
    setLoaded(0);
    cancelRef.current = false;
    const map = new Map<number, PreviewRow>();
    let finished = false;
    let firstDebug: any = null;
    try {
      const fetchPart = async (pg: number) => {
        const data = await call({ tenant_id: tenantId, action: 'preview', page: pg, search: '', only_stock: onlyStock, bulk: true });
        for (const r of data.rows as PreviewRow[]) map.set(r.bagy_id, r);
        if (!firstDebug && data.debug) firstDebug = data.debug;
        setLoaded(map.size);
        return data;
      };

      // 1ª chamada: já traz um grupo de páginas e diz quantas existem no total
      let data = await fetchPart(1);
      if (!data.has_more) {
        finished = true;
      } else if (data.last_page) {
        // sabendo o total, os demais grupos de páginas são pedidos em paralelo (2 por vez, para não sobrecarregar a Bagy)
        const step = data.pages_per_call || 5;
        const starts: number[] = [];
        for (let s = data.next_page; s <= data.last_page; s += step) starts.push(s);
        let idx = 0;
        const worker = async () => {
          while (!cancelRef.current && idx < starts.length) await fetchPart(starts[idx++]);
        };
        await Promise.all([worker(), worker()]);
        finished = !cancelRef.current;
      } else {
        // a Bagy não informou o total: segue uma chamada por vez, até acabar
        let pg = data.next_page || 2;
        for (let i = 0; i < MAX_PAGES && !cancelRef.current; i++) {
          data = await fetchPart(pg);
          if (!data.has_more) { finished = true; break; }
          pg = data.next_page || pg + 1;
        }
      }
      const list = Array.from(map.values());
      setDebug(firstDebug);
      setSearched(true);
      if (!finished) {
        toast.message(`Carregamento interrompido: ${list.length} produtos (lista parcial, não foi salva).`);
        setRows(list);
        setSavedAt(null);
      } else {
        const at = Date.now();
        setRows(list);
        setSavedAt(at);
        writeCache(tenantId, { key: listKey, at, rows: list });
        toast.success(`${list.length} produtos carregados da Bagy e salvos neste navegador.`);
      }
      setPage(0);
      setSelected(new Set());
      setResults({});
    } catch (e: any) {
      toast.error(e?.message || 'Erro ao buscar produtos da Bagy');
    } finally {
      setLoading(false);
    }
  }

    // ===== Seção: Filtro, paginação e seleção =====
  // filtro instantâneo (em qualquer parte do nome ou do SKU), sem chamar a Bagy
  const filtered = useMemo(() => {
    const words = norm(search).split(/\s+/).filter(Boolean);
    if (!words.length) return rows;
    return rows.filter((r) => { const t = `${norm(r.nome)} ${norm(r.codigo)}`; return words.every((w) => t.includes(w)); });
  }, [rows, search]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pages - 1);
  const pageRows = filtered.slice(safePage * pageSize, safePage * pageSize + pageSize);
  useEffect(() => { setPage(0); }, [search, pageSize]);

    // Itens da página que ainda podem ser importados (não vinculados e sem sucesso nesta sessão)
  const importable = pageRows.filter((r) => r.status !== 'vinculado' && results[r.bagy_id]?.status !== 'criado' && results[r.bagy_id]?.status !== 'vinculado');
  const toggle = (id: number) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allSelected = importable.length > 0 && importable.every((r) => selected.has(r.bagy_id));

    // ===== Seção: Importação =====
    /**
     * Importa os selecionados em lotes de CHUNK (8): para cada lote chama o servidor, guarda o resultado de cada produto,
     * marca os criados/vinculados como 'vinculado' na lista (e no cache) e atualiza a barra de progresso.
     */
  async function runImport() {
    const ids = rows.filter((r) => selected.has(r.bagy_id) && r.status !== 'vinculado').map((r) => r.bagy_id);
    if (!ids.length) return;
    setImporting(true);
    setProgress({ done: 0, total: ids.length });
    let created = 0, linked = 0, failed = 0;
    try {
      for (let i = 0; i < ids.length; i += CHUNK) {
        const part = ids.slice(i, i + CHUNK);
        const data = await call({ tenant_id: tenantId, action: 'import', bagy_ids: part, sale_type: saleType });
        const map: Record<number, ImportResult> = {};
        for (const r of data.results as ImportResult[]) {
          map[r.bagy_id] = r;
          if (r.status === 'criado') created++; else if (r.status === 'vinculado' || r.status === 'ja_vinculado') linked++; else failed++;
        }
        setResults((prev) => ({ ...prev, ...map }));
        const doneIds = new Set((data.results as ImportResult[]).filter((r) => r.status === 'criado' || r.status === 'vinculado' || r.status === 'ja_vinculado').map((r) => r.bagy_id));
        if (doneIds.size) {
          setRows((prev) => {
            const next = prev.map((r) => (doneIds.has(r.bagy_id) ? { ...r, status: 'vinculado' as const } : r));
            if (savedAt) writeCache(tenantId, { key: listKey, at: savedAt, rows: next });
            return next;
          });
        }
        setProgress({ done: Math.min(i + CHUNK, ids.length), total: ids.length });
      }
      setSelected(new Set());
      toast.success(`Importação concluída: ${created} criado(s), ${linked} vinculado(s)${failed ? `, ${failed} com erro` : ''}.`);
    } catch (e: any) {
      toast.error(e?.message || 'Erro na importação. O que já foi importado foi mantido.');
    } finally {
      setImporting(false);
      setTimeout(() => setProgress(null), 1500);
    }
  }

    // ===== Seção: Tela =====
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Download className="h-5 w-5" />
          Importar produtos da Bagy
        </CardTitle>
        <CardDescription>
          Traz produtos da Bagy para o Cartzy. Nada é alterado na Bagy. O SKU da Bagy vai para o SKU ERP e o Cartzy cria o próprio código (C001, C002...).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
                {/* Filtro por nome/SKU e tipo de venda no Cartzy */}
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="bagy_imp_search">Filtrar por nome ou SKU</Label>
            <div className="relative">
              <Input id="bagy_imp_search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={rows.length ? 'Ex.: brinco ou BR-001' : 'Busque os produtos primeiro'} disabled={rows.length === 0} className="pr-9" />
              {search && (
                <button type="button" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground" aria-label="Limpar filtro"><X className="h-4 w-4" /></button>
              )}
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="bagy_imp_sale">Vender no Cartzy como</Label>
            <select id="bagy_imp_sale" className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={saleType} onChange={(e) => setSaleType(e.target.value as any)}>
              <option value="AMBOS">Bazar e Live</option>
              <option value="BAZAR">Só bazar</option>
              <option value="LIVE">Só live</option>
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <Checkbox checked={onlyStock} onCheckedChange={(v) => setOnlyStock(v === true)} aria-label="Só produtos com estoque" />
          Só produtos com estoque
          <span className="text-xs text-muted-foreground">(desmarque para ver todos os produtos ativos)</span>
        </label>

                {/* Botões: buscar na Bagy, parar e importar selecionados */}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => load()} disabled={loading || importing} variant="outline">
            {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Search className="h-4 w-4 mr-2" />}
            {loading ? `Carregando… ${loaded} produtos` : rows.length ? 'Buscar de novo na Bagy' : 'Buscar produtos'}
          </Button>
          {loading && <Button variant="ghost" onClick={() => { cancelRef.current = true; }}>Parar</Button>}
          {rows.length > 0 && (
            <Button onClick={runImport} disabled={importing || selected.size === 0}>
              {importing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
              Importar selecionados ({selected.size})
            </Button>
          )}
        </div>

        {savedAt && !loading && (
          <p className="text-xs text-muted-foreground">
            Lista salva neste navegador em {new Date(savedAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · {rows.length} produtos{search ? ` (${filtered.length} no filtro)` : ''}. Clique em <b>Buscar de novo na Bagy</b> para refazer a lista do zero.
          </p>
        )}

        {progress && (
          <div className="space-y-1">
            <div className="h-2 w-full rounded bg-muted overflow-hidden">
              <div className="h-full bg-primary transition-all" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">Importando {progress.done} de {progress.total}…</p>
          </div>
        )}

                {/* Aviso de produtos sem SKU (com dados técnicos para o suporte) */}
        {debug && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
            <p><strong>{debug.sem_sku} produto(s) vieram sem SKU da Bagy.</strong> Se isso não é esperado, mande este texto para o suporte:</p>
            <pre className="whitespace-pre-wrap break-all">{JSON.stringify(debug, null, 1)}</pre>
          </div>
        )}

        {searched && !loading && rows.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Nenhum produto encontrado.{onlyStock ? ' Desmarque "Só produtos com estoque" para ver todos os ativos.' : ''}
          </p>
        )}

        {rows.length > 0 && filtered.length === 0 && (
          <p className="p-4 text-center text-sm text-muted-foreground">Nenhum produto da lista combina com "{search}".</p>
        )}

                {/* Lista de produtos da página atual (foto com zoom ao passar o mouse, preço, estoque, situação) */}
        {filtered.length > 0 && (
          <div className="rounded-lg border">
            <div className="flex items-center gap-3 border-b bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <Checkbox
                checked={allSelected}
                onCheckedChange={(v) => setSelected((prev) => { const n = new Set(prev); importable.forEach((r) => (v === true ? n.add(r.bagy_id) : n.delete(r.bagy_id))); return n; })}
                aria-label="Marcar todos os importáveis desta página"
                disabled={importable.length === 0 || importing}
              />
              <span className="flex-1">Produto (SKU da Bagy)</span>
              <span className="w-20 text-right">Preço</span>
              <span className="w-16 text-right">Estoque</span>
              <span className="w-28 text-right">Situação</span>
            </div>
            <ul className="divide-y max-h-[520px] overflow-auto">
              {pageRows.map((r) => {
                const res = results[r.bagy_id];
                const done = res?.status === 'criado' || res?.status === 'vinculado' || res?.status === 'ja_vinculado';
                const disabled = r.status === 'vinculado' || done || importing;
                return (
                  <li key={r.bagy_id} className="flex items-center gap-3 px-3 py-2">
                    <Checkbox checked={selected.has(r.bagy_id)} onCheckedChange={() => toggle(r.bagy_id)} disabled={disabled} aria-label={`Selecionar ${r.nome}`} />
                    <div
                      className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md border bg-white"
                      onMouseEnter={(e) => {
                        if (!r.imagem) return;
                        const b = e.currentTarget.getBoundingClientRect();
                        const size = 300;
                        setZoom({ src: r.imagem, left: Math.min(b.right + 8, window.innerWidth - size - 8), top: Math.max(8, Math.min(b.top - 20, window.innerHeight - size - 8)) });
                      }}
                      onMouseLeave={() => setZoom(null)}
                    >
                      {r.imagem ? (
                        <>
                          <img src={r.imagem} alt="" loading="lazy" className="h-full w-full object-contain" />
                          <span className="absolute bottom-0 right-0 rounded-tl bg-black/60 p-0.5 text-white"><ZoomIn className="h-3 w-3" /></span>
                        </>
                      ) : (
                        <div className="grid h-full w-full place-items-center bg-muted"><Package className="h-5 w-5 text-muted-foreground" /></div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{r.nome}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        <span className="font-mono">{r.codigo}</span>
                        {r.formato === 'V' && <span className="ml-2 text-primary">com variações{r.children_count ? ` (${r.children_count})` : ''}</span>}
                        {res?.children ? <span className="ml-2">· {res.children} variação(ões) criada(s)</span> : null}
                        {res?.note ? <span className="ml-2 text-amber-700">· {res.note}</span> : null}
                        {res?.status === 'erro' ? <span className="ml-2 text-destructive">· {res.error}</span> : null}
                      </p>
                    </div>
                    <span className="w-20 text-right text-sm tabular-nums">{money(r.preco)}</span>
                    <span className="w-16 text-right text-sm tabular-nums">{r.saldo ?? '—'}</span>
                    <span className="w-28 text-right">
                      {res?.status === 'criado' ? <Badge className="bg-emerald-600 hover:bg-emerald-600">Criado</Badge>
                        : res?.status === 'vinculado' ? <Badge className="bg-emerald-600 hover:bg-emerald-600">Vinculado</Badge>
                        : res?.status === 'erro' ? <Badge variant="destructive">Erro</Badge>
                        : r.status === 'vinculado' ? <Badge variant="secondary">Já no Cartzy</Badge>
                        : r.status === 'existe' ? <Badge className="bg-amber-500 hover:bg-amber-500">Vincular</Badge>
                        : <Badge variant="outline">Novo</Badge>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {zoom && (
          <div className="pointer-events-none fixed z-[100] rounded-lg border bg-white p-1 shadow-xl" style={{ top: zoom.top, left: zoom.left, width: 300, height: 300 }}>
            <img src={zoom.src} alt="" className="h-full w-full object-contain" />
          </div>
        )}

                {/* Paginação */}
        {filtered.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <label className="flex items-center gap-1.5">
              Por página
              <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="h-8 rounded-md border bg-background px-2 text-sm text-foreground" aria-label="Produtos por página">
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Anterior</Button>
              <span>Página {safePage + 1} de {pages}</span>
              <Button size="sm" variant="outline" disabled={safePage + 1 >= pages} onClick={() => setPage(safePage + 1)}>Próxima</Button>
            </div>
          </div>
        )}

        {rows.length > 0 && (
          <p className="text-xs text-muted-foreground">
            "Novo" cria o produto no Cartzy. "Vincular" liga um produto que já existe no Cartzy (mesmo SKU) ao da Bagy, sem mudar nada nele. Produto com várias variações vira um produto pai (oculto para venda) e um produto filho por variação. O estoque é o disponível da Bagy (saldo menos reservado).
          </p>
        )}
      </CardContent>
    </Card>
  );
}
