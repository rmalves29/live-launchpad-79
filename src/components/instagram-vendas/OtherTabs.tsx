/**
 * OtherTabs — três abas do painel Vendas pelo Instagram num arquivo só:
 *   PostsTab    — escolher reels/posts/stories da conta para "vender" (cliente comenta o código e ganha sacola);
 *   BagsTab     — sacolas das clientes (abertas, sem WhatsApp, aguardando pagamento, pagas, expiradas) e envio do link;
 *   SettingsTab — prazo para mandar o link, reserva das peças, perfis ignorados e modelo da mensagem de pagamento.
 *
 * Quem usa: painel src/pages/instagram/Index.tsx (dados do useInstagramVendas).
 * Banco: instagram_sale_posts (insert/update/delete), instagram_sales_settings (upsert).
 * Edge Function: "instagram-sales-processor" com actions 'list_media' (publicações da conta) e 'send_now' (link de uma sacola).
 */
import { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Clock, ImagePlus, MessageCircle, Search, Send, Trash2, Wallet } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import type { IgData } from './useInstagramVendas';
import type { Bag, SalePost, Settings } from './data';
import { BAG_STATUS, dt, money, summarize } from './data';

/** Cliente do Supabase sem tipagem (tabelas do Instagram não estão nos tipos gerados). */
const db = supabase as any;

/* ---------------- Posts que vendem ---------------- */
/** Tipos de publicação e textos de ajuda/vazio de cada um. */
type MediaKind = 'reels' | 'posts' | 'stories';
const KINDS: Array<{ key: MediaKind; label: string; hint: string; empty: string }> = [
  { key: 'reels', label: 'Reels', hint: 'A cliente comenta o código no reels.', empty: 'Nenhum reels encontrado na conta conectada.' },
  { key: 'posts', label: 'Posts', hint: 'Fotos e carrosséis. A cliente comenta o código no post.', empty: 'Nenhum post de foto encontrado na conta conectada.' },
  { key: 'stories', label: 'Stories', hint: 'Só aparecem os stories no ar agora (somem em 24h). A cliente responde o story com o código e a resposta chega pelo Direct.', empty: 'Nenhum story no ar agora.' },
];

/** Publicação da conta do Instagram como vem do servidor (list_media). */
type IgMedia = { id: string; caption: string | null; image: string | null; is_video: boolean; permalink: string | null; timestamp: string | null; comments_count: number | null };

/** Transforma "c001, c002 c003" em ["C001","C002","C003"]. */
function parseCodes(v: string) {
  return v.split(/[,\s]+/).map((c) => c.trim().toUpperCase()).filter(Boolean);
}

/**
 * Cartão de uma publicação: foto, legenda, campo de códigos aceitos e botões Vender/Salvar/Pausar.
 * Grava em instagram_sale_posts (cria a linha na primeira vez; código vazio = aceita todos).
 */
