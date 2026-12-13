/**
 * MessageComposer — aba "Envio de Mensagens" do Fluxo de Envio (grupos VIP de WhatsApp).
 *
 * O que faz: monta e dispara (na hora ou agendado) mensagens para grupos de WhatsApp da loja:
 * texto, imagem, áudio, vídeo, vídeo redondo, enquete, carrossel de produtos e mensagem com botão.
 * Também permite uma sequência de mensagens extras (SequenceSteps), editar/cancelar envios pendentes
 * e cancelar agendados em lote.
 *
 * Quem usa: telas do Fluxo de Envio (src/pages/fluxo-envio/).
 * Banco: lê fe_groups (só grupos onde o número é admin), fe_campaigns, fe_campaign_groups,
 *   integration_whatsapp (para saber se é UazAPI); grava/edita/apaga em fe_messages.
 * Storage: sobe a mídia no bucket "product-images" (pasta <tenant_id>/).
 * Edge Functions: "fe-send-message" (envio imediato) e "fe-process-scheduled" (processa agendados/etapas).
 * Regras: carrossel e botão só existem na UazAPI; visualização única também depende da UazAPI
 *   (ou da liberação por loja em viewOnceEnabledFor).
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { checkVideoNoteFile } from '@/lib/video-note-check';
import { useTenant } from '@/hooks/useTenant';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { Send, Clock, Image, Music, Video, FileText, Loader2, Upload, X, Ban, Eye, Circle, Pencil, AtSign, BarChart3, Plus, Trash2, GalleryHorizontal, MousePointerClick } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import CarouselCardsEditor from './CarouselCardsEditor';
import { cleanCarouselCards, parseCarouselCards, validateCarousel, buildButtonCard, validateButtonMessage, BUTTON_TEXT_MAX, BUTTON_DEFAULT_TEXT, type CarouselCard } from '@/lib/fe-carousel';
import SequenceSteps, { canViewOnce, viewOnceEnabledFor, cleanStepPoll, stepDelaySeconds, validateStep, type SeqStep } from './SequenceSteps';

/** Grupo de WhatsApp da loja (tabela fe_groups) com a data do último envio calculada na tela. */
interface FeGroup {
  id: string;
  group_name: string;
  group_jid: string;
  last_sent_at?: string | null;
}

/** Campanha ativa (tabela fe_campaigns) — usada para mandar para todos os grupos de uma campanha. */
interface FeCampaign {
  id: string;
  name: string;
}

