/**
 * AnnouncementPopup — janela de comunicados da plataforma para o lojista logado.
 * Mostra, um por vez, os comunicados ativos (tabela `announcements`, dentro da data de início/fim)
 * que o usuário ainda não marcou como lidos (tabela `announcement_dismissals`).
 * Comunicado pode ser texto, imagem ou vídeo do YouTube; em vídeo, conta os segundos assistidos
 * e grava pela função do banco `track_announcement_view` (a cada 15 s e ao fechar).
 * A janela não fecha clicando fora nem com Esc: só pelo botão "Marcar como lido".
 */
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useTenantContext } from '@/contexts/TenantContext';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

/** Formato de um comunicado vindo da tabela `announcements`. */
type Announcement = {
  id: string;
  title: string;
  body: string | null;
  type: 'text' | 'image' | 'video';
  media_url: string | null;
  youtube_url: string | null;
};

/** Pega o ID de 11 caracteres de um link do YouTube (watch, youtu.be, embed ou shorts). Devolve null se não achar. */
function extractYouTubeId(url: string): string | null {
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([A-Za-z0-9_-]{11})/,
  ];
  for (const p of patterns) {
    const m = url.match(p);
    if (m) return m[1];
  }
  return null;
}

/** Componente da janela. Não recebe nada; usa o usuário logado e a empresa atual. */
export function AnnouncementPopup() {
  const { user } = useAuth();
  const { tenant } = useTenantContext();
  // Fila de comunicados pendentes; o primeiro (queue[0]) é o que está na tela.
  const [queue, setQueue] = useState<Announcement[]>([]);
  const [saving, setSaving] = useState(false);
  const current = queue[0] ?? null;
  const secondsRef = useRef(0);
  // Guarda a empresa num ref para o contador de vídeo ler o valor mais recente sem reiniciar.
  const tenantRef = useRef(tenant);
  tenantRef.current = tenant;


  // Contabiliza tempo assistido enquanto o comunicado de vídeo está aberto
  useEffect(() => {
    if (!current || current.type !== 'video' || !user) return;
    secondsRef.current = 0;

    // Envia os segundos acumulados para o banco.
    const flush = async () => {
      if (secondsRef.current <= 0) return;
      await supabase.rpc('track_announcement_view' as any, {
        p_announcement_id: current.id,
        p_tenant_id: tenantRef.current?.id ?? null,
        p_tenant_name: tenantRef.current?.name ?? null,
        p_seconds: secondsRef.current,
      });
    };

    // Conta 1 segundo por vez só enquanto a aba está visível; envia a cada 15 s.
    const tick = setInterval(() => {
      if (document.visibilityState === 'visible') secondsRef.current += 1;
    }, 1000);
    const flushTimer = setInterval(flush, 15000);

    return () => {
      clearInterval(tick);
      clearInterval(flushTimer);
      flush();
    };
  }, [current, user]);


  // Ao logar: carrega os comunicados ativos e tira os que este usuário já leu.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      // Buscar comunicados ativos
      const nowIso = new Date().toISOString();
      const { data: anns, error } = await supabase
        .from('announcements')
        .select('id,title,body,type,media_url,youtube_url,is_active,starts_at,ends_at')
        .eq('is_active', true)
        .order('created_at', { ascending: false });
      if (error || !anns || cancelled) return;

      // Filtra pelo período de exibição (starts_at / ends_at).
      const valid = anns.filter((a: any) =>
        (!a.starts_at || a.starts_at <= nowIso) && (!a.ends_at || a.ends_at >= nowIso)
      );
      if (valid.length === 0) return;

      // Busca quais destes o usuário já dispensou.
      const ids = valid.map((a: any) => a.id);
      const { data: dismissed } = await supabase
        .from('announcement_dismissals')
        .select('announcement_id')
        .eq('user_id', user.id)
        .in('announcement_id', ids);
      const dismissedSet = new Set((dismissed || []).map((d: any) => d.announcement_id));
      const pending = valid.filter((a: any) => !dismissedSet.has(a.id));
      if (pending.length > 0 && !cancelled) setQueue(pending as Announcement[]);
    })();
    return () => { cancelled = true; };
  }, [user]);

  /** Marca o comunicado atual como lido e passa para o próximo da fila. */
  const dismiss = async () => {
    if (!current || !user || saving) return;
    setSaving(true);
    const { error } = await supabase.from('announcement_dismissals').insert({
      announcement_id: current.id,
      user_id: user.id,
    });
    setSaving(false);
    // Só remove o comunicado da fila se a marcação de leitura foi registrada
    // Código 23505 = já estava marcado (registro duplicado): pode tirar da fila do mesmo jeito.
    if (error && (error as any).code !== '23505') return;
    setQueue((q) => q.slice(1));
  };

  if (!current) return null;


  const ytId = current.type === 'video' && current.youtube_url ? extractYouTubeId(current.youtube_url) : null;

  return (
    <Dialog open={!!current}>
      <DialogContent
        className="max-w-2xl max-h-[90vh] overflow-y-auto [&>button]:hidden"
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{current.title}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Texto, imagem ou vídeo do comunicado */}
          {current.body && (
            <p className="text-sm text-foreground whitespace-pre-wrap">{current.body}</p>
          )}
          {current.type === 'image' && current.media_url && (
            <img src={current.media_url} alt={current.title} className="w-full rounded-lg" />
          )}
          {current.type === 'video' && ytId && (
            <div className="relative w-full" style={{ paddingBottom: '56.25%' }}>
              <iframe
                className="absolute inset-0 w-full h-full rounded-lg"
                src={`https://www.youtube.com/embed/${ytId}?autoplay=1`}
                title={current.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          )}
          {current.type === 'video' && !ytId && (
            <p className="text-sm text-destructive">URL de vídeo inválida.</p>
          )}
        </div>
        {/* Botão de leitura: única forma de fechar a janela */}
        <DialogFooter>
          <Button onClick={dismiss} disabled={saving}>
            {saving ? 'Salvando...' : 'Marcar como lido'}
          </Button>
        </DialogFooter>

      </DialogContent>
    </Dialog>
  );
}
