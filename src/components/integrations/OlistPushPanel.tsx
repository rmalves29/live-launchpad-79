/**
 * Olist ERP: envio de produtos do Cartzy para o Olist (paridade com o "enviar produto" do Bling).
 * Produto com o mesmo código no Olist só é vinculado; o resto é cadastrado como produto simples, sem estoque inicial
 * (o saldo continua vindo do Olist). Variações viram produtos simples. Também atualiza o preço dos produtos vinculados.
 */
/*
 * Quem usa: OlistIntegration (só aparece com a conta autorizada e ativa). Edge Function: olist-push-products
 * (actions: count, push, prices).
 */
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { Loader2, Upload, Tag } from 'lucide-react';

/** Painel "Produtos do Cartzy para o Olist". Recebe o tenantId (loja). */
export default function OlistPushPanel({ tenantId }: { tenantId: string }) {
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState('');
  const stopRef = useRef(false);

  /** Chama a Edge Function olist-push-products; lança erro se falhar. */
  async function call(body: Record<string, unknown>): Promise<any> {
    const { data, error } = await supabase.functions.invoke('olist-push-products', { body: { tenant_id: tenantId, ...body } });
    if (error) throw new Error((data as any)?.error || error.message || 'Erro ao falar com o servidor');
    if (data?.success === false) throw new Error(data?.error || 'O Olist recusou');
    return data;
  }

  // Quantos produtos estão vinculados e quantos estão sem vínculo
  const { data: counts, refetch } = useQuery({
    queryKey: ['olist-push-count', tenantId],
    queryFn: async () => (await call({ action: 'count' })) as { unlinked: number; linked: number },
    enabled: !!tenantId, retry: false,
  });

  // repete a ação em lotes pequenos (limite do Olist: 60 requisições/min) até acabar ou até o usuário parar
  async function loop(action: 'push' | 'prices') {
    if (action === 'push' && !window.confirm('Enviar ao Olist os produtos do Cartzy que ainda não têm vínculo? Os que já existem no Olist (mesmo código) só são vinculados.')) return;
    setBusy(action); stopRef.current = false;
    // a = cadastrados/atualizados, b = vinculados, c = pulados; "after" é o último id processado (paginação)
    // ATENÇÃO: "c" (pulados) é somado mas nunca aparece na tela.
    let after = 0, a = 0, b = 0, c = 0;
    const errors: string[] = [];
    try {
      // Até 400 lotes; para quando a função diz que acabou, quando o id não avança ou quando o usuário clica em Parar
      for (let i = 0; i < 400; i++) {
        const r = await call({ action, after_id: after });
        if (action === 'push') { a += r.created || 0; b += r.linked || 0; c += r.skipped || 0; setProgress(`${a} cadastrado(s), ${b} vinculado(s)...`); }
        else { a += r.updated || 0; setProgress(`${a} preço(s) atualizado(s)...`); }
        errors.push(...(r.errors || []));
        if (r.done || r.next_after_id === after) break;
        after = r.next_after_id;
        if (stopRef.current) break;
      }
      toast.success(action === 'push' ? `Pronto: ${a} cadastrado(s) e ${b} vinculado(s) no Olist.` : `Pronto: ${a} preço(s) atualizado(s) no Olist.`);
      if (errors.length) toast.error(`${errors.length} com erro. Ex.: ${errors[0]}`);
    } catch (e: any) {
      toast.error(e?.message || 'Erro');
    } finally {
      setBusy(''); setProgress(''); void refetch();
    }
  }

  // ===== Seção: Tela =====
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base"><Upload className="h-4 w-4" /> Produtos do Cartzy para o Olist</CardTitle>
          {counts && (
            <div className="flex gap-2">
              <Badge variant="secondary">{counts.linked} vinculados</Badge>
              <Badge variant={counts.unlinked ? 'default' : 'secondary'}>{counts.unlinked} sem vínculo</Badge>
            </div>
          )}
        </div>
        <CardDescription>
          Produto com o mesmo código no Olist só é vinculado. Os outros são cadastrados como produto simples, sem estoque inicial: o saldo continua vindo do Olist.
          Cada variação vira um produto simples. Nada é enviado sem você apertar o botão.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* Botões Enviar produtos / Atualizar preços / Parar */}
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => loop('push')} disabled={!!busy || !counts?.unlinked}>
            {busy === 'push' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}Enviar produtos sem vínculo
          </Button>
          <Button variant="outline" onClick={() => loop('prices')} disabled={!!busy || !counts?.linked}>
            {busy === 'prices' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Tag className="mr-2 h-4 w-4" />}Atualizar preços no Olist
          </Button>
          {busy && <Button variant="ghost" onClick={() => { stopRef.current = true; }}>Parar</Button>}
        </div>
        {progress && <p className="text-sm text-muted-foreground">{progress}</p>}
        <p className="text-xs text-muted-foreground">Vai em lotes pequenos por causa do limite do Olist (60 requisições por minuto). Pode levar alguns minutos em catálogos grandes.</p>
      </CardContent>
    </Card>
  );
}
