/**
 * LiveTab — aba "Live" do painel Vendas pelo Instagram.
 *
 * O que faz: mostra só a live atual (a que está no ar ou, fora do ar, a última): faixa com horário e botão
 * "Mandar links", resumo das sacolas, números dos pedidos reais (OrderKpis), mais comentados, top clientes,
 * produtos e os últimos 150 comentários (verde = vendido, amarelo = tem código mas não virou venda).
 *
 * Quem usa: painel src/pages/instagram/Index.tsx.
 * Edge Function: "instagram-sales-processor" com action 'send_media' (manda o link de pagamento das sacolas abertas).
 */
import { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Radio, Send, ShoppingBag, MessageSquareText, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import type { IgData } from './useInstagramVendas';
import { COMMENT_STATUS, day, isSold, money, summarize } from './data';
import { OrderKpis } from './OrderKpis';
import { TopClients, TopCommented, ProductsTable } from './LiveSummary';

/** Aba Live. Recebe os dados do painel (useInstagramVendas) e o id da loja. */
export function LiveTab({ data, tenantId }: { data: IgData; tenantId: string }) {
  const { lives, comments, productsByCode, bags } = data;
  const [sending, setSending] = useState(false);

  // A aba Live mostra só a live atual: a que está no ar ou, fora do ar, a última.
  // Quando começa uma live nova, a anterior sai daqui e fica guardada em Relatórios.
  const selected = (lives.find((l) => l.isNow) || lives[0])?.media_id || '';

    // Comentários, resumo e sacolas só da live escolhida
  const live = lives.find((l) => l.media_id === selected) || null;
  const liveComments = useMemo(() => comments.filter((c) => c.is_live && (c.media_id || 'sem-id') === selected), [comments, selected]);
  const s = useMemo(() => summarize(liveComments, productsByCode), [liveComments, productsByCode]);
  const liveBags = bags.filter((b) => b.media_id === selected);
  const openBags = liveBags.filter((b) => ['open', 'pending_phone'].includes(b.status));

    /** Botão "Mandar links": pede ao servidor para enviar o link às sacolas abertas/sem WhatsApp desta live. */
  const sendLinks = async () => {
    if (!openBags.length) return;
    setSending(true);
    const { data: r, error } = await supabase.functions.invoke('instagram-sales-processor', { body: { action: 'send_media', tenant_id: tenantId, media_id: selected } });
    setSending(false);
    if (error || r?.error) return toast.error(r?.error || error?.message);
    toast.success(`${r.sent} link(s) enviados pelo WhatsApp${r.pending_phone ? ` · ${r.pending_phone} cliente(s) sem WhatsApp` : ''}`);
    data.reload();
  };

    // Sem nenhuma live ainda: mostra explicação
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

    // ===== Seção: Tela =====
  return (
    <div className="space-y-4">
            {/* Faixa da live (ao vivo/encerrada, horário, botão de links) e resumo das sacolas */}
      <Card className="overflow-hidden">
        <div className="bg-gradient-to-r from-pink-500 via-fuchsia-500 to-purple-600 p-4 text-white flex flex-wrap items-center gap-3 justify-between">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-white/20 flex items-center justify-center"><Radio className="h-5 w-5" /></div>
            <div>
              <div className="text-xs uppercase tracking-wide opacity-80">{live?.isNow ? 'Ao vivo agora' : 'Última live (encerrada)'}</div>
              <div className="font-semibold">{live ? `${day(live.started_at)} · ${new Date(live.started_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} – ${new Date(live.ended_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {lives.length > 1 && <span className="text-xs opacity-90">Lives anteriores: aba Relatórios</span>}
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

            {/* Números a partir dos pedidos reais */}
      <OrderKpis tenantId={tenantId} codes={s.withCode} from={live?.started_at || null} to={live?.ended_at || null} />

            {/* Resumo (esquerda) e comentários em tempo real (direita) */}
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
