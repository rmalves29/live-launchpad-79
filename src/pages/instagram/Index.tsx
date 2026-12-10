import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Instagram, Loader2, Radio, Send, Square, Trash2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
import { isMenuEnabled } from '@/lib/menu-items';
import { toast } from 'sonner';

// Vendas pelo Instagram: comentário com código (post ou live) → sacola → link de pagamento pelo WhatsApp.
// Liberado por empresa em tenants.menu_flags.instagram_vendas.

type LiveMode = 'on_screen' | 'all_codes';
interface Settings { tenant_id: string; live_mode: LiveMode; reservation_minutes: number; post_send_delay_minutes: number; ignored_usernames: string[] }
interface Session { id: string; title: string | null; media_id: string | null; status: string; live_mode: LiveMode; showing_product_id: number | null; showing_since: string | null; started_at: string; ended_at: string | null }
interface SalePost { id: string; media_id: string; title: string | null; permalink: string | null; accepted_codes: string[] | null; ends_at: string | null; is_active: boolean }
interface Bag { id: string; username: string | null; customer_phone: string | null; source: string; status: string; items_count: number; total_amount: number; last_comment_at: string; send_after: string | null; link_sent_at: string | null; reserved_until: string | null; last_error: string | null; live_session_id: string | null; order_id: number | null }
interface Product { id: number; code: string; name: string; stock: number; image_url: string | null }
interface CommentRow { id: string; username: string | null; comment_text: string; product_code: string | null; comment_status: string; matched_qty: number | null; created_at: string; is_live: boolean }

const db = supabase as any;
const money = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
const hhmm = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

const BAG_STATUS: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  open: { label: 'Sacola aberta', variant: 'secondary' },
  pending_phone: { label: 'Sem WhatsApp', variant: 'destructive' },
  link_sent: { label: 'Link enviado', variant: 'default' },
  paid: { label: 'Pago', variant: 'default' },
  expired: { label: 'Reserva expirou', variant: 'outline' },
  cancelled: { label: 'Cancelada', variant: 'outline' },
};
const COMMENT_STATUS: Record<string, string> = {
  added: 'Na sacola', repeat_added: 'Na sacola (+)', out_of_stock: 'Esgotado → fila', not_found: 'Código não existe',
  not_for_live: 'Não é da live', not_on_screen: 'Não é o produto em tela', not_for_sale: 'Post não vende',
  ignored: 'Ignorado', no_code: 'Sem código',
};

