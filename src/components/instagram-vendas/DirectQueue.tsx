import { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Check, Copy, ExternalLink, Loader2, MessageCircle, Send } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { money, dt, type Bag } from './data';
import type { IgData } from './useInstagramVendas';

// Fila de cobrança de quem não tem WhatsApp. Dentro de 24h da última mensagem da cliente o sistema
// envia sozinho; fora disso a Meta recusa, então a loja copia o texto e manda pelo próprio Instagram.

const WINDOW_MS = 24 * 3600_000;
const isOpen = (b: Bag) => !!b.last_dm_at && Date.now() - new Date(b.last_dm_at).getTime() < WINDOW_MS;

export function DirectQueue({ data, tenantId }: { data: IgData; tenantId: string }) {
  const [busy, setBusy] = useState<string | null>(null);

  const rows = useMemo(() => data.bags
    .filter((b) => !b.customer_phone && ['open', 'pending_phone', 'link_sent'].includes(b.status))
    .sort((a, b) => Number(a.status === 'link_sent') - Number(b.status === 'link_sent') || Number(isOpen(b)) - Number(isOpen(a))), [data.bags]);

  const call = async (b: Bag, action: 'send_now' | 'message' | 'mark_sent') => {
    const { data: r, error } = await supabase.functions.invoke('instagram-sales-processor', { body: { action, tenant_id: tenantId, bag_id: b.id } });
    if (error || r?.error) { toast.error(r?.error || error?.message); return null; }
    return r;
  };

  const run = async (b: Bag, fn: () => Promise<void>) => {
    setBusy(b.id);
    try { await fn(); } finally { setBusy(null); }
  };

  const send = (b: Bag) => run(b, async () => {
    const r = await call(b, 'send_now');
    if (!r) return;
    if (r.ok) toast.success(`Link enviado para @${b.username}`);
    else toast.warning('O Instagram recusou. Copie a mensagem e mande pelo app.');
    data.reload();
  });

  const copy = (b: Bag) => run(b, async () => {
    const r = await call(b, 'message');
    if (!r) return;
    try {
      await navigator.clipboard.writeText(r.message);
      toast.success('Mensagem copiada. Abra o Direct e cole.');
    } catch {
      window.prompt('Copie a mensagem:', r.message);
    }
  });

  const mark = (b: Bag) => run(b, async () => {
    if (await call(b, 'mark_sent')) { toast.success('Marcada como cobrada'); data.reload(); }
  });

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2"><MessageCircle className="h-4 w-4 text-purple-600" /> Cobrança pelo Direct ({rows.length})</CardTitle>
        <p className="text-xs text-muted-foreground">Clientes sem WhatsApp. Quem mandou mensagem nas últimas 24h recebe pelo sistema. Para as outras, o Instagram só deixa mandar pelo app: copie, abra o Direct, cole e marque como cobrada.</p>
      </CardHeader>
      <CardContent className="space-y-2 max-h-[520px] overflow-auto">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">Ninguém sem WhatsApp com pagamento pendente.</p>}
        {rows.map((b) => (
          <div key={b.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
            <div className="min-w-0 flex-1 basis-48">
              <div className="text-sm font-medium truncate">@{b.username}</div>
              <div className="text-xs text-muted-foreground">{b.items_count} peça(s) · {money(b.total_amount)}{b.status === 'link_sent' ? ` · cobrada ${dt(b.link_sent_at)}` : ''}</div>
              {isOpen(b) && <div className="text-xs font-medium text-green-700 dark:text-green-400">Mandou mensagem {dt(b.last_dm_at!)}: dá para enviar pelo sistema</div>}
            </div>
            {busy === b.id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            {isOpen(b) && <Button size="sm" onClick={() => send(b)} disabled={busy === b.id}><Send className="h-3.5 w-3.5" /> Enviar</Button>}
            <Button size="sm" variant="outline" onClick={() => copy(b)} disabled={busy === b.id}><Copy className="h-3.5 w-3.5" /> Copiar</Button>
            {b.username && (
              <Button size="sm" variant="outline" asChild>
                <a href={`https://ig.me/m/${encodeURIComponent(b.username.replace(/^@+/, ''))}`} target="_blank" rel="noreferrer"><ExternalLink className="h-3.5 w-3.5" /> Abrir Direct</a>
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => mark(b)} disabled={busy === b.id}><Check className="h-3.5 w-3.5" /> Cobrada</Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