/** Componente principal da aba de envio. Não recebe props: usa a loja logada (useTenant). */
export default function MessageComposer() {
  // ===== Seção: Estado do formulário (tipo, texto, mídia, enquete, carrossel, botão, destino, modo) =====
  const { tenant } = useTenant();
  const { toast } = useToast();
  const [groups, setGroups] = useState<FeGroup[]>([]);
  const [campaigns, setCampaigns] = useState<FeCampaign[]>([]);
  const [loading, setLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [contentType, setContentType] = useState<'text' | 'image' | 'audio' | 'video' | 'video_note' | 'poll' | 'carousel' | 'button'>('text');
  const [editingMessage, setEditingMessage] = useState<any>(null);
  const [contentText, setContentText] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [pollMultiple, setPollMultiple] = useState(false);
  const [carouselCards, setCarouselCards] = useState<CarouselCard[]>([]);
  // Mensagem com botão: texto do botão (CTA) escrito na hora + link
  const [buttonText, setButtonText] = useState(BUTTON_DEFAULT_TEXT);
  const [buttonUrl, setButtonUrl] = useState('');
  const resetButton = () => { setButtonText(BUTTON_DEFAULT_TEXT); setButtonUrl(''); };
  const [viewOnce, setViewOnce] = useState(false);
  const [whatsappProvider, setWhatsappProvider] = useState<string | null>(null);
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [sendMode, setSendMode] = useState<'instant' | 'scheduled'>('instant');
  const [scheduledAt, setScheduledAt] = useState('');
  const [targetType, setTargetType] = useState<'groups' | 'campaign'>('groups');
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState('');
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [mentionAll, setMentionAll] = useState(false);
  const [groupSort, setGroupSort] = useState<'name' | 'last_sent'>('name');
  const [groupSearch, setGroupSearch] = useState('');
  const [extraSteps, setExtraSteps] = useState<SeqStep[]>([]);

  // Visualização única depende da UazAPI (Z-API não tem). Aparece para qualquer empresa com UazAPI ativa.
  useEffect(() => {
    if (!tenant) return;
    supabase.from('integration_whatsapp' as any).select('provider').eq('tenant_id', tenant.id).eq('is_active', true).maybeSingle()
      .then(({ data }) => setWhatsappProvider(((data as any)?.provider as string | undefined) ?? null));
  }, [tenant]);
  const viewOnceAvailable = whatsappProvider === 'uazapi' || viewOnceEnabledFor(tenant?.id);
  // Carrossel de produtos só existe na UazAPI.
  const carouselAvailable = whatsappProvider === 'uazapi';

  
  const [messages, setMessages] = useState<any[]>([]);
  // Todos os agendados (sem o limite de 20 do histórico), para poder cancelar em lote
  const [scheduledMsgs, setScheduledMsgs] = useState<any[]>([]);
  const [confirmBatch, setConfirmBatch] = useState<string | null>(null);
  const [cancellingBatch, setCancellingBatch] = useState(false);
  const [viewMessage, setViewMessage] = useState<any>(null);

  // ===== Seção: Carregamento dos dados (grupos, campanhas, histórico e agendados) =====
  /**
   * Busca tudo que a tela precisa de uma vez: grupos (só onde o número é admin), campanhas ativas,
   * últimos 20 envios (histórico), até 2000 envios já feitos (para saber o último envio de cada grupo)
   * e até 1000 mensagens pendentes (agendados).
   */
  const fetchData = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);
    const [grp, cmp, msgs, sentAgg, sched] = await Promise.all([
      supabase.from('fe_groups' as any).select('id, group_name, group_jid, is_admin').eq('tenant_id', tenant.id).eq('is_admin', true).order('group_name'),
      supabase.from('fe_campaigns' as any).select('id, name').eq('tenant_id', tenant.id).eq('is_active', true).order('name'),
      supabase.from('fe_messages' as any).select('*').eq('tenant_id', tenant.id).order('created_at', { ascending: false }).limit(20),
      supabase.from('fe_messages' as any).select('group_id, sent_at').eq('tenant_id', tenant.id).not('sent_at', 'is', null).order('sent_at', { ascending: false }).limit(2000),
      supabase.from('fe_messages' as any).select('id, group_id, campaign_id, content_type, content_text, carousel_cards, scheduled_at, created_at, sequence_step, delay_seconds').eq('tenant_id', tenant.id).eq('status', 'pending').order('scheduled_at', { ascending: true }).limit(1000),
    ]);
        // Como os envios vêm do mais novo para o mais velho, o primeiro de cada grupo é o último envio dele.
    const lastByGroup: Record<string, string> = {};
    ((sentAgg as any).data || []).forEach((r: any) => {
      if (r.group_id && !lastByGroup[r.group_id]) lastByGroup[r.group_id] = r.sent_at;
    });
    if (grp.data) setGroups((grp.data as any[]).map(g => ({ ...g, last_sent_at: lastByGroup[g.id] || null })));
    if (cmp.data) setCampaigns(cmp.data as any);
    if (msgs.data) setMessages(msgs.data as any);
    if ((sched as any).data) setScheduledMsgs((sched as any).data as any[]);
    setLoading(false);
  }, [tenant]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ===== Seção: Seleção de grupos e validações por tipo de mensagem =====
  /** Marca/desmarca um grupo na lista de destinos. */
  const toggleGroup = (id: string) => {
    setSelectedGroupIds(prev => prev.includes(id) ? prev.filter(g => g !== id) : [...prev, id]);
  };

  /** Opções da enquete sem espaços e sem linhas vazias. */
  const cleanPollOptions = () => pollOptions.map(o => o.trim()).filter(Boolean);
  /** Volta a enquete para 2 opções vazias e escolha única. */
  const resetPoll = () => { setPollOptions(['', '']); setPollMultiple(false); };
  /** Confere a enquete (pergunta, mínimo 2 opções, sem repetidas). Mostra aviso e devolve false se algo falhar. */
  const validatePoll = (): boolean => {
    const opts = cleanPollOptions();
    if (!contentText.trim()) {
      toast({ title: 'Escreva a pergunta da enquete', variant: 'destructive' });
      return false;
    }
    if (opts.length < 2) {
      toast({ title: 'A enquete precisa de pelo menos 2 opções', variant: 'destructive' });
      return false;
    }
    if (new Set(opts.map(o => o.toLowerCase())).size !== opts.length) {
      toast({ title: 'Há opções repetidas na enquete', variant: 'destructive' });
      return false;
    }
    return true;
  };

  /** Confere o carrossel: exige UazAPI e cartões válidos (regras em src/lib/fe-carousel). */
  const validateCarouselMessage = (): boolean => {
    if (!carouselAvailable) {
      toast({ title: 'Carrossel requer UazAPI', description: 'Conecte o WhatsApp pela UazAPI em Integrações para enviar carrossel.', variant: 'destructive' });
      return false;
    }
    const err = validateCarousel(carouselCards);
    if (err) {
      toast({ title: err, variant: 'destructive' });
      return false;
    }
    return true;
  };

  /** Confere a mensagem com botão: exige UazAPI, texto e link válidos. */
  const validateButtonMsg = (): boolean => {
    if (!carouselAvailable) {
      toast({ title: 'Mensagem com botão requer UazAPI', description: 'Conecte o WhatsApp pela UazAPI em Integrações para enviar botão.', variant: 'destructive' });
      return false;
    }
    const err = validateButtonMessage(contentText, buttonText, buttonUrl);
    if (err) { toast({ title: err, variant: 'destructive' }); return false; }
    return true;
  };
  // O que vai em carousel_cards para cada tipo
  const cardsFor = (type: string) =>
    type === 'carousel' ? cleanCarouselCards(carouselCards) : type === 'button' ? [buildButtonCard(buttonText, buttonUrl, mediaUrl)] : null;

  /** Tipos de arquivo aceitos no seletor, por tipo de mensagem. */
  const acceptMap: Record<string, string> = {
    button: 'image/*',
    image: 'image/*',
    audio: 'audio/*',
    video: 'video/*',
    video_note: 'video/*',
  };

  // ===== Seção: Upload de mídia =====
  /** Sobe o arquivo escolhido no Storage (bucket product-images) e guarda a URL pública em mediaUrl. */
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !tenant) return;

    // Vídeo redondo: bloqueia arquivo pesado ou em HEVC antes de subir (senão chega em branco no WhatsApp)
    if (contentType === 'video_note') {
      const problem = await checkVideoNoteFile(file);
      if (problem) {
        toast({ title: 'Vídeo não serve para vídeo redondo', description: problem, variant: 'destructive' });
        if (fileInputRef.current) fileInputRef.current.value = '';
        return;
      }
    }

    setMediaFile(file);
    setUploading(true);

        // Nome do arquivo: <tenant_id>/<timestamp>.<extensão>
    try {
      const ext = file.name.split('.').pop() || 'bin';
      const path = `${tenant.id}/${Date.now()}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from('product-images')
        .upload(path, file, { upsert: true });

      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage
        .from('product-images')
        .getPublicUrl(path);

      setMediaUrl(urlData.publicUrl);
      toast({ title: 'Arquivo enviado com sucesso' });
    } catch (err: any) {
      toast({ title: 'Erro ao enviar arquivo', description: err.message, variant: 'destructive' });
      setMediaFile(null);
    }
    setUploading(false);
  };

  /** Limpa o arquivo/URL de mídia e o campo de arquivo. */
  const clearMedia = () => {
    setMediaFile(null);
    setMediaUrl('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Traduz o erro do provedor de WhatsApp para algo que o lojista entende.
  const friendlyError = (raw?: string | null) => {
    if (!raw) return null;
    const t = raw.toLowerCase();
    if (t.includes('not participating')) return 'O número de WhatsApp conectado não participa mais deste grupo (saiu ou foi removido). Entre de novo no grupo ou atualize a lista de grupos.';
    if (t.includes('not admin') || t.includes('forbidden') || t.includes('not-authorized')) return 'O número conectado não tem permissão para enviar neste grupo (precisa ser administrador).';
    if (t.includes('rate') || t.includes('429')) return 'O WhatsApp limitou os envios por excesso de mensagens seguidas. Tente novamente mais tarde.';
    if (t.includes('disconnected') || t.includes('not connected')) return 'O WhatsApp está desconectado. Reconecte em Integrações.';
    return raw;
  };

  // ===== Seção: Cancelamento de envios pendentes =====
  /**
   * Cancela UM envio pendente apagando a linha de fe_messages (só se ainda estiver 'pending').
   * Se nada foi apagado, a mensagem já começou a ser enviada.
   */
  const cancelPendingMessage = async (messageId: string) => {
    const { error, count } = await supabase
      .from('fe_messages' as any)
      .delete({ count: 'exact' } as any)
      .eq('id', messageId)
      .eq('status', 'pending');

    if (error) {
      toast({ title: 'Erro ao cancelar', description: error.message, variant: 'destructive' });
      return;
    }

    if (!count) {
      toast({ title: 'A mensagem já começou a ser enviada', variant: 'destructive' });
      fetchData();
      return;
    }

    if (viewMessage?.id === messageId) {
      setViewMessage(null);
    }

    toast({ title: 'Envio cancelado' });
    fetchData();
  };

  // Agrupa agendados iguais (mesmo horário, texto e campanha) para cancelar um lote de uma vez.
  const scheduledBatches = (() => {
    const map = new Map<string, { key: string; scheduled_at: string; text: string; type: string; step: number; delay: number; ids: string[]; groupIds: string[]; cards: number }>();
    for (const m of scheduledMsgs) {
      const key = [m.scheduled_at, m.campaign_id || '', m.content_type, m.sequence_step || 1, (m.content_text || '').slice(0, 80), JSON.stringify(parseCarouselCards(m.carousel_cards))].join('|');
      const b = map.get(key) || { key, scheduled_at: m.scheduled_at, text: m.content_text || '', type: m.content_type, step: m.sequence_step || 1, delay: m.delay_seconds || 0, ids: [], groupIds: [], cards: Array.isArray(m.carousel_cards) ? m.carousel_cards.length : 0 };
      b.ids.push(m.id);
      if (m.group_id) b.groupIds.push(m.group_id);
      map.set(key, b);
    }
    return Array.from(map.values()).sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime());
  })();

  /** Cancela vários envios pendentes de uma vez (apaga as linhas ainda 'pending' de fe_messages). */
  const cancelBatchMessages = async (ids: string[]) => {
    setCancellingBatch(true);
    const { error, count } = await supabase
      .from('fe_messages' as any)
      .delete({ count: 'exact' } as any)
      .in('id', ids)
      .eq('status', 'pending');
    setCancellingBatch(false);
    setConfirmBatch(null);
    if (error) {
      toast({ title: 'Erro ao cancelar', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: `${count ?? ids.length} envio(s) cancelado(s)` });
    fetchData();
  };

  // ===== Seção: Envio (imediato ou agendado) =====
  /**
   * Botão "Enviar Agora"/"Agendar Envio": valida tudo, descobre os grupos de destino, grava uma linha
   * em fe_messages por grupo (e mais linhas para cada etapa extra da sequência) e, se for imediato,
   * chama a função fe-send-message. Se for agendado, o processador fe-process-scheduled envia depois.
   */
  const handleSend = async () => {
    if (!tenant) return;
    // Trava imediata contra clique duplo (o state 'sending' demora um render para refletir)
    if (sendingRef.current) return;
        // Validação do conteúdo conforme o tipo
    if (contentType === 'text' && !contentText.trim()) {
      toast({ title: 'Escreva uma mensagem', variant: 'destructive' });
      return;
    }

    if (contentType === 'poll') {
      if (!validatePoll()) return;
    } else if (contentType === 'carousel') {
      if (!validateCarouselMessage()) return;
    } else if (contentType === 'button') {
      if (!validateButtonMsg()) return;
    } else if (contentType !== 'text' && !mediaUrl) {
      toast({ title: 'Anexe um arquivo para enviar', variant: 'destructive' });
      return;
    }

        // Validação de cada etapa extra da sequência
    for (let i = 0; i < extraSteps.length; i++) {
      const err = validateStep(extraSteps[i], i);
      if (err) { toast({ title: err, variant: 'destructive' }); return; }
    }

        // Descobre os grupos de destino: os marcados na lista ou todos os grupos da campanha escolhida
    let targetGroupIds: string[] = [];

    if (targetType === 'groups') {
      if (selectedGroupIds.length === 0) {
        toast({ title: 'Selecione pelo menos um grupo', variant: 'destructive' });
        return;
      }
      targetGroupIds = selectedGroupIds;
    } else {
      if (!selectedCampaignId) {
        toast({ title: 'Selecione uma campanha', variant: 'destructive' });
        return;
      }
      const { data: cgs } = await supabase
        .from('fe_campaign_groups' as any)
        .select('group_id')
        .eq('campaign_id', selectedCampaignId);
      targetGroupIds = (cgs || []).map((cg: any) => cg.group_id);
      if (targetGroupIds.length === 0) {
        toast({ title: 'Campanha sem grupos associados', variant: 'destructive' });
        return;
      }
    }

    if (sendMode === 'scheduled' && !scheduledAt) {
      toast({ title: 'Defina data/hora do agendamento', variant: 'destructive' });
      return;
    }

    sendingRef.current = true;
    setSending(true);

    try {
            // Etapa 1: uma linha por grupo. Imediato entra como 'sending'; agendado como 'pending'.
      const sequenceId = extraSteps.length > 0 ? crypto.randomUUID() : null;
      const messagesToInsert = targetGroupIds.map(gid => ({
        tenant_id: tenant.id,
        sequence_id: sequenceId,
        sequence_step: 1,
        group_id: gid,
        campaign_id: targetType === 'campaign' ? selectedCampaignId : null,
        content_type: contentType,
        content_text: contentText || null,
        media_url: contentType === 'carousel' ? null : (mediaUrl || null),
        carousel_cards: cardsFor(contentType),
        view_once: viewOnceAvailable && canViewOnce(contentType) && viewOnce,
        poll_options: contentType === 'poll' ? cleanPollOptions() : null,
        poll_selectable_count: contentType === 'poll' ? (pollMultiple ? cleanPollOptions().length : 1) : null,
        status: sendMode === 'scheduled' ? 'pending' : 'sending',
        scheduled_at: sendMode === 'scheduled' ? new Date(scheduledAt).toISOString() : null,
      }));

      const { data: insertedMessages, error } = await supabase
        .from('fe_messages' as any)
        .insert(messagesToInsert as any)
        .select('id, group_id');
      if (error) throw error;

      // Mensagens seguintes: cada uma depende da anterior do MESMO grupo e espera o tempo definido
      // depois que a anterior for enviada (o processador respeita a espera com precisão de segundos).
      if (extraSteps.length > 0 && sequenceId) {
        const baseMs = sendMode === 'scheduled' ? new Date(scheduledAt).getTime() : Date.now();
        let prevByGroup = new Map<string, string>((insertedMessages as any[]).map((m: any) => [m.group_id, m.id]));
        let cumulative = 0;
        for (let i = 0; i < extraSteps.length; i++) {
          const st = extraSteps[i];
          const delay = stepDelaySeconds(st);
          cumulative += delay;
          const rows = targetGroupIds.map(gid => ({
            tenant_id: tenant.id,
            sequence_id: sequenceId,
            sequence_step: i + 2,
            depends_on: prevByGroup.get(gid) || null,
            delay_seconds: delay,
            group_id: gid,
            campaign_id: targetType === 'campaign' ? selectedCampaignId : null,
            content_type: st.contentType,
            content_text: st.text || null,
            media_url: st.mediaUrl || null,
            view_once: viewOnceAvailable && canViewOnce(st.contentType) && st.viewOnce,
            poll_options: st.contentType === 'poll' ? cleanStepPoll(st) : null,
            poll_selectable_count: st.contentType === 'poll' ? (st.pollMultiple ? cleanStepPoll(st).length : 1) : null,
            status: 'pending',
            scheduled_at: new Date(baseMs + cumulative * 1000).toISOString(),
          }));
          const { data: stepRows, error: stepErr } = await supabase
            .from('fe_messages' as any)
            .insert(rows as any)
            .select('id, group_id');
          if (stepErr) throw stepErr;
          prevByGroup = new Map<string, string>((stepRows as any[]).map((m: any) => [m.group_id, m.id]));
        }
      }

            // Imediato: pede para a função fe-send-message enviar agora (async: true = ela responde antes de terminar)
      if (sendMode === 'instant') {
        const { error: fnError } = await supabase.functions.invoke('fe-send-message', {
          body: {
            tenant_id: tenant.id,
            group_ids: targetGroupIds,
            content_type: contentType,
            content_text: contentText,
            media_url: mediaUrl,
            poll_options: contentType === 'poll' ? cleanPollOptions() : undefined,
            poll_selectable_count: contentType === 'poll' ? (pollMultiple ? cleanPollOptions().length : 1) : undefined,
            carousel_cards: cardsFor(contentType) ?? undefined,
            mention_all: mentionAll,
            message_ids: targetGroupIds.map(gid => (insertedMessages as any[] | null)?.find(m => m.group_id === gid)?.id),
            async: true,
          },
        });
        if (fnError) throw fnError;
        // Aciona já o processador das etapas seguintes (ele fica de plantão ~55 s, sem esperar o cron)
        if (extraSteps.length > 0) {
          supabase.functions.invoke('fe-process-scheduled', { body: {} }).catch((e) => console.warn('Auto-trigger fe-process-scheduled failed:', e));
        }
      } else {
        // Trigger scheduled processor immediately so messages don't wait for cron
        const scheduledTime = new Date(scheduledAt).getTime();
        const now = Date.now();
        if (scheduledTime <= now + 60000) {
          // If scheduled within the next minute, trigger processor right away
          setTimeout(async () => {
            try {
              await supabase.functions.invoke('fe-process-scheduled', { body: {} });
            } catch (e) { console.warn('Auto-trigger fe-process-scheduled failed:', e); }
          }, Math.max(0, scheduledTime - now));
        }
      }

            // Sucesso: limpa o formulário e recarrega a lista
      toast({
        title: sendMode === 'instant'
          ? (extraSteps.length > 0 ? 'Sequência iniciada!' : 'Mensagens enviadas!')
          : (extraSteps.length > 0 ? 'Sequência agendada!' : 'Mensagens agendadas!'),
      });
      setExtraSteps([]);
      setContentText('');
      resetPoll();
      setCarouselCards([]);
      resetButton();
      setMentionAll(false);
      clearMedia();
      setSelectedGroupIds([]);
      fetchData();
    } catch (err: any) {
      toast({ title: 'Erro ao enviar', description: err.message, variant: 'destructive' });
    }
    sendingRef.current = false;
    setSending(false);
  };

  // ===== Seção: Edição de mensagem pendente =====
  /** Ícone mostrado para cada tipo de mensagem. */
  const contentTypeIcon: Record<string, React.ReactNode> = {
    text: <FileText className="h-4 w-4" />,
    image: <Image className="h-4 w-4" />,
    audio: <Music className="h-4 w-4" />,
    video: <Video className="h-4 w-4" />,
    video_note: <Circle className="h-4 w-4" />,
    poll: <BarChart3 className="h-4 w-4" />,
    carousel: <GalleryHorizontal className="h-4 w-4" />,
    button: <MousePointerClick className="h-4 w-4" />,
  };

  /** Carrega uma mensagem pendente no formulário para editar (texto, mídia, enquete, carrossel, botão, horário). */
  const startEditMessage = (m: any) => {
    setEditingMessage(m);
    setContentType(m.content_type);
    setContentText(m.content_text || '');
    setMediaUrl(m.media_url || '');
    setViewOnce(!!m.view_once);
    if (m.content_type === 'poll') {
      const opts: string[] = Array.isArray(m.poll_options) ? m.poll_options : [];
      setPollOptions(opts.length >= 2 ? opts : ['', '']);
      setPollMultiple((m.poll_selectable_count || 1) > 1);
    } else {
      resetPoll();
    }
    setCarouselCards(m.content_type === 'carousel' ? parseCarouselCards(m.carousel_cards) : []);
    if (m.content_type === 'button') {
      const b = parseCarouselCards(m.carousel_cards)[0];
      setButtonText(b?.button_text || BUTTON_DEFAULT_TEXT);
      setButtonUrl(b?.product_url || '');
    } else resetButton();
    setSendMode(m.scheduled_at ? 'scheduled' : 'instant');
    if (m.scheduled_at) {
            // Converte o horário salvo (UTC) para o formato local do campo datetime-local
      const d = new Date(m.scheduled_at);
      const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      setScheduledAt(local);
    }
    toast({ title: 'Editando mensagem pendente' });
  };

  /** Salva a edição na linha de fe_messages (só se ela ainda estiver 'pending'). */
  const saveEditMessage = async () => {
    if (!editingMessage) return;
    if (contentType === 'poll' && !validatePoll()) return;
    if (contentType === 'carousel' && !validateCarouselMessage()) return;
    if (contentType === 'button' && !validateButtonMsg()) return;
    setSending(true);
    try {
      const updateData: any = {
        content_type: contentType,
        content_text: contentText || null,
        media_url: contentType === 'carousel' ? null : (mediaUrl || null),
        carousel_cards: cardsFor(contentType),
        ...(viewOnceAvailable ? { view_once: canViewOnce(contentType) && viewOnce } : {}),
        poll_options: contentType === 'poll' ? cleanPollOptions() : null,
        poll_selectable_count: contentType === 'poll' ? (pollMultiple ? cleanPollOptions().length : 1) : null,
                // ATENÇÃO: se mudar para "Imediato" ao editar, scheduled_at vira null mas o status segue 'pending' e nada chama fe-send-message aqui.
        scheduled_at: sendMode === 'scheduled' && scheduledAt ? new Date(scheduledAt).toISOString() : null,
      };
      const { error } = await supabase.from('fe_messages' as any).update(updateData).eq('id', editingMessage.id).eq('status', 'pending');
      if (error) throw error;
      toast({ title: 'Mensagem atualizada!' });
      setEditingMessage(null);
      setContentText('');
      setViewOnce(false);
      resetPoll();
      setCarouselCards([]);
      resetButton();
      clearMedia();
      fetchData();
    } catch (err: any) {
      toast({ title: 'Erro ao salvar', description: err.message, variant: 'destructive' });
    }
    setSending(false);
  };

  /** Cores da etiqueta de status (pendente, enviando, enviado, falhou). */
  const statusColors: Record<string, string> = {
    pending: 'bg-muted text-muted-foreground',
    sending: 'bg-warning/20 text-warning',
    sent: 'bg-success/20 text-success',
    failed: 'bg-destructive/20 text-destructive',
  };

  // ===== Seção: Tela (formulário à esquerda; agendados, histórico e detalhes à direita) =====
  return (
    <div className="space-y-6">
            {/* Título e busca de grupo pelo nome */}
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-lg font-semibold text-foreground">Envio de Mensagens</h3>
        <div className="flex-1 max-w-sm">
          <Input
            placeholder="Buscar grupo pelo nome..."
            value={groupSearch}
            onChange={(e) => setGroupSearch(e.target.value)}
            className="h-9"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardContent className="pt-6 space-y-4">
            {/* Content type */}
            <div>
              <Label>Tipo de conteúdo</Label>
              <div className="flex flex-wrap gap-2 mt-1">
                {([
                  { key: 'text', label: 'Texto' },
                  { key: 'image', label: 'Imagem' },
                  { key: 'audio', label: 'Áudio' },
                  { key: 'video', label: 'Vídeo' },
                  { key: 'video_note', label: 'Vídeo Redondo' },
                  { key: 'poll', label: 'Enquete' },
                  { key: 'carousel', label: 'Carrossel' },
                  { key: 'button', label: 'Botão' },
                ] as const).map(t => (
                  <Button key={t.key} variant={contentType === t.key ? 'default' : 'outline'} size="sm"
                    disabled={(t.key === 'carousel' || t.key === 'button') && !carouselAvailable && contentType !== t.key}
                    title={(t.key === 'carousel' || t.key === 'button') && !carouselAvailable ? 'Requer WhatsApp conectado pela UazAPI' : undefined}
                    onClick={() => { setContentType(t.key); clearMedia(); setMentionAll(false); if (!canViewOnce(t.key)) setViewOnce(false); }}>
                    {contentTypeIcon[t.key]}
                    <span className="ml-1">{t.label}</span>
                  </Button>
                ))}
              </div>
              <p className={`text-xs mt-1.5 ${(contentType === 'carousel' || contentType === 'button') && !carouselAvailable ? 'text-destructive' : 'text-muted-foreground'}`}>
                {carouselAvailable
                  ? 'Carrossel: vários produtos lado a lado, cada um com foto e botão. Botão: uma mensagem com um botão de link e o texto que você quiser. Só com o WhatsApp conectado pela UazAPI.'
                  : 'Carrossel e Botão requerem UazAPI: ficam disponíveis quando o WhatsApp da loja está conectado pela UazAPI (em Integrações).'}
              </p>
            </div>

            {/* Text */}
            <div>
              <Label>{contentType === 'poll' ? 'Pergunta da enquete' : contentType === 'carousel' ? 'Texto antes do carrossel (opcional)' : 'Mensagem'}</Label>
              <Textarea placeholder={contentType === 'poll' ? 'Ex: Qual coleção você quer ver na live?' : contentType === 'carousel' ? 'Ex: Confira as novidades de hoje' : 'Digite sua mensagem...'} value={contentText}
                onChange={(e) => setContentText(e.target.value)} rows={contentType === 'poll' || contentType === 'carousel' ? 2 : 4} />
            </div>

            {/* Mensagem com botão: CTA escrito na hora */}
            {contentType === 'button' && (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="btn-text">Texto do botão</Label>
                    <span className={`text-[11px] ${buttonText.trim().length > BUTTON_TEXT_MAX ? 'text-destructive' : 'text-muted-foreground'}`}>{buttonText.trim().length}/{BUTTON_TEXT_MAX}</span>
                  </div>
                  <Input id="btn-text" value={buttonText} maxLength={BUTTON_TEXT_MAX} placeholder="Ex.: Quero o meu, Garantir agora, Comprar"
                    onChange={(e) => setButtonText(e.target.value)} />
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {['Comprar', 'Quero o meu', 'Garantir agora', 'Ver produto', 'Comprar com desconto'].map((s) => (
                      <Button key={s} type="button" size="sm" variant="secondary" className="h-6 text-[11px] px-2" onClick={() => setButtonText(s)}>{s}</Button>
                    ))}
                  </div>
                </div>
                <div>
                  <Label htmlFor="btn-url">Link do botão</Label>
                  <Input id="btn-url" value={buttonUrl} placeholder="https://..." onChange={(e) => setButtonUrl(e.target.value)} />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Prévia</Label>
                  <div className="mt-1 max-w-xs rounded-lg bg-[#dcf8c6] dark:bg-emerald-900/40 p-2 text-sm text-foreground shadow-sm">
                    {mediaUrl && <img src={mediaUrl} alt="" className="mb-1.5 rounded max-h-40 w-full object-cover" />}
                    <p className="whitespace-pre-wrap break-words">{contentText || 'Sua mensagem aparece aqui'}</p>
                    <div className="mt-2 border-t border-black/10 pt-1.5 text-center text-sky-700 dark:text-sky-300 font-medium">↗ {buttonText.trim() || 'Texto do botão'}</div>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1">Em alguns aparelhos e no WhatsApp Web o botão não aparece em grupos; por isso o link também vai no fim do texto.</p>
                </div>
              </div>
            )}

            {/* Carousel cards */}
            {contentType === 'carousel' && tenant && (
              <CarouselCardsEditor cards={carouselCards} onChange={setCarouselCards} tenantId={tenant.id} />
            )}

            {/* Poll options */}
            {contentType === 'poll' && (
              <div className="space-y-2">
                <Label>Opções (de 2 a 12)</Label>
                {pollOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <Input
                      placeholder={`Opção ${idx + 1}`}
                      value={opt}
                      maxLength={100}
                      onChange={(e) => setPollOptions(prev => prev.map((o, i) => i === idx ? e.target.value : o))}
                    />
                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0"
                      disabled={pollOptions.length <= 2}
                      onClick={() => setPollOptions(prev => prev.filter((_, i) => i !== idx))}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
                <Button type="button" variant="outline" size="sm" disabled={pollOptions.length >= 12}
                  onClick={() => setPollOptions(prev => [...prev, ''])}>
                  <Plus className="h-4 w-4 mr-1" />Adicionar opção
                </Button>
                <div className="flex items-center gap-2 p-2 rounded-lg border border-border bg-muted/30">
                  <Checkbox checked={pollMultiple} onCheckedChange={(v) => setPollMultiple(!!v)} id="poll-multiple" />
                  <label htmlFor="poll-multiple" className="text-sm font-medium text-foreground cursor-pointer">
                    Permitir selecionar mais de uma opção
                  </label>
                </div>
              </div>
            )}

            {/* Mention toggle */}
            {contentType !== 'poll' && contentType !== 'carousel' && contentType !== 'button' && (
            <div className="flex items-center gap-2 p-2 rounded-lg border border-border bg-muted/30">
              <Checkbox checked={mentionAll} onCheckedChange={(v) => setMentionAll(!!v)} id="mention-all" />
              <label htmlFor="mention-all" className="text-sm font-medium text-foreground flex items-center gap-1.5 cursor-pointer">
                <AtSign className="h-4 w-4 text-primary" />
                Mencionar todos os participantes
              </label>
              <span className="text-xs text-muted-foreground ml-auto">Marca todos com @</span>
            </div>
            )}




            {/* Visualização única (só imagem, vídeo e áudio) */}
            {viewOnceAvailable && (
              <div className={`flex items-center gap-2 p-2 rounded-lg border border-border bg-muted/30 ${canViewOnce(contentType) ? '' : 'opacity-60'}`}>
                <Checkbox checked={canViewOnce(contentType) && viewOnce} disabled={!canViewOnce(contentType)} onCheckedChange={(v) => setViewOnce(!!v)} id="view-once" />
                <label htmlFor="view-once" className={`text-sm font-medium text-foreground flex items-center gap-1.5 ${canViewOnce(contentType) ? 'cursor-pointer' : 'cursor-not-allowed'}`}>
                  <Eye className="h-4 w-4 text-primary" />
                  Visualização única
                </label>
                <span className="text-xs text-muted-foreground ml-auto text-right">
                  {canViewOnce(contentType) ? 'Abre uma vez e some' : 'Só imagem, vídeo e áudio'}
                </span>
              </div>
            )}

            {/* File upload for media */}
            {contentType !== 'text' && contentType !== 'poll' && contentType !== 'carousel' && (
              <div>
                <Label>{contentType === 'button' ? 'Imagem (opcional)' : contentType === 'image' ? 'Imagem' : contentType === 'audio' ? 'Áudio' : contentType === 'video_note' ? 'Vídeo (será enviado redondo)' : 'Vídeo'}</Label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={acceptMap[contentType]}
                  onChange={handleFileSelect}
                  className="hidden"
                />
                {mediaFile ? (
                  <div className="flex items-center gap-2 mt-1 p-3 rounded-lg border border-border bg-muted/30">
                    {contentTypeIcon[contentType]}
                    <span className="text-sm text-foreground truncate flex-1">{mediaFile.name}</span>
                    {uploading ? (
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                    ) : (
                      <Button variant="ghost" size="icon" className="h-6 w-6" onClick={clearMedia}>
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ) : (
                  <Button variant="outline" className="w-full mt-1" onClick={() => fileInputRef.current?.click()}>
                    <Upload className="h-4 w-4 mr-2" />
                    Selecionar {contentType === 'image' || contentType === 'button' ? 'imagem' : contentType === 'audio' ? 'áudio' : 'vídeo'}
                  </Button>
                )}
              </div>
            )}

                        {/* Mensagens extras da sequência (não aparece durante edição) */}
            {!editingMessage && tenant && (
              <SequenceSteps steps={extraSteps} onChange={setExtraSteps} tenantId={tenant.id} viewOnceAvailable={viewOnceAvailable} />
            )}

            {/* Target */}
            <div>
              <Label>Enviar para</Label>
              <Select value={targetType} onValueChange={(v: any) => setTargetType(v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="groups">Grupos específicos</SelectItem>
                  <SelectItem value="campaign">Campanha</SelectItem>
                </SelectContent>
              </Select>
            </div>

                        {/* Lista de grupos (com ordenação e busca) ou seleção de campanha */}
            {targetType === 'groups' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-muted-foreground">Ordenar por</Label>
                  <div className="flex gap-1">
                    <Button type="button" size="sm" variant={groupSort === 'name' ? 'default' : 'outline'} className="h-7 text-xs" onClick={() => setGroupSort('name')}>Nome</Button>
                    <Button type="button" size="sm" variant={groupSort === 'last_sent' ? 'default' : 'outline'} className="h-7 text-xs" onClick={() => setGroupSort('last_sent')}>Últimos enviados</Button>
                  </div>
                </div>
                <div className="max-h-[200px] overflow-y-auto space-y-1">
                  {[...groups].filter(g => (g.group_name || '').toLowerCase().includes(groupSearch.trim().toLowerCase())).sort((a, b) => {
                    if (groupSort === 'name') return a.group_name.localeCompare(b.group_name);
                    const ta = a.last_sent_at ? new Date(a.last_sent_at).getTime() : 0;
                    const tb = b.last_sent_at ? new Date(b.last_sent_at).getTime() : 0;
                    return tb - ta;
                  }).map(g => (
                    <div key={g.id} className="flex items-center gap-2 p-1.5 rounded hover:bg-muted/50">
                      <Checkbox checked={selectedGroupIds.includes(g.id)} onCheckedChange={() => toggleGroup(g.id)} />
                      <span className="text-sm flex-1">{g.group_name}</span>
                      {g.last_sent_at && (
                        <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                          {new Date(g.last_sent_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

            ) : (
              <Select value={selectedCampaignId} onValueChange={setSelectedCampaignId}>
                <SelectTrigger><SelectValue placeholder="Selecione campanha" /></SelectTrigger>
                <SelectContent>
                  {campaigns.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )}

            {/* Send mode */}
            <div>
              <Label>Modo de envio</Label>
              <div className="flex gap-2 mt-1">
                <Button variant={sendMode === 'instant' ? 'default' : 'outline'} size="sm"
                  onClick={() => setSendMode('instant')}>
                  <Send className="h-4 w-4 mr-1" />Imediato
                </Button>
                <Button variant={sendMode === 'scheduled' ? 'default' : 'outline'} size="sm"
                  onClick={() => setSendMode('scheduled')}>
                  <Clock className="h-4 w-4 mr-1" />Agendado
                </Button>
              </div>
            </div>

                        {/* Campo de data/hora do agendamento */}
            {sendMode === 'scheduled' && (
              <div>
                <Label>Data e hora</Label>
                <Input type="datetime-local" value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)} />
              </div>
            )}

                        {/* Botões: salvar edição/cancelar edição ou enviar/agendar */}
            {editingMessage ? (
              <div className="flex gap-2">
                <Button onClick={saveEditMessage} disabled={sending || uploading} className="flex-1">
                  {sending ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Pencil className="h-4 w-4 mr-1" />}
                  Salvar Edição
                </Button>
                <Button variant="outline" onClick={() => { setEditingMessage(null); setContentText(''); resetPoll(); setCarouselCards([]); resetButton(); clearMedia(); }}>
                  Cancelar
                </Button>
              </div>
            ) : (
              <Button onClick={handleSend} disabled={sending || uploading} className="w-full">
                {sending ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Send className="h-4 w-4 mr-1" />}
                {sendMode === 'instant' ? 'Enviar Agora' : 'Agendar Envio'}
              </Button>
            )}
          </CardContent>
        </Card>

        {/* Agendados: todos, com cancelamento em lote */}
        {scheduledBatches.length > 0 && (
          <Card>
            <CardContent className="pt-6">
              <div className="flex items-center justify-between mb-3">
                <h4 className="font-medium text-foreground">Envios agendados ({scheduledMsgs.length})</h4>
                {scheduledMsgs.length > 1 && (
                  confirmBatch === '__all__' ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">Cancelar todos os {scheduledMsgs.length}?</span>
                      <Button size="sm" variant="destructive" disabled={cancellingBatch} onClick={() => cancelBatchMessages(scheduledMsgs.map((m: any) => m.id))}>Sim, cancelar todos</Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmBatch(null)}>Voltar</Button>
                    </div>
                  ) : (
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => setConfirmBatch('__all__')}>
                      <Ban className="h-3 w-3 mr-1" />Cancelar todos
                    </Button>
                  )
                )}
              </div>
              <div className="space-y-2 max-h-[400px] overflow-y-auto">
                {scheduledBatches.map((b) => {
                  const names = b.groupIds.map((gid) => groups.find((g: any) => g.id === gid)?.group_name).filter(Boolean) as string[];
                  return (
                    <div key={b.key} className="p-3 rounded-lg border border-border bg-card">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        {contentTypeIcon[b.type as keyof typeof contentTypeIcon]}
                        <Badge className={statusColors.pending}>pending</Badge>
                        {b.step > 1 && <Badge variant="outline">Mensagem {b.step} · {b.delay >= 60 && b.delay % 60 === 0 ? `${b.delay / 60} min` : `${b.delay} s`} depois da anterior</Badge>}
                        <span className="text-xs text-muted-foreground">
                          <Clock className="h-3 w-3 inline mr-1" />
                          {new Date(b.scheduled_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}
                        </span>
                        {b.type === 'carousel' && <Badge variant="outline">Carrossel · {b.cards} cartões</Badge>}
                        <Badge variant="secondary" className="ml-auto">{b.ids.length} grupo(s)</Badge>
                      </div>
                      {b.text && <p className="text-sm text-foreground line-clamp-2">{b.text}</p>}
                      {names.length > 0 && (
                        <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{names.slice(0, 6).join(' · ')}{names.length > 6 ? ` e mais ${names.length - 6}` : ''}</p>
                      )}
                      <div className="mt-2">
                        {confirmBatch === b.key ? (
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-muted-foreground">Cancelar este envio em {b.ids.length} grupo(s)?</span>
                            <Button size="sm" variant="destructive" disabled={cancellingBatch} onClick={() => cancelBatchMessages(b.ids)}>Sim, cancelar</Button>
                            <Button size="sm" variant="ghost" onClick={() => setConfirmBatch(null)}>Voltar</Button>
                          </div>
                        ) : (
                          <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive hover:text-destructive" onClick={() => setConfirmBatch(b.key)}>
                            <Ban className="h-3 w-3 mr-1" />Cancelar este envio{b.ids.length > 1 ? ` (${b.ids.length} grupos)` : ''}
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {/* History */}
        <Card>
          <CardContent className="pt-6">
            <h4 className="font-medium mb-3 text-foreground">Histórico de Envios</h4>
            {messages.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">Nenhum envio realizado</p>
            ) : (
              <div className="space-y-2 max-h-[500px] overflow-y-auto">
                {messages.map((m: any) => (
                  <div key={m.id} className="p-3 rounded-lg border border-border bg-card">
                    <div className="flex items-center gap-2 mb-1">
                      {contentTypeIcon[m.content_type as keyof typeof contentTypeIcon]}
                      <Badge className={statusColors[m.status] || ''}>{m.status}</Badge>
                      {m.view_once && <Badge variant="outline" className="gap-1"><Eye className="h-3 w-3" />Visualização única</Badge>}
                      {m.content_type === 'carousel' && <Badge variant="outline">Carrossel · {parseCarouselCards(m.carousel_cards).length} cartões</Badge>}
                      <span className="text-xs text-muted-foreground ml-auto">
                        {new Date(m.created_at).toLocaleString('pt-BR')}
                      </span>
                    </div>
                    {m.content_text && <p className="text-sm text-foreground line-clamp-2">{m.content_text}</p>}
                    {m.status === 'failed' && (
                      <p className="text-xs text-destructive mt-1">
                        {friendlyError(m.error_message) || 'Motivo não registrado (envios antigos). Os próximos mostrarão o motivo aqui.'}
                      </p>
                    )}
                    {m.content_type === 'poll' && Array.isArray(m.poll_options) && (
                      <p className="text-xs text-muted-foreground line-clamp-1">Opções: {m.poll_options.join(' · ')}</p>
                    )}
                    {m.content_type === 'carousel' && parseCarouselCards(m.carousel_cards).length > 0 && (
                      <p className="text-xs text-muted-foreground line-clamp-1">Cartões: {parseCarouselCards(m.carousel_cards).map(c => c.title).join(' · ')}</p>
                    )}
                    {m.scheduled_at && (
                      <p className="text-xs text-muted-foreground mt-1">
                        <Clock className="h-3 w-3 inline mr-1" />
                        Agendado: {new Date(m.scheduled_at).toLocaleString('pt-BR')}
                      </p>
                    )}
                    <div className="flex gap-1 mt-2">
                      <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setViewMessage(m)}>
                        <Eye className="h-3 w-3 mr-1" />Ver
                      </Button>
                      {m.status === 'pending' && (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 text-xs text-primary hover:text-primary"
                            onClick={() => startEditMessage(m)}
                          >
                            <Pencil className="h-3 w-3 mr-1" />Editar
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 text-xs text-destructive hover:text-destructive"
                            onClick={() => cancelPendingMessage(m.id)}
                          >
                            <Ban className="h-3 w-3 mr-1" />Cancelar
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* View message dialog */}
        <Dialog open={!!viewMessage} onOpenChange={() => setViewMessage(null)}>
          <DialogContent>
            <DialogHeader><DialogTitle>Detalhes da Mensagem</DialogTitle></DialogHeader>
            {viewMessage && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  {contentTypeIcon[viewMessage.content_type as keyof typeof contentTypeIcon]}
                  <Badge className={statusColors[viewMessage.status] || ''}>{viewMessage.status}</Badge>
                  <span className="text-xs text-muted-foreground">{new Date(viewMessage.created_at).toLocaleString('pt-BR')}</span>
                </div>
                {viewMessage.content_text && (
                  <div>
                    <Label className="text-xs text-muted-foreground">Mensagem</Label>
                    <p className="text-sm text-foreground whitespace-pre-wrap bg-muted/30 p-3 rounded-lg mt-1">{viewMessage.content_text}</p>
                  </div>
                )}
                {viewMessage.content_type === 'poll' && Array.isArray(viewMessage.poll_options) && (
                  <div>
                    <Label className="text-xs text-muted-foreground">
                      Opções {(viewMessage.poll_selectable_count || 1) > 1 ? '(múltipla escolha)' : '(escolha única)'}
                    </Label>
                    <ul className="mt-1 space-y-1">
                      {viewMessage.poll_options.map((o: string, i: number) => (
                        <li key={i} className="text-sm text-foreground bg-muted/30 px-3 py-2 rounded-lg">{o}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {viewMessage.content_type === 'button' && parseCarouselCards(viewMessage.carousel_cards)[0] && (
                  <div>
                    <Label className="text-xs text-muted-foreground">Botão</Label>
                    <p className="text-sm text-foreground mt-1">
                      "{parseCarouselCards(viewMessage.carousel_cards)[0].button_text}":{' '}
                      <a href={parseCarouselCards(viewMessage.carousel_cards)[0].product_url} target="_blank" rel="noopener noreferrer" className="text-primary underline break-all">{parseCarouselCards(viewMessage.carousel_cards)[0].product_url}</a>
                    </p>
                  </div>
                )}
                {viewMessage.content_type === 'carousel' && (
                  <div>
                    <Label className="text-xs text-muted-foreground">
                      Carrossel · {parseCarouselCards(viewMessage.carousel_cards).length} cartões
                    </Label>
                    <ul className="mt-1 space-y-2 max-h-72 overflow-y-auto">
                      {parseCarouselCards(viewMessage.carousel_cards).map((c, i) => (
                        <li key={i} className="flex gap-3 bg-muted/30 p-2 rounded-lg">
                          {c.image_url && <img src={c.image_url} alt="" className="h-14 w-14 rounded object-cover border border-border shrink-0" />}
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-foreground">{i + 1}. {c.title}</p>
                            <p className="text-xs text-muted-foreground">{c.description}</p>
                            <p className="text-xs text-foreground mt-0.5">
                              Botão "{c.button_text}":{' '}
                              <a href={c.product_url} target="_blank" rel="noopener noreferrer" className="text-primary underline break-all">{c.product_url}</a>
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {viewMessage.media_url && (
                  <div>
                    <Label className="text-xs text-muted-foreground">Mídia</Label>
                    {viewMessage.content_type === 'image' ? (
                      <img src={viewMessage.media_url} alt="Mídia" className="mt-1 rounded-lg max-h-64 object-contain" />
                    ) : viewMessage.content_type === 'video' ? (
                      <video src={viewMessage.media_url} controls className="mt-1 rounded-lg max-h-64" />
                    ) : viewMessage.content_type === 'audio' ? (
                      <audio src={viewMessage.media_url} controls className="mt-1 w-full" />
                    ) : (
                      <a href={viewMessage.media_url} target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline mt-1 block">{viewMessage.media_url}</a>
                    )}
                  </div>
                )}
                {viewMessage.scheduled_at && (
                  <p className="text-xs text-muted-foreground">
                    <Clock className="h-3 w-3 inline mr-1" />
                    Agendado: {new Date(viewMessage.scheduled_at).toLocaleString('pt-BR')}
                  </p>
                )}
                {viewMessage.sent_at && (
                  <p className="text-xs text-muted-foreground">
                    <Send className="h-3 w-3 inline mr-1" />
                    Enviado: {new Date(viewMessage.sent_at).toLocaleString('pt-BR')}
                  </p>
                )}
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