function Counter({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-lg border p-3 text-center">
      <div className="text-2xl font-bold">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

export default function InstagramVendas() {
  const { tenant } = useTenant();
  const tenantId = (tenant as any)?.id as string | undefined;
  const enabled = isMenuEnabled(tenant as any, 'instagram_vendas');

  const [settings, setSettings] = useState<Settings | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [history, setHistory] = useState<Session[]>([]);
  const [posts, setPosts] = useState<SalePost[]>([]);
  const [bags, setBags] = useState<Bag[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [waitlist, setWaitlist] = useState<Array<{ product_id: number; status: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [newPost, setNewPost] = useState({ media_id: '', title: '', codes: '', ends_at: '' });
  const [ignoredText, setIgnoredText] = useState('');

  const load = useCallback(async () => {
    if (!tenantId) return;
    const [s, act, hist, p, b, pr, w] = await Promise.all([
      db.from('instagram_sales_settings').select('*').eq('tenant_id', tenantId).maybeSingle(),
      db.from('instagram_live_sessions').select('*').eq('tenant_id', tenantId).eq('status', 'active').maybeSingle(),
      db.from('instagram_live_sessions').select('*').eq('tenant_id', tenantId).eq('status', 'ended').order('started_at', { ascending: false }).limit(30),
      db.from('instagram_sale_posts').select('*').eq('tenant_id', tenantId).order('created_at', { ascending: false }),
      db.from('instagram_sale_bags').select('*').eq('tenant_id', tenantId).order('last_comment_at', { ascending: false }).limit(300),
      db.from('products').select('id, code, name, stock, image_url').eq('tenant_id', tenantId).eq('is_active', true).order('code').limit(1000),
      db.from('instagram_waitlist').select('product_id, status').eq('tenant_id', tenantId).in('status', ['waiting', 'available']),
    ]);
    const st: Settings = s.data || { tenant_id: tenantId, live_mode: 'on_screen', reservation_minutes: 15, post_send_delay_minutes: 30, ignored_usernames: [] };
    setSettings(st);
    setIgnoredText((st.ignored_usernames || []).join(', '));
    setSession(act.data || null);
    setHistory(hist.data || []);
    setPosts(p.data || []);
    setBags(b.data || []);
    setProducts(pr.data || []);
    setWaitlist(w.data || []);
    if (act.data) {
      const { data: c } = await db.from('instagram_live_comments')
        .select('id, username, comment_text, product_code, comment_status, matched_qty, created_at, is_live')
        .eq('tenant_id', tenantId).eq('is_live', true).gte('created_at', act.data.started_at)
        .order('created_at', { ascending: false }).limit(200);
      setComments(c || []);
    } else setComments([]);
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId || !enabled) return;
    load();
    const ch = supabase
      .channel(`ig-vendas-${tenantId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'instagram_sale_bags', filter: `tenant_id=eq.${tenantId}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'instagram_live_sessions', filter: `tenant_id=eq.${tenantId}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'instagram_waitlist', filter: `tenant_id=eq.${tenantId}` }, () => load())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'instagram_live_comments', filter: `tenant_id=eq.${tenantId}` }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [tenantId, enabled, load]);

  const showing = useMemo(() => products.find((p) => p.id === session?.showing_product_id) || null, [products, session]);
  const showingCounters = useMemo(() => {
    if (!showing || !session) return null;
    const sold = comments
      .filter((c) => c.product_code?.toUpperCase() === showing.code.toUpperCase() && ['added', 'repeat_added'].includes(c.comment_status))
      .reduce((n, c) => n + (c.matched_qty || 1), 0);
    const queue = waitlist.filter((w) => w.product_id === showing.id && w.status === 'waiting').length;
    return { sold, left: showing.stock, queue };
  }, [showing, session, comments, waitlist]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return (q ? products.filter((p) => p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)) : products).slice(0, 30);
  }, [products, productSearch]);

  const saveSettings = async (patch: Partial<Settings>) => {
    if (!tenantId || !settings) return;
    const next = { ...settings, ...patch, tenant_id: tenantId, updated_at: new Date().toISOString() };
    const { error } = await db.from('instagram_sales_settings').upsert(next);
    if (error) return toast.error('Não salvou: ' + error.message);
    setSettings(next);
    toast.success('Configuração salva');
  };

  const startLive = async () => {
    if (!tenantId) return;
    setBusy(true);
    const { error } = await db.from('instagram_live_sessions').insert({ tenant_id: tenantId, live_mode: settings?.live_mode || 'on_screen', title: `Live ${new Date().toLocaleDateString('pt-BR')}` });
    setBusy(false);
    if (error) return toast.error('Não abriu a live: ' + error.message);
    load();
  };

  const setShowing = async (productId: number) => {
    if (!session) return;
    const { error } = await db.from('instagram_live_sessions').update({ showing_product_id: productId, showing_since: new Date().toISOString() }).eq('id', session.id);
    if (error) toast.error(error.message);
  };

  const setSessionMode = async (mode: LiveMode) => {
    if (!session) return;
    await db.from('instagram_live_sessions').update({ live_mode: mode }).eq('id', session.id);
  };

  const endLive = async () => {
    if (!session || !tenantId) return;
    const openBags = bags.filter((b) => b.live_session_id === session.id && ['open', 'pending_phone'].includes(b.status)).length;
    if (!confirm(`Encerrar a live e mandar o link de pagamento pelo WhatsApp para ${openBags} cliente(s)?`)) return;
    setBusy(true);
    const { data, error } = await supabase.functions.invoke('instagram-sales-processor', { body: { action: 'end_live', tenant_id: tenantId, session_id: session.id } });
    setBusy(false);
    if (error || data?.error) return toast.error('Erro ao encerrar: ' + (data?.error || error?.message));
    toast.success(`Live encerrada · ${data.sent} link(s) enviado(s) · ${data.pending_phone} sem WhatsApp`);
    load();
  };

  const sendNow = async (bag: Bag) => {
    if (!tenantId) return;
    const { data, error } = await supabase.functions.invoke('instagram-sales-processor', { body: { action: 'send_now', tenant_id: tenantId, bag_id: bag.id } });
    if (error || data?.error) return toast.error(data?.error || error?.message);
    toast[data.ok ? 'success' : 'warning'](data.ok ? 'Link enviado' : 'Cliente ainda sem WhatsApp cadastrado');
  };

  const addPost = async () => {
    if (!tenantId || !newPost.media_id.trim()) return toast.error('Informe o ID da publicação (media_id)');
    const codes = newPost.codes.split(/[,\s]+/).map((c) => c.trim().toUpperCase()).filter(Boolean);
    const { error } = await db.from('instagram_sale_posts').insert({
      tenant_id: tenantId, media_id: newPost.media_id.trim(), title: newPost.title.trim() || null,
      accepted_codes: codes.length ? codes : null, ends_at: newPost.ends_at ? new Date(newPost.ends_at).toISOString() : null,
    });
    if (error) return toast.error('Não salvou: ' + error.message);
    setNewPost({ media_id: '', title: '', codes: '', ends_at: '' });
    load();
  };

  const togglePost = async (p: SalePost) => { await db.from('instagram_sale_posts').update({ is_active: !p.is_active }).eq('id', p.id); load(); };
  const removePost = async (p: SalePost) => { if (confirm('Remover este post da lista de posts que vendem?')) { await db.from('instagram_sale_posts').delete().eq('id', p.id); load(); } };

  if (!enabled) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <Card><CardContent className="pt-6 text-muted-foreground">Vendas pelo Instagram ainda não está liberado para esta empresa.</CardContent></Card>
      </div>
    );
  }

  const sessionBags = session ? bags.filter((b) => b.live_session_id === session.id) : [];

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Instagram className="h-6 w-6" />
          <h1 className="text-2xl font-bold">Vendas pelo Instagram</h1>
        </div>
        {session ? (
          <div className="flex items-center gap-2">
            <Badge variant="destructive" className="gap-1"><Radio className="h-3 w-3" /> Ao vivo desde {hhmm(session.started_at)}</Badge>
            <Button variant="outline" onClick={endLive} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Square className="h-4 w-4" />} Encerrar live e mandar links
            </Button>
          </div>
        ) : (
          <Button onClick={startLive} disabled={busy}><Radio className="h-4 w-4" /> Começar live</Button>
        )}
      </div>

      <Tabs defaultValue="live">
        <TabsList>
          <TabsTrigger value="live">Ao vivo</TabsTrigger>
          <TabsTrigger value="posts">Posts que vendem</TabsTrigger>
          <TabsTrigger value="orders">Pedidos do Instagram</TabsTrigger>
          <TabsTrigger value="history">Histórico</TabsTrigger>
        </TabsList>

        {/* AO VIVO */}
        <TabsContent value="live" className="space-y-4">
          {!session ? (
            <Card><CardContent className="pt-6 text-muted-foreground">Nenhuma live aberta. Clique em "Começar live" quando entrar ao vivo no Instagram.</CardContent></Card>
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader><CardTitle className="text-base">Produto em tela</CardTitle></CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex items-center gap-2">
                      <Label className="text-sm">Modo</Label>
                      <Select value={session.live_mode} onValueChange={(v) => setSessionMode(v as LiveMode)}>
                        <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="on_screen">Só o produto em tela</SelectItem>
                          <SelectItem value="all_codes">Todos os códigos</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {showing ? (
                      <div className="flex items-center gap-3">
                        {showing.image_url && <img src={showing.image_url} alt="" className="h-16 w-16 rounded object-cover" />}
                        <div><div className="font-semibold">{showing.code}</div><div className="text-sm text-muted-foreground">{showing.name}</div></div>
                      </div>
                    ) : <p className="text-sm text-muted-foreground">Escolha abaixo o produto que está mostrando agora.</p>}
                    {showingCounters && (
                      <div className="grid grid-cols-3 gap-2">
                        <Counter label="vendidos" value={showingCounters.sold} />
                        <Counter label="restam" value={showingCounters.left} />
                        <Counter label="fila" value={showingCounters.queue} />
                      </div>
                    )}
                    <Input placeholder="Buscar código ou nome" value={productSearch} onChange={(e) => setProductSearch(e.target.value)} />
                    <div className="max-h-56 overflow-auto divide-y rounded border">
                      {filteredProducts.map((p) => (
                        <button key={p.id} onClick={() => setShowing(p.id)}
                          className={`w-full text-left px-3 py-2 text-sm hover:bg-muted ${p.id === session.showing_product_id ? 'bg-muted font-semibold' : ''}`}>
                          {p.code} · {p.name} <span className="text-muted-foreground">({p.stock} em estoque)</span>
                        </button>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader><CardTitle className="text-base">Comentários da live</CardTitle></CardHeader>
                  <CardContent>
                    <div className="max-h-[420px] overflow-auto space-y-2">
                      {comments.length === 0 && <p className="text-sm text-muted-foreground">Os comentários aparecem aqui em tempo real.</p>}
                      {comments.map((c) => (
                        <div key={c.id} className="flex items-start justify-between gap-2 text-sm border-b pb-1">
                          <div><span className="font-medium">@{c.username}</span> {c.comment_text}</div>
                          <Badge variant={['added', 'repeat_added'].includes(c.comment_status) ? 'default' : 'secondary'} className="shrink-0">
                            {COMMENT_STATUS[c.comment_status] || c.comment_status}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <Counter label="sacolas nesta live" value={sessionBags.length} />
                <Counter label="sem WhatsApp" value={sessionBags.filter((b) => b.status === 'pending_phone' || !b.customer_phone).length} />
                <Counter label="itens" value={sessionBags.reduce((n, b) => n + b.items_count, 0)} />
                <Counter label="total" value={money(sessionBags.reduce((n, b) => n + Number(b.total_amount), 0))} />
              </div>
            </>
          )}

          {settings && (
            <Card>
              <CardHeader><CardTitle className="text-base">Configuração</CardTitle></CardHeader>
              <CardContent className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1">
                  <Label>Modo padrão da live</Label>
                  <Select value={settings.live_mode} onValueChange={(v) => saveSettings({ live_mode: v as LiveMode })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="on_screen">Só o produto em tela</SelectItem>
                      <SelectItem value="all_codes">Todos os códigos</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Reserva após o link (minutos)</Label>
                  <Input type="number" min={5} defaultValue={settings.reservation_minutes}
                    onBlur={(e) => Number(e.target.value) !== settings.reservation_minutes && saveSettings({ reservation_minutes: Math.max(5, Number(e.target.value) || 15) })} />
                </div>
                <div className="space-y-1">
                  <Label>Posts: mandar o link quantos minutos após o último código</Label>
                  <Input type="number" min={1} defaultValue={settings.post_send_delay_minutes}
                    onBlur={(e) => Number(e.target.value) !== settings.post_send_delay_minutes && saveSettings({ post_send_delay_minutes: Math.max(1, Number(e.target.value) || 30) })} />
                </div>
                <div className="space-y-1">
                  <Label>@ que nunca compram (separe por vírgula)</Label>
                  <Input value={ignoredText} onChange={(e) => setIgnoredText(e.target.value)}
                    onBlur={() => saveSettings({ ignored_usernames: ignoredText.split(/[,\s]+/).map((u) => u.replace(/^@+/, '').trim().toLowerCase()).filter(Boolean) })} />
                  <p className="text-xs text-muted-foreground">Os comentários da própria conta já são ignorados.</p>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* POSTS */}
        <TabsContent value="posts" className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Adicionar post que vende</CardTitle></CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-5">
              <Input placeholder="ID da publicação (media_id)" value={newPost.media_id} onChange={(e) => setNewPost({ ...newPost, media_id: e.target.value })} />
              <Input placeholder="Nome (opcional)" value={newPost.title} onChange={(e) => setNewPost({ ...newPost, title: e.target.value })} />
              <Input placeholder="Códigos aceitos (vazio = todos)" value={newPost.codes} onChange={(e) => setNewPost({ ...newPost, codes: e.target.value })} />
              <Input type="datetime-local" value={newPost.ends_at} onChange={(e) => setNewPost({ ...newPost, ends_at: e.target.value })} />
              <Button onClick={addPost}>Adicionar</Button>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <Table>
                <TableHeader><TableRow><TableHead>Post</TableHead><TableHead>Códigos</TableHead><TableHead>Prazo</TableHead><TableHead>Ativo</TableHead><TableHead /></TableRow></TableHeader>
                <TableBody>
                  {posts.length === 0 && <TableRow><TableCell colSpan={5} className="text-muted-foreground">Nenhum post cadastrado. Comentários em posts fora desta lista não viram venda.</TableCell></TableRow>}
                  {posts.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell><div className="font-medium">{p.title || p.media_id}</div><div className="text-xs text-muted-foreground">{p.media_id}</div></TableCell>
                      <TableCell>{p.accepted_codes?.length ? p.accepted_codes.join(', ') : 'Todos'}</TableCell>
                      <TableCell>{p.ends_at ? hhmm(p.ends_at) : 'Sem prazo'}</TableCell>
                      <TableCell><Switch checked={p.is_active} onCheckedChange={() => togglePost(p)} /></TableCell>
                      <TableCell><Button variant="ghost" size="icon" onClick={() => removePost(p)}><Trash2 className="h-4 w-4" /></Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* PEDIDOS */}
        <TabsContent value="orders">
          <Card>
            <CardContent className="pt-4">
              <Table>
                <TableHeader><TableRow><TableHead>Cliente</TableHead><TableHead>Origem</TableHead><TableHead>Itens</TableHead><TableHead>Total</TableHead><TableHead>Status</TableHead><TableHead>Link / reserva</TableHead><TableHead /></TableRow></TableHeader>
                <TableBody>
                  {bags.length === 0 && <TableRow><TableCell colSpan={7} className="text-muted-foreground">Nenhuma sacola ainda.</TableCell></TableRow>}
                  {bags.map((b) => {
                    const st = BAG_STATUS[b.status] || { label: b.status, variant: 'outline' as const };
                    return (
                      <TableRow key={b.id}>
                        <TableCell><div className="font-medium">@{b.username}</div><div className="text-xs text-muted-foreground">{b.customer_phone || 'sem WhatsApp'}{b.order_id ? ` · pedido ${b.order_id}` : ''}</div></TableCell>
                        <TableCell>{b.source === 'live' ? 'Live' : 'Post'}</TableCell>
                        <TableCell>{b.items_count}</TableCell>
                        <TableCell>{money(b.total_amount)}</TableCell>
                        <TableCell><Badge variant={st.variant}>{st.label}</Badge>{b.last_error && <div className="text-xs text-destructive mt-1">{b.last_error}</div>}</TableCell>
                        <TableCell className="text-xs">
                          {b.status === 'link_sent' ? `enviado ${hhmm(b.link_sent_at)} · reserva até ${hhmm(b.reserved_until)}`
                            : b.source === 'post' && b.send_after ? `sai ${hhmm(b.send_after)}` : b.source === 'live' && b.status === 'open' ? 'sai ao encerrar a live' : '—'}
                        </TableCell>
                        <TableCell>
                          {['open', 'pending_phone', 'link_sent'].includes(b.status) && (
                            <Button size="sm" variant="outline" onClick={() => sendNow(b)}><Send className="h-3 w-3" /> {b.status === 'link_sent' ? 'Reenviar' : 'Enviar agora'}</Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* HISTÓRICO */}
        <TabsContent value="history">
          <Card>
            <CardContent className="pt-4">
              <Table>
                <TableHeader><TableRow><TableHead>Live</TableHead><TableHead>Início</TableHead><TableHead>Fim</TableHead><TableHead>Sacolas</TableHead><TableHead>Pagas</TableHead><TableHead>Total</TableHead></TableRow></TableHeader>
                <TableBody>
                  {history.length === 0 && <TableRow><TableCell colSpan={6} className="text-muted-foreground">Nenhuma live encerrada.</TableCell></TableRow>}
                  {history.map((h) => {
                    const hb = bags.filter((b) => b.live_session_id === h.id);
                    return (
                      <TableRow key={h.id}>
                        <TableCell>{h.title || 'Live'}</TableCell>
                        <TableCell>{hhmm(h.started_at)}</TableCell>
                        <TableCell>{hhmm(h.ended_at)}</TableCell>
                        <TableCell>{hb.length}</TableCell>
                        <TableCell>{hb.filter((b) => b.status === 'paid').length}</TableCell>
                        <TableCell>{money(hb.reduce((n, b) => n + Number(b.total_amount), 0))}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
