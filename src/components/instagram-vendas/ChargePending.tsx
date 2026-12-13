/**
 * ChargePending — cartão "Cobrar pagamentos pendentes" do painel Vendas pelo Instagram.
 *
 * O que faz: agrupa as sacolas ainda não pagas (abertas, sem WhatsApp ou com link enviado) por live/post/reels/story
 * e tem um botão por grupo para mandar de novo o link de pagamento, com lembrete, a todas as clientes daquele grupo.
 *
 * Quem usa: painel src/pages/instagram/Index.tsx (dados vindos do useInstagramVendas).
 * Edge Function: "instagram-sales-processor" com action 'charge_media' (manda por WhatsApp se tem número, senão Direct).
 */
import { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { BellRing, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { money as brl } from './data';

// Cobrar de uma vez todas as clientes que ainda não pagaram numa live, post, reels ou story.
// Manda de novo o link (WhatsApp se tem número, senão Direct) com um aviso de lembrete na frente.

/** Status de sacola que ainda contam como "não pago". */
const PENDING = ['open', 'pending_phone', 'link_sent'];
/** Nome mostrado para cada tipo de publicação. */
const KIND_LABEL: Record<string, string> = { live: 'Live', reels: 'Reels', posts: 'Post', stories: 'Stories' };

/** Cartão de cobrança. Recebe os dados do painel (sacolas e posts) e o id da loja. */
export function ChargePending({ data, tenantId }: { data: any; tenantId: string }) {
  const [busy, setBusy] = useState<string | null>(null);

    // Junta as sacolas pendentes por publicação (media_id): tipo, título, quantidade, total e último comentário
  const groups = useMemo(() => {
    const posts = new Map<string, any>((data.posts || []).map((p: any) => [p.media_id, p]));
    const map = new Map<string, { media_id: string; kind: string; title: string; count: number; total: number; last: string }>();
    for (const b of data.bags || []) {
      if (!PENDING.includes(b.status) || !b.media_id) continue;
      const p = posts.get(b.media_id);
      const kind = b.source === 'live' ? 'live' : String(b.media_id).startsWith('story') ? 'stories' : (p?.media_kind || 'posts');
      const g = map.get(b.media_id) || { media_id: b.media_id, kind, title: p?.title || '', count: 0, total: 0, last: b.last_comment_at };
      g.count += 1;
      g.total += Number(b.total_amount || 0);
      if (b.last_comment_at > g.last) g.last = b.last_comment_at;
      map.set(b.media_id, g);
    }
    return [...map.values()].sort((a, b) => b.last.localeCompare(a.last));
  }, [data.bags, data.posts]);

    /** Confirma e pede ao servidor para cobrar todas as pendentes daquela publicação; mostra quantas foram enviadas. */
  const charge = async (g: (typeof groups)[number]) => {
    const what = `${KIND_LABEL[g.kind] || 'Post'} de ${new Date(g.last).toLocaleDateString('pt-BR')}`;
    if (!window.confirm(`Mandar a cobrança para ${g.count} cliente(s) que ainda não pagaram (${what})?`)) return;
    setBusy(g.media_id);
    const { data: r, error } = await supabase.functions.invoke('instagram-sales-processor', {
      body: { action: 'charge_media', tenant_id: tenantId, media_id: g.media_id },
    });
    setBusy(null);
    if (error || !r?.ok) return toast.error(r?.error || 'Não consegui mandar as cobranças');
    toast.success(`Cobrança enviada: ${r.sent} · sem contato: ${r.pending_phone} · falhas: ${r.failed}${r.paid ? ` · já pagas: ${r.paid}` : ''}`);
  };

    // ===== Seção: Tela =====
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2"><BellRing className="h-4 w-4 text-pink-600" /> Cobrar pagamentos pendentes</CardTitle>
        <p className="text-xs text-muted-foreground">Escolha a live, post, reels ou story. Quem ainda não pagou recebe o link de novo, com um lembrete, pelo WhatsApp ou pelo Direct.</p>
      </CardHeader>
      <CardContent className="space-y-2">
        {groups.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma cliente com pagamento pendente.</p>}
        {groups.map((g) => (
          <div key={g.media_id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
            <span className="rounded-full bg-pink-100 text-pink-700 dark:bg-pink-950 dark:text-pink-300 px-2 py-0.5 text-xs font-medium">{KIND_LABEL[g.kind] || 'Post'}</span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium truncate">{g.title || new Date(g.last).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div>
              <div className="text-xs text-muted-foreground">{g.count} cliente(s) sem pagar · {brl(g.total)}</div>
            </div>
            <Button size="sm" onClick={() => charge(g)} disabled={busy === g.media_id}>
              {busy === g.media_id ? <Loader2 className="h-4 w-4 animate-spin" /> : <BellRing className="h-4 w-4" />} Cobrar {g.count}
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