function MediaCard({ m, kind, existing, tenantId, onSaved }: { m: IgMedia; kind: MediaKind; existing?: SalePost; tenantId: string; onSaved: () => void }) {
  const [codes, setCodes] = useState((existing?.accepted_codes || []).join(', '));
  const [saving, setSaving] = useState(false);
  const active = !!existing?.is_active;

  const save = async (activate: boolean) => {
    setSaving(true);
    const list = parseCodes(codes);
    const payload = { accepted_codes: list.length ? list : null, is_active: activate, media_kind: kind };
    const { error } = existing
      ? await db.from('instagram_sale_posts').update(payload).eq('id', existing.id)
      : await db.from('instagram_sale_posts').insert({ tenant_id: tenantId, media_id: m.id, title: m.caption ? m.caption.split('\n')[0].slice(0, 80) : null, ...payload });
    setSaving(false);
    if (error) return toast.error('Não salvou: ' + error.message);
    toast.success(activate ? 'Post vendendo' : 'Post pausado');
    onSaved();
  };

  return (
    <Card className={`overflow-hidden ${active ? 'ring-2 ring-pink-500' : ''}`}>
      <a href={m.permalink || undefined} target="_blank" rel="noreferrer" className="block relative aspect-square bg-muted">
        {m.image ? <img src={m.image} alt="" className="h-full w-full object-cover" loading="lazy" /> : <div className="h-full w-full flex items-center justify-center text-xs text-muted-foreground">sem imagem</div>}
        {m.is_video && <span className="absolute top-2 left-2 text-[10px] rounded bg-black/60 text-white px-1.5 py-0.5">Vídeo</span>}
        {active && <span className="absolute top-2 right-2 text-[10px] rounded bg-pink-600 text-white px-1.5 py-0.5">Vendendo</span>}
      </a>
      <CardContent className="pt-3 space-y-2">
        <div className="text-xs text-muted-foreground line-clamp-2 min-h-[2rem]">{m.caption || 'Sem legenda'}</div>
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>{m.timestamp ? dt(m.timestamp) : ''}</span>
          {m.comments_count != null && <span className="flex items-center gap-1"><MessageCircle className="h-3 w-3" /> {m.comments_count}</span>}
        </div>
        <Input placeholder="Códigos: C001, C002 (vazio = todos)" value={codes} onChange={(e) => setCodes(e.target.value)} className="h-8 text-xs" />
        {active ? (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" className="flex-1" disabled={saving} onClick={() => save(true)}>Salvar códigos</Button>
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => save(false)}>Pausar</Button>
          </div>
        ) : (
          <Button size="sm" className="w-full" disabled={saving} onClick={() => save(true)}>Vender neste post</Button>
        )}
      </CardContent>
    </Card>
  );
}

