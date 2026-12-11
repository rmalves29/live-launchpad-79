import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Radio, Send, ShoppingBag, MessageSquareText, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import type { IgData } from './useInstagramVendas';
import { COMMENT_STATUS, day, isSold, money, summarize } from './data';
import { OrderKpis } from './OrderKpis';
import { TopClients, TopCommented, ProductsTable } from './LiveSummary';

function liveLabel(l: { started_at: string; isNow: boolean; comments: number }) {
  const t = new Date(l.started_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `${l.isNow ? '🔴 Ao vivo agora · ' : ''}${day(l.started_at)} às ${t} · ${l.comments} comentários`;
}

export function LiveTab({ data, tenantId }: { data: IgData; tenantId: string }) {
  const { lives, comments, productsByCode, bags } = data;
  const [selected, setSelected] = useState<string>('');
  const [sending, setSending] = useState(false);

  // Abre na live que está no ar; quando começa uma live nova, troca para ela sozinho (uma vez).
  const autoPicked = useRef<string>('');
  useEffect(() => {
    if (!lives.length) return;
    const onAir = lives.find((l) => l.isNow);
    if (onAir && autoPicked.current !== onAir.media_id) {
      autoPicked.current = onAir.media_id;
      setSelected(onAir.media_id);
      return;
    }
    if (!lives.some((l) => l.media_id === selected)) setSelected(lives[0].media_id);
  }, [lives, selected]);

  const live = lives.find((l) => l.media_id === selected) || null;
  const liveComments = useMemo(() => comments.filter((c) => c.is_live && (c.media_id || 'sem-id') === selected), [comments, selected]);
  const s = useMemo(() => summarize(liveComments, productsByCode), [liveComments, productsByCode]);
  const liveBags = bags.filter((b) => b.media_id === selected);
  const openBags = liveBags.filter((b) => ['open', 'pending_phone'].includes(b.status));

  const sendLinks = async () => {
    if (!openBags.length) return;
    setSending(true);
    const { data: r, error } = await supabase.functions.invoke('instagram-sales-processor', { body: { action: 'send_media', tenant_id: tenantId, media_id: selected } });
    setSending(false);
    if (error || r?.error) return toast.error(r?.error || error?.message);
    toast.success(`${r.sent} link(s) enviados pelo WhatsApp${r.pending_phone ? ` · ${r.pending_phone} cliente(s) sem WhatsApp` : ''}`);
    data.reload();
  };

  if (!lives.length) {
    return (
      <Card className="border-dashed">
        <CardContent className="py-16 text-center space-y-3">
          <div className="mx-auto h-14 w-14 rounded-2xl bg-gradient-to-br from-pink-500 via-fuchsia-500 to-purple-600 flex items-center justify-center"><Radio className="h-7 w-7 text-white" /></div>
          <div className="text-lg font-semibold">Nenhuma live ainda</div>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">Entre ao vivo no Instagram normalmente. Quando as clientes comentarem o código do produto, a live aparece aqui sozinha, com os produtos, as vendas e as clientes.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <div className="bg-gradient-to-r from-pink-500 via-fuchsia-500 to-purple-600 p-4 text-white flex flex-wrap items-center gap-3 justify-between">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-white/20 flex items-center justify-center"><Radio className="h-5 w-5" /></div>
            <div>
              <div className="text-xs uppercase tracking-wide opacity-80">{live?.isNow ? 'Ao vivo agora' : 'Live'}</div>
              <div className="font-semibold">{live ? `${day(live.started_at)} · ${new Date(live.started_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} – ${new Date(live.ended_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={selected} onValueChange={setSelected}>
              <SelectTrigger className="w-[320px] bg-white/15 border-white/30 text-white"><SelectValue /></SelectTrigger>
              <SelectContent>{lives.map((l) => <SelectItem key={l.media_id} value={l.media_id}>{liveLabel(l)}</SelectItem>)}</SelectContent>
            </Select>
            <Button variant="secondary" onClick={sendLinks} disabled={sending || !openBags.length}>
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Mandar links ({openBags.length})
            </Button>
          </div>
        </div>
        <CardContent className="py-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
          <span className="flex items-center gap-1.5"><ShoppingBag className="h-4 w-4" /> {liveBags.length} sacola(s) · {money(liveBags.reduce((n, b) => n + Number(b.total_amount), 0))}</span>
          <span>{liveBags.filter((b) => b.status === 'paid').length} paga(s)</span>
          <span>{liveBags.filter((b) => b.status === 'link_sent').length} aguardando pagamento</span>
          <span>{liveBags.filter((b) => b.status === 'pending_phone').length} sem WhatsApp</span>
        </CardContent>
      </Card>

      <OrderKpis tenantId={tenantId} codes={s.withCode} from={live?.started_at || null} to={live?.ended_at || null} />

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2 space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <TopCommented s={s} />
            <TopClients s={s} />
          </div>
          <ProductsTable s={s} />
        </div>

        <Card className="xl:sticky xl:top-4 h-fit">
          <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><MessageSquareText className="h-4 w-4 text-blue-600" /> Comentários {live?.isNow && <span className="ml-auto flex items-center gap-1 text-xs font-normal text-red-600"><span className="h-2 w-2 rounded-full bg-red-600 animate-pulse" /> tempo real</span>}</CardTitle></CardHeader>
          <CardContent className="max-h-[640px] overflow-auto space-y-1.5 pr-2">
            {liveComments.slice(0, 150).map((c) => {
              const sold = isSold(c);
              return (
                <div key={c.id} className={`rounded-lg px-2.5 py-1.5 text-sm ${sold ? 'bg-green-50 dark:bg-green-950/40' : c.product_code ? 'bg-amber-50 dark:bg-amber-950/30' : ''}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate">@{c.username}</span>
                    <span className="text-[11px] text-muted-foreground shrink-0">{new Date(c.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                  <div className="text-muted-foreground break-words">{c.comment_text}</div>
                  {c.product_code && (
                    <div className={`text-[11px] font-medium mt-0.5 ${sold ? 'text-green-700 dark:text-green-400' : 'text-amber-700 dark:text-amber-400'}`}>
                      {c.product_code} · {COMMENT_STATUS[String(c.comment_status)] || c.comment_status}
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