/** Aba Posts: galeria das publicações (5 por vez, com "Ver mais") e lista dos posts liberados com seus números. */
export function PostsTab({ data, tenantId }: { data: IgData; tenantId: string }) {
  const { posts, comments, productsByCode } = data;
  const [kind, setKind] = useState<MediaKind>('reels');
  const [media, setMedia] = useState<IgMedia[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

    /** Busca publicações do tipo escolhido no servidor; com "after" continua a página seguinte sem repetir. */
  const load = async (k: MediaKind, after?: string | null) => {
    setLoading(true);
    setLoadError(null);
    if (!after) setMedia([]);
    const { data: r, error } = await supabase.functions.invoke('instagram-sales-processor', { body: { action: 'list_media', tenant_id: tenantId, kind: k, limit: 5, after: after || undefined } });
    setLoading(false);
    if (error || r?.error) { setLoadError(r?.error || 'Não consegui buscar suas publicações no Instagram'); return; }
    setMedia((prev) => {
      if (!after) return r.items || [];
      const seen = new Set(prev.map((m) => m.id));
      return [...prev, ...(r.items || []).filter((m: IgMedia) => !seen.has(m.id))];
    });
    setNext(r.next || null);
  };
  useEffect(() => { load(kind); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [tenantId, kind]);

    // Post já liberado por media_id; ligar/desligar e tirar da lista mexem direto em instagram_sale_posts
  const byMedia = useMemo(() => new Map(posts.map((p) => [p.media_id, p])), [posts]);
  const toggle = async (p: SalePost) => { await db.from('instagram_sale_posts').update({ is_active: !p.is_active }).eq('id', p.id); data.reload(); };
  const remove = async (p: SalePost) => { if (confirm('Tirar este post da lista de posts que vendem?')) { await db.from('instagram_sale_posts').delete().eq('id', p.id); data.reload(); } };

  return (
    <div className="space-y-4">
            {/* Galeria de publicações da conta (reels, posts, stories) */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2"><ImagePlus className="h-4 w-4 text-pink-600" /> Suas publicações no Instagram</CardTitle>
          <CardDescription>Escolha a publicação, digite os códigos dos produtos e clique em "Vender neste post". Quem mandar esses códigos ganha a sacola.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {KINDS.map((k) => (
              <Button key={k.key} size="sm" variant={kind === k.key ? 'default' : 'outline'} onClick={() => setKind(k.key)}>{k.label}</Button>
            ))}
          </div>
          <div className="text-xs text-muted-foreground">{KINDS.find((k) => k.key === kind)?.hint}</div>
          {loadError ? (
            <div className="text-sm text-red-600 flex items-center justify-between gap-2">{loadError}<Button size="sm" variant="outline" onClick={() => load(kind)}>Tentar de novo</Button></div>
          ) : media.length === 0 && loading ? (
            <div className="text-sm text-muted-foreground py-8 text-center">Buscando no Instagram…</div>
          ) : media.length === 0 ? (
            <div className="text-sm text-muted-foreground py-8 text-center">{KINDS.find((k) => k.key === kind)?.empty}</div>
          ) : (
            <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
              {media.map((m) => <MediaCard key={m.id + (byMedia.get(m.id)?.id || '')} m={m} kind={kind} existing={byMedia.get(m.id)} tenantId={tenantId} onSaved={data.reload} />)}
            </div>
          )}
          {next && !loadError && (
            <div className="text-center"><Button variant="outline" disabled={loading} onClick={() => load(kind, next)}>{loading ? 'Carregando…' : 'Ver mais'}</Button></div>
          )}
        </CardContent>
      </Card>

            {/* Posts liberados com comentários, peças, faturado e prazo */}
      <div className="text-sm font-semibold pt-2">Posts liberados</div>
      {posts.length === 0 ? (
        <Card className="border-dashed"><CardContent className="py-12 text-center text-sm text-muted-foreground">Nenhum post liberado ainda.</CardContent></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {posts.map((p) => {
            const s = summarize(comments.filter((c) => !c.is_live && c.media_id === p.media_id), productsByCode);
            const expired = p.ends_at && new Date(p.ends_at) < new Date();
            return (
              <Card key={p.id} className={`overflow-hidden ${!p.is_active || expired ? 'opacity-70' : ''}`}>
                <div className="h-1.5 bg-gradient-to-r from-pink-500 via-fuchsia-500 to-purple-600" />
                <CardContent className="pt-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{p.title || 'Post sem nome'}</div>
                      <div className="text-xs text-muted-foreground truncate">{p.media_id}</div>
                    </div>
                    <Switch checked={p.is_active} onCheckedChange={() => toggle(p)} />
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(p.accepted_codes?.length ? p.accepted_codes : ['Todos os códigos']).map((c) => (
                      <span key={c} className="text-xs rounded-md bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300 px-2 py-0.5">{c}</span>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-muted/60 p-2"><div className="font-bold">{s.comments}</div><div className="text-[11px] text-muted-foreground">comentários</div></div>
                    <div className="rounded-lg bg-muted/60 p-2"><div className="font-bold">{s.pieces}</div><div className="text-[11px] text-muted-foreground">peças</div></div>
                    <div className="rounded-lg bg-muted/60 p-2"><div className="font-bold text-sm">{money(s.revenue)}</div><div className="text-[11px] text-muted-foreground">faturado</div></div>
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> {p.ends_at ? (expired ? `Encerrou ${dt(p.ends_at)}` : `Até ${dt(p.ends_at)}`) : 'Sem prazo'}</span>
                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => remove(p)}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------------- Sacolas ---------------- */
/** Filtros da aba Sacolas por status. */
const FILTERS: Array<{ key: string; label: string; match: (b: Bag) => boolean }> = [
  { key: 'all', label: 'Todas', match: () => true },
  { key: 'open', label: 'Abertas', match: (b) => b.status === 'open' },
  { key: 'pending_phone', label: 'Sem WhatsApp', match: (b) => b.status === 'pending_phone' },
  { key: 'link_sent', label: 'Aguardando pagamento', match: (b) => b.status === 'link_sent' },
  { key: 'paid', label: 'Pagas', match: (b) => b.status === 'paid' },
  { key: 'closed', label: 'Expiradas', match: (b) => ['expired', 'cancelled'].includes(b.status) },
];

/** Aba Sacolas: cartões de resumo, filtros, busca por @/telefone e tabela com botão Enviar/Reenviar link. */
export function BagsTab({ data, tenantId }: { data: IgData; tenantId: string }) {
  const { bags } = data;
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
    // Sacolas filtradas pelo status escolhido e pela busca
  const rows = useMemo(() => {
    const f = FILTERS.find((x) => x.key === filter)!;
    const t = q.trim().toLowerCase().replace(/^@/, '');
    return bags.filter((b) => f.match(b) && (!t || (b.username || '').toLowerCase().includes(t) || (b.customer_phone || '').includes(t)));
  }, [bags, filter, q]);

    /** Manda (ou reenvia) o link de pagamento de uma sacola agora pelo servidor. */
  const send = async (b: Bag) => {
    const { data: r, error } = await supabase.functions.invoke('instagram-sales-processor', { body: { action: 'send_now', tenant_id: tenantId, bag_id: b.id } });
    if (error || r?.error) return toast.error(r?.error || error?.message);
    toast[r.ok ? 'success' : 'warning'](r.ok ? 'Link enviado pelo WhatsApp' : 'Cliente ainda sem WhatsApp cadastrado');
    data.reload();
  };

    // Totais dos cartões do topo
  const paid = bags.filter((b) => b.status === 'paid');
  const waiting = bags.filter((b) => b.status === 'link_sent');
  const open = bags.filter((b) => ['open', 'pending_phone'].includes(b.status));

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Card className="p-4"><div className="text-xs text-muted-foreground">Sacolas abertas</div><div className="text-2xl font-bold">{open.length}</div><div className="text-xs text-muted-foreground">{money(open.reduce((n, b) => n + Number(b.total_amount), 0))}</div></Card>
        <Card className="p-4"><div className="text-xs text-muted-foreground">Aguardando pagamento</div><div className="text-2xl font-bold">{waiting.length}</div><div className="text-xs text-muted-foreground">{money(waiting.reduce((n, b) => n + Number(b.total_amount), 0))}</div></Card>
        <Card className="p-4"><div className="text-xs text-muted-foreground">Pagas</div><div className="text-2xl font-bold text-green-600">{paid.length}</div><div className="text-xs text-muted-foreground">{money(paid.reduce((n, b) => n + Number(b.total_amount), 0))}</div></Card>
      </div>

      <Card>
        <CardHeader className="pb-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base flex items-center gap-2"><Wallet className="h-4 w-4 text-purple-600" /> Sacolas das clientes</CardTitle>
            <div className="relative"><Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" /><Input className="pl-8 w-64" placeholder="Buscar @ ou telefone" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button key={f.key} onClick={() => setFilter(f.key)}
                className={`text-xs rounded-full px-3 py-1 border transition ${filter === f.key ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-muted'}`}>
                {f.label} <span className="opacity-70">({bags.filter(f.match).length})</span>
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader><TableRow><TableHead>Cliente</TableHead><TableHead>Origem</TableHead><TableHead className="text-right">Peças</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Situação</TableHead><TableHead>Link</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-8">Nenhuma sacola aqui.</TableCell></TableRow>}
              {rows.map((b) => {
                const st = BAG_STATUS[b.status] || { label: b.status, tone: 'bg-muted' };
                return (
                  <TableRow key={b.id}>
                    <TableCell><div className="font-medium">@{b.username}</div><div className="text-xs text-muted-foreground">{b.customer_phone || 'sem WhatsApp'}{b.order_id ? ` · pedido #${b.order_id}` : ''}</div></TableCell>
                    <TableCell><span className="text-xs rounded-md bg-muted px-2 py-0.5">{b.source === 'live' ? 'Live' : 'Post'}</span></TableCell>
                    <TableCell className="text-right tabular-nums">{b.items_count}</TableCell>
                    <TableCell className="text-right tabular-nums font-semibold">{money(b.total_amount)}</TableCell>
                    <TableCell><span className={`text-xs rounded-full px-2.5 py-1 font-medium ${st.tone}`}>{st.label}</span>{b.last_error && <div className="text-[11px] text-destructive mt-1 max-w-[220px]">{b.last_error}</div>}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {b.status === 'link_sent' ? <>Enviado {dt(b.link_sent_at)}<br />Reserva até {dt(b.reserved_until)}</>
                        : b.send_after && ['open', 'pending_phone'].includes(b.status) ? <>Sai {dt(b.send_after)}</> : '—'}
                    </TableCell>
                    <TableCell>
                      {['open', 'pending_phone', 'link_sent'].includes(b.status) && (
                        <Button size="sm" variant="outline" onClick={() => send(b)}><Send className="h-3.5 w-3.5" /> {b.status === 'link_sent' ? 'Reenviar' : 'Enviar'}</Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

/* ---------------- Configurações ---------------- */
/* ---------------- Modelos de mensagem ---------------- */
/** Texto padrão da mensagem com o link de pagamento ({{variáveis}} são trocadas no envio). */
const DEFAULT_PAYMENT_LINK =
  'Oi{{nome}}! Separamos as peças que você pediu no Instagram 🛍️\n\n{{itens}}\n\n' +
  '🛒 Total: {{total}}\n\nPara finalizar e pagar, é só acessar:\n{{link}}\n\n' +
  '⏳ Suas peças ficam reservadas por {{minutos}} minutos.';

/** Dados de exemplo usados só na prévia da mensagem. */
const SAMPLE: Record<string, string> = {
  nome: 'Maria', itens: '• 1x Colar Trevo — R$ 89,90\n• 2x Brinco Gota — R$ 79,80', total: 'R$ 169,70',
  link: 'https://app.cartzy.com.br/t/sualoja/checkout', minutos: '15', produto: 'Colar Trevo',
};

/** Prévia do modelo trocando as {{variáveis}} pelos dados de exemplo. */
function previewOf(tpl: string, isDefault: boolean) {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => {
    if (k === 'nome' && isDefault) return ', ' + SAMPLE.nome;
    return SAMPLE[k] ?? m;
  });
}

/**
 * Editor de um modelo de mensagem: botões de variáveis, caixa de texto e prévia estilo WhatsApp.
 * Salvar igual ao padrão grava null (= usa o padrão).
 */
function TemplateEditor({ title, description, vars, value, fallback, onSave }: {
  title: string; description: string; vars: Array<[string, string]>; value: string | null | undefined; fallback: string; onSave: (v: string | null) => void;
}) {
  const [text, setText] = useState(value && value.trim() ? value : fallback);
  const isDefault = text.trim() === fallback.trim();
  return (
    <div className="space-y-2">
      <div className="font-medium text-sm">{title}</div>
      <p className="text-xs text-muted-foreground">{description}</p>
      <div className="flex flex-wrap gap-1">
        {vars.map(([k, label]) => (
          <button key={k} type="button" className="text-[11px] rounded-md bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300 px-2 py-0.5" title={label}
            onClick={() => setText((t) => t + `{{${k}}}`)}>{`{{${k}}}`} · {label}</button>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <textarea className="min-h-[180px] w-full rounded-md border bg-background p-2 text-sm font-mono" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="rounded-xl bg-[#e5ddd5] dark:bg-[#0b141a] p-3">
          <div className="ml-auto max-w-[95%] whitespace-pre-wrap rounded-lg bg-[#dcf8c6] dark:bg-[#005c4b] p-2 text-[13px] text-black dark:text-white shadow-sm">{previewOf(text, isDefault)}</div>
          <div className="mt-1 text-[10px] text-muted-foreground text-right">Prévia com dados de exemplo</div>
        </div>
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => onSave(isDefault ? null : text)}>Salvar modelo</Button>
        <Button size="sm" variant="ghost" onClick={() => { setText(fallback); onSave(null); }}>Voltar ao padrão</Button>
      </div>
    </div>
  );
}

/** Aba Configurações. Cada campo salva sozinho ao sair dele (upsert em instagram_sales_settings). */
export function SettingsTab({ data, tenantId }: { data: IgData; tenantId: string }) {
  const s = data.settings;
  const [ignored, setIgnored] = useState((s?.ignored_usernames || []).join(', '));
  if (!s) return null;

    /** Grava as mudanças na configuração da loja e atualiza o painel. */
  const save = async (patch: Partial<Settings>) => {
    const next = { ...s, ...patch, tenant_id: tenantId, updated_at: new Date().toISOString() };
    const { error } = await db.from('instagram_sales_settings').upsert(next);
    if (error) return toast.error('Não salvou: ' + error.message);
    data.setSettings(next);
    toast.success('Configuração salva');
  };

  return (
    <div className="grid gap-4 md:grid-cols-2">
            {/* Prazo do link e reserva das peças */}
      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><Send className="h-4 w-4 text-green-600" /> Link de pagamento no WhatsApp</CardTitle>
          <CardDescription>A cliente comenta o código e o produto vai para a sacola. O link do checkout chega pelo WhatsApp; se ela só tiver Instagram, chega pelo Direct.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <Label>Mandar o link quantos minutos depois do último código</Label>
            <Input type="number" min={1} defaultValue={s.post_send_delay_minutes}
              onBlur={(e) => Number(e.target.value) !== s.post_send_delay_minutes && save({ post_send_delay_minutes: Math.max(1, Number(e.target.value) || 30) })} />
            <p className="text-xs text-muted-foreground">Vale para posts e lives. Na live, você também pode mandar na hora pelo botão "Mandar links".</p>
          </div>
          <div className="space-y-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label>Reserva das peças</Label>
                <p className="text-xs text-muted-foreground">Ligada: sem pagamento no prazo, o pedido é cancelado e a peça volta para o estoque. Desligada: a peça fica no pedido até você cancelar.</p>
              </div>
              <Switch checked={s.reservation_enabled !== false} onCheckedChange={(v) => save({ reservation_enabled: v })} />
            </div>
            {s.reservation_enabled !== false && (
              <div className="space-y-1">
                <Label className="text-xs">Reservadas por (minutos), contando do envio do link</Label>
                <Input type="number" min={5} defaultValue={s.reservation_minutes}
                  onBlur={(e) => Number(e.target.value) !== s.reservation_minutes && save({ reservation_minutes: Math.max(5, Number(e.target.value) || 15) })} />
                <p className="text-xs text-muted-foreground">
                  Tempo total desde o último código: {s.post_send_delay_minutes} min até o link + {s.reservation_minutes} min de reserva = <b>{s.post_send_delay_minutes + s.reservation_minutes} min</b>.
                </p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
            {/* Perfis que nunca viram pedido */}
      <Card>
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><MessageCircle className="h-4 w-4 text-blue-600" /> Quem não compra</CardTitle>
          <CardDescription>Comentários da própria conta já são ignorados. Coloque aqui a equipe e perfis que nunca devem virar pedido.</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          <Label>@ separados por vírgula</Label>
          <Input value={ignored} onChange={(e) => setIgnored(e.target.value)} placeholder="@equipe.loja, @fotografa"
            onBlur={() => save({ ignored_usernames: ignored.split(/[,\s]+/).map((u) => u.replace(/^@+/, '').trim().toLowerCase()).filter(Boolean) })} />
        </CardContent>
      </Card>
            {/* Modelo da mensagem de pagamento */}
      <Card className="md:col-span-2">
        <CardHeader><CardTitle className="text-base flex items-center gap-2"><MessageCircle className="h-4 w-4 text-pink-600" /> Modelos das mensagens</CardTitle>
          <CardDescription>Edite o texto que a cliente recebe. Clique numa variável para inserir; ela é trocada pelos dados reais na hora do envio.</CardDescription></CardHeader>
        <CardContent className="space-y-6">
          <TemplateEditor
            title="Mensagem com o link de pagamento"
            description="Cliente com WhatsApp cadastrado recebe no WhatsApp. Quem só tem Instagram recebe a mesma mensagem pelo Direct."
            vars={[['nome', 'primeiro nome'], ['itens', 'lista de peças'], ['total', 'valor total'], ['link', 'link do checkout'], ['minutos', 'tempo de reserva']]}
            value={s.msg_payment_link} fallback={DEFAULT_PAYMENT_LINK}
            onSave={(v) => save({ msg_payment_link: v })} />
        </CardContent>
      </Card>
    </div>
  );
}
