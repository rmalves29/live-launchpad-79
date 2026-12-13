/**
 * CampaignDetailDialog — janela de detalhes de uma campanha do Fluxo de Envio (grupos VIP).
 *
 * O que faz: mostra os números da campanha (cliques no link, entradas, saídas, participantes, grupos cheios
 * e disponíveis), o link de convite público (/fluxo/<loja>/<campanha>), o Pixel do Facebook, a configuração de
 * auto-clonagem de grupo e a lista de grupos ligados à campanha (com abrir/fechar entrada e % de distribuição).
 *
 * Quem usa: CampaignsManager (abre ao clicar numa campanha).
 * Banco: fe_campaigns (pixel, auto-clonagem, molde do grupo, stats_since), fe_campaign_groups (vínculos e pesos),
 *   fe_groups (grupos ativos onde o número é admin), fe_link_clicks (cliques), fe_group_events (entradas/saídas).
 * Edge Function: "fe-spawn-group" (cria um grupo novo na hora a partir do molde).
 * Regra: os números contam a partir de stats_since (quando a campanha foi "zerada"), se existir.
 */
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
import { useToast } from '@/hooks/use-toast';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import {
  MousePointerClick, ArrowRightToLine, Percent, Users, Copy,
  CheckSquare, Square, Settings, LogOut, Sparkles, PlusCircle, Loader2,
} from 'lucide-react';

/** Props: id/nome/slug da campanha aberta (id null = janela fechada), fechar e avisar a tela-mãe para recarregar. */
interface CampaignDetailDialogProps {
  campaignId: string | null;
  campaignName: string;
  campaignSlug: string;
  onClose: () => void;
  onRefresh: () => void;
}

/** Vínculo campanha↔grupo (fe_campaign_groups). weight_percent = % dos novos membros que vai para o grupo (null = automático). */
interface CampaignGroup {
  id: string;
  group_id: string;
  weight_percent: number | null;
}


/** Grupo de WhatsApp (fe_groups) com contagem de participantes, limite e se a entrada está aberta. */
interface FeGroup {
  id: string;
  group_jid: string;
  group_name: string;
  participant_count: number;
  max_participants: number | null;
  is_entry_open: boolean;
  is_active: boolean;
  is_admin: boolean | null;
  invite_link: string | null;
}

/** Números mostrados nos cartões do topo. */
interface Stats {
  clicks: number;
  entries: number;
  entryRate: number;
  exits: number;
  participants: number;
  totalGroups: number;
  fullGroups: number;
  availableGroups: number;
}

/** Janela de detalhes da campanha. Carrega os dados sempre que a campanha aberta muda. */
export default function CampaignDetailDialog({
  campaignId, campaignName, campaignSlug, onClose, onRefresh,
}: CampaignDetailDialogProps) {
  const { tenant } = useTenant();
  const { toast } = useToast();
  const [stats, setStats] = useState<Stats>({
    clicks: 0, entries: 0, entryRate: 0, exits: 0,
    participants: 0, totalGroups: 0, fullGroups: 0, availableGroups: 0,
  });
  const [campaignGroups, setCampaignGroups] = useState<CampaignGroup[]>([]);
  const [allGroups, setAllGroups] = useState<FeGroup[]>([]);
  const [sharedGroupIds, setSharedGroupIds] = useState<Set<string>>(new Set());
  const [pendingGroupIds, setPendingGroupIds] = useState<Set<string>>(new Set());
  const [groupWeights, setGroupWeights] = useState<Record<string, string>>({});
  const [hasPendingChanges, setHasPendingChanges] = useState(false);

  const [saving, setSaving] = useState(false);
  const [groupSearch, setGroupSearch] = useState('');
  const [showGroupManager, setShowGroupManager] = useState(false);
  const [loading, setLoading] = useState(true);
  const [facebookPixelId, setFacebookPixelId] = useState('');
  const [savingPixel, setSavingPixel] = useState(false);

  // Auto-clonagem de grupo
  const [autoSpawnEnabled, setAutoSpawnEnabled] = useState(false);
  const [spawnMargin, setSpawnMargin] = useState(3);
  const [templateNameBase, setTemplateNameBase] = useState('');
  const [templateDescription, setTemplateDescription] = useState('');
  const [templateImageUrl, setTemplateImageUrl] = useState('');
  const [templateMaxParticipants, setTemplateMaxParticipants] = useState(1000);
  const [savingSpawn, setSavingSpawn] = useState(false);
  const [spawningNow, setSpawningNow] = useState(false);
    // ===== Seção: Carregamento dos dados e cálculo dos números =====
    /** Busca vínculos, grupos, cliques e configuração da campanha e calcula os números dos cartões. */
  const fetchData = useCallback(async () => {
    if (!campaignId || !tenant) return;
    setLoading(true);

    try {
            // Busca em paralelo: vínculos da campanha, grupos ativos/admin da loja, total de cliques e config da campanha
      const [{ data: cgData }, { data: gData }, { count: clickCount }, { data: campData }] = await Promise.all([
        supabase
          .from('fe_campaign_groups' as any)
          .select('id, group_id, weight_percent')
          .eq('campaign_id', campaignId),

        supabase
          .from('fe_groups' as any)
          .select('id, group_jid, group_name, participant_count, max_participants, is_entry_open, is_active, is_admin, invite_link')
          .eq('tenant_id', tenant.id)
          .eq('is_admin', true)
          .eq('is_active', true)
          .order('group_name'),
        supabase
          .from('fe_link_clicks' as any)
          .select('id', { count: 'exact', head: true })
          .eq('campaign_id', campaignId),
        supabase
          .from('fe_campaigns' as any)
          .select('facebook_pixel_id, auto_spawn_enabled, spawn_margin, group_template, created_at, stats_since')
          .eq('id', campaignId)
          .eq('tenant_id', tenant.id)
          .maybeSingle(),
      ]);

            // Preenche os campos de Pixel e de auto-clonagem (molde do grupo) com o que está salvo
      setFacebookPixelId((campData as any)?.facebook_pixel_id || '');
      setAutoSpawnEnabled((campData as any)?.auto_spawn_enabled ?? false);
      setSpawnMargin((campData as any)?.spawn_margin ?? 3);
      const tpl = (campData as any)?.group_template || {};
      setTemplateNameBase(tpl.name_base || campaignName);
      setTemplateDescription(tpl.description || '');
      setTemplateImageUrl(tpl.image_url || '');
      setTemplateMaxParticipants(tpl.max_participants || 1000);

            // Só considera vínculos com grupos visíveis (ativos e onde o número é admin)
      const cgs = (cgData || []) as unknown as CampaignGroup[];
      const groups = (gData || []) as unknown as FeGroup[];
      const visibleGroupIds = new Set(groups.map((group) => group.id));
      const visibleCampaignGroups = cgs.filter((campaignGroup) => visibleGroupIds.has(campaignGroup.group_id));

      setCampaignGroups(visibleCampaignGroups);
      setAllGroups(groups);
      setPendingGroupIds(new Set(visibleCampaignGroups.map(cg => cg.group_id)));
      const weights: Record<string, string> = {};
      visibleCampaignGroups.forEach((cg) => {
        weights[cg.group_id] = cg.weight_percent == null ? '' : String(cg.weight_percent);
      });
      setGroupWeights(weights);
      setHasPendingChanges(false);


            // Participantes, grupos cheios e grupos com vaga entre os grupos ligados à campanha
      const cgGroupIds = visibleCampaignGroups.map((campaignGroup) => campaignGroup.group_id);
      const linkedGroups = groups.filter((group) => cgGroupIds.includes(group.id));
      const totalParticipants = linkedGroups.reduce((sum, group) => sum + (group.participant_count || 0), 0);
      const fullGroups = linkedGroups.filter((group) => group.max_participants && (group.participant_count || 0) >= group.max_participants).length;
      const availableGroups = linkedGroups.filter((group) => group.is_entry_open && group.is_active && (!group.max_participants || (group.participant_count || 0) < group.max_participants)).length;

      // Números da campanha contam a partir do zeramento (stats_since), se houver.
      const statsSince: string | null = (campData as any)?.stats_since ?? null;
      const eventCount = (type: 'join' | 'leave') => {
        let q: any = supabase
          .from('fe_group_events' as any)
          .select('id', { count: 'exact', head: true })
          .eq('tenant_id', tenant.id)
          .eq('event_type', type)
          .eq('campaign_id', campaignId);
        if (statsSince) q = q.gte('created_at', statsSince);
        return q;
      };
      const [{ count: joinCount }, { count: leaveCount }] = await Promise.all([eventCount('join'), eventCount('leave')]);
      const entries = joinCount || 0;
      const exits = leaveCount || 0;
            // Grupos que também estão em outra campanha da mesma loja (participantes contam nas duas)
      const sharedIds = new Set<string>();
      if (cgGroupIds.length > 0) {
        const { data: otherLinks, error } = await supabase
          .from('fe_campaign_groups' as any)
          .select('group_id, fe_campaigns!inner(tenant_id)')
          .in('group_id', cgGroupIds)
          .neq('campaign_id', campaignId)
          .eq('fe_campaigns.tenant_id', tenant.id);
        if (error) throw error;
        (otherLinks || []).forEach((link: any) => sharedIds.add(link.group_id));
      }
      setSharedGroupIds(sharedIds);

            // Se a campanha foi zerada, recontar os cliques só a partir de stats_since
      let clicks = clickCount || 0;
      if (statsSince) {
        const { count: clicksSince } = await supabase
          .from('fe_link_clicks' as any)
          .select('id', { count: 'exact', head: true })
          .eq('campaign_id', campaignId)
          .gte('clicked_at', statsSince);
        clicks = clicksSince || 0;
      }

      setStats({
        clicks,
        entries,
        entryRate: clicks > 0 ? (entries / clicks) * 100 : 0,
        exits,
        participants: totalParticipants,
        totalGroups: linkedGroups.length,
        fullGroups,
        availableGroups,
      });
    } finally {
      setLoading(false);
    }
  }, [campaignId, tenant]);

  useEffect(() => { fetchData(); }, [fetchData]);

    // ===== Seção: Ações de grupos, pixel e auto-clonagem =====
    /** Marca/desmarca um grupo na lista "Gerenciar" (só na tela; grava ao clicar em Salvar). */
  const toggleGroupLocally = (groupId: string) => {
    setPendingGroupIds(prev => {
      const next = new Set(prev);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
    setHasPendingChanges(true);
  };

    /** Salva a lista de grupos da campanha: apaga todos os vínculos e recria os marcados, mantendo os pesos digitados. */
  const saveGroupChanges = async () => {
    if (!campaignId) return;
    setSaving(true);
    try {
            // ATENÇÃO: apaga também vínculos com grupos que não aparecem na tela (inativos/sem admin) e não confere erro do delete/insert.
      // Remove all existing links
      await supabase.from('fe_campaign_groups' as any).delete().eq('campaign_id', campaignId);

      // Insert new links (preservando peso configurado)
      if (pendingGroupIds.size > 0) {
        const inserts = Array.from(pendingGroupIds).map(groupId => {
          const raw = groupWeights[groupId];
          const num = raw === '' || raw == null ? null : Number(raw);
          const weight_percent = num != null && Number.isFinite(num) ? Math.max(0, Math.min(100, num)) : null;
          return { campaign_id: campaignId, group_id: groupId, weight_percent };
        });
        await supabase.from('fe_campaign_groups' as any).insert(inserts as any);
      }


      toast({ title: 'Grupos salvos com sucesso!' });
      setHasPendingChanges(false);
      fetchData();
      onRefresh();
    } catch (err: any) {
      toast({ title: 'Erro ao salvar', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

    /** Grava o ID do Pixel do Facebook da campanha (usado no link de redirecionamento). Não confere erro. */
  const savePixelId = async () => {
    if (!campaignId) return;
    setSavingPixel(true);
    await supabase
      .from('fe_campaigns' as any)
      .update({ facebook_pixel_id: facebookPixelId.trim() || null } as any)
      .eq('id', campaignId);
    toast({ title: 'Pixel do Facebook salvo!' });
    setSavingPixel(false);
  };

    /** Grava a auto-clonagem: ligada/desligada, margem de vagas e molde do grupo (nome, descrição, imagem, limite). */
  const saveSpawnConfig = async () => {
    if (!campaignId) return;
    setSavingSpawn(true);
    try {
      const group_template = {
        name_base: templateNameBase.trim() || campaignName,
        description: templateDescription.trim() || null,
        image_url: templateImageUrl.trim() || null,
        max_participants: templateMaxParticipants || 1000,
      };
      const { error } = await supabase
        .from('fe_campaigns' as any)
        .update({
          auto_spawn_enabled: autoSpawnEnabled,
          spawn_margin: spawnMargin,
          group_template,
        } as any)
        .eq('id', campaignId);
      if (error) throw error;
      toast({ title: 'Configuração de auto-clonagem salva!' });
    } catch (err: any) {
      toast({ title: 'Erro ao salvar', description: err.message, variant: 'destructive' });
    } finally {
      setSavingSpawn(false);
    }
  };

    /** Botão "Criar grupo agora": salva o molde e chama fe-spawn-group. Se um grupo foi criado há < 2 min, a função pula. */
  const spawnGroupNow = async () => {
    if (!campaignId || !tenant) return;
    setSpawningNow(true);
    try {
      // Salva o molde atual antes de criar, para o grupo novo já sair com a config certa
      await supabase
        .from('fe_campaigns' as any)
        .update({
          group_template: {
            name_base: templateNameBase.trim() || campaignName,
            description: templateDescription.trim() || null,
            image_url: templateImageUrl.trim() || null,
            max_participants: templateMaxParticipants || 1000,
          },
        } as any)
        .eq('id', campaignId);

      const { data, error } = await supabase.functions.invoke('fe-spawn-group', {
        body: { tenant_id: tenant.id, campaign_id: campaignId },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (data?.skipped) {
        toast({ title: 'Aguarde um pouco', description: 'Um grupo foi criado há menos de 2 minutos.' });
      } else {
        toast({ title: 'Grupo criado!', description: data?.group_name });
        fetchData();
        onRefresh();
      }
    } catch (err: any) {
      toast({ title: 'Erro ao criar grupo', description: err.message, variant: 'destructive' });
    } finally {
      setSpawningNow(false);
    }
  };

    /** Abre/fecha a entrada de novos membros num grupo (fe_groups.is_entry_open). */
  const toggleEntryOpen = async (group: FeGroup) => {
    const newValue = !group.is_entry_open;
    await supabase
      .from('fe_groups' as any)
      .update({ is_entry_open: newValue } as any)
      .eq('id', group.id);
    setAllGroups(prev => prev.map(g => g.id === group.id ? { ...g, is_entry_open: newValue } : g));
  };

    /** Atualiza o % digitado de um grupo (só na tela). */
  const updateGroupWeight = (groupId: string, value: string) => {
    setGroupWeights((prev) => ({ ...prev, [groupId]: value }));
  };

    /** Ao sair do campo de %, grava o peso (limitado de 0 a 100; vazio = automático) em fe_campaign_groups. */
  const commitGroupWeight = async (groupId: string) => {
    if (!campaignId) return;
    const raw = groupWeights[groupId];
    const num = raw === '' || raw == null ? null : Number(raw);
    const weight_percent = num != null && Number.isFinite(num) ? Math.max(0, Math.min(100, num)) : null;
    await supabase
      .from('fe_campaign_groups' as any)
      .update({ weight_percent } as any)
      .eq('campaign_id', campaignId)
      .eq('group_id', groupId);
    setCampaignGroups((prev) => prev.map((cg) => cg.group_id === groupId ? { ...cg, weight_percent } : cg));
  };

    /** Soma dos % configurados (0 = distribuição igual entre os grupos). */
  const weightsSum = campaignGroups.reduce((s, cg) => {
    const raw = groupWeights[cg.group_id];
    const num = raw === '' || raw == null ? null : Number(raw);
    return s + (num != null && Number.isFinite(num) ? Math.max(0, Math.min(100, num)) : 0);
  }, 0);


    /** Link público de convite da campanha: https://app.cartzy.com.br/fluxo/<slug da loja>/<slug da campanha>. */
  const getCampaignLink = () => {
    if (!tenant) return '';
    return `https://app.cartzy.com.br/fluxo/${tenant.slug}/${campaignSlug}`;
  };

    /** Copia o link de convite. */
  const copyLink = () => {
    navigator.clipboard.writeText(getCampaignLink());
    toast({ title: 'Link copiado!' });
  };

    /** Cartões de números do topo da janela. */
  const statCards = [
    { icon: MousePointerClick, value: stats.clicks.toLocaleString(), label: 'Clicks', color: 'text-primary' },
    { icon: ArrowRightToLine, value: stats.entries.toLocaleString(), label: 'Entraram', color: 'text-primary' },
    { icon: Percent, value: stats.entryRate.toFixed(0), label: 'Percentual de entrada', color: 'text-primary' },
    { icon: LogOut, value: stats.exits.toLocaleString(), label: 'Saíram', color: 'text-destructive' },
    { icon: Users, value: stats.participants.toLocaleString(), label: 'Participantes', color: 'text-primary' },
    { icon: Users, value: stats.totalGroups.toLocaleString(), label: 'Grupos', color: 'text-primary' },
    { icon: CheckSquare, value: stats.fullGroups.toLocaleString(), label: 'Grupos cheios', color: 'text-primary' },
    { icon: Square, value: stats.availableGroups.toLocaleString(), label: 'Grupos disponíveis', color: 'text-primary' },
  ];

    // ===== Seção: Tela =====
  return (
    <Dialog open={!!campaignId} onOpenChange={() => onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-xl">{campaignName}</DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="py-8 text-center text-muted-foreground">Carregando...</div>
        ) : (
          <div className="space-y-6">
                        {/* Cartões de números */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {statCards.map((statCard, index) => (
                <div key={index} className="flex items-center gap-3 rounded-xl border border-border bg-muted/50 p-4">
                  <statCard.icon className={`h-5 w-5 shrink-0 ${statCard.color}`} />
                  <div>
                    <p className={`text-xl font-bold ${statCard.color}`}>{statCard.value}</p>
                    <p className="text-xs text-muted-foreground">{statCard.label}</p>
                    {statCard.label === 'Participantes' && campaignGroups.some((group) => sharedGroupIds.has(group.group_id)) && (
                      <p className="text-xs text-muted-foreground">(compartilhado entre campanhas)</p>
                    )}
                  </div>
                </div>
              ))}
            </div>

                        {/* Link de convite */}
            <div className="space-y-2 rounded-xl border border-border bg-muted/50 p-4">
              <Label className="text-sm font-semibold">Link de convite</Label>
              <div className="flex items-center gap-2">
                <Input value={getCampaignLink()} readOnly className="bg-background font-mono text-xs" />
                <Button size="sm" onClick={copyLink} variant="default">
                  <Copy className="mr-1 h-4 w-4" /> Copiar
                </Button>
              </div>
            </div>

                        {/* Pixel do Facebook */}
            <div className="space-y-2 rounded-xl border border-border bg-muted/50 p-4">
              <Label className="text-sm font-semibold">ID do Pixel do Facebook</Label>
              <p className="text-xs text-muted-foreground">
                Insira o ID do Pixel para rastrear conversões (evento Lead) nos links de redirecionamento desta campanha.
              </p>
              <div className="flex items-center gap-2">
                <Input
                  placeholder="Ex: 123456789012345"
                  value={facebookPixelId}
                  onChange={(e) => setFacebookPixelId(e.target.value)}
                  className="bg-background font-mono text-xs"
                />
                <Button size="sm" onClick={savePixelId} disabled={savingPixel} variant="default">
                  {savingPixel ? 'Salvando...' : 'Salvar'}
                </Button>
              </div>
            </div>

                        {/* Auto-clonagem de grupo */}
            <div className="space-y-3 rounded-xl border border-primary/20 bg-gradient-to-br from-primary/5 to-transparent p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                  <div>
                    <Label className="text-sm font-semibold">Auto-clonagem de grupo</Label>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Quando os grupos abertos desta campanha estiverem perto de lotar, um grupo novo é criado
                      automaticamente com o mesmo molde — o link nunca fica sem vaga.
                    </p>
                  </div>
                </div>
                <Switch checked={autoSpawnEnabled} onCheckedChange={setAutoSpawnEnabled} />
              </div>

              {autoSpawnEnabled && (
                <div className="space-y-3 pl-[30px]">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Criar novo grupo quando restarem</Label>
                      <div className="flex items-center gap-2">
                        <Input
                          type="number"
                          min={1}
                          value={spawnMargin}
                          onChange={(e) => setSpawnMargin(Math.max(1, Number(e.target.value) || 1))}
                          className="bg-background"
                        />
                        <span className="whitespace-nowrap text-xs text-muted-foreground">vagas somadas</span>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs text-muted-foreground">Limite de participantes do clone</Label>
                      <Input
                        type="number"
                        min={1}
                        value={templateMaxParticipants}
                        onChange={(e) => setTemplateMaxParticipants(Math.max(1, Number(e.target.value) || 1000))}
                        className="bg-background"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">Nome base do grupo clonado</Label>
                    <Input
                      placeholder={campaignName}
                      value={templateNameBase}
                      onChange={(e) => setTemplateNameBase(e.target.value)}
                      className="bg-background"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">Descrição do grupo (opcional)</Label>
                    <Textarea
                      placeholder="Descrição aplicada a cada grupo novo..."
                      value={templateDescription}
                      onChange={(e) => setTemplateDescription(e.target.value)}
                      className="bg-background"
                      rows={2}
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">URL da imagem do grupo (opcional)</Label>
                    <Input
                      placeholder="https://..."
                      value={templateImageUrl}
                      onChange={(e) => setTemplateImageUrl(e.target.value)}
                      className="bg-background"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <Button size="sm" variant="outline" onClick={spawnGroupNow} disabled={spawningNow}>
                      {spawningNow ? (
                        <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                      ) : (
                        <PlusCircle className="mr-1 h-4 w-4" />
                      )}
                      Criar grupo agora
                    </Button>
                    <Button size="sm" onClick={saveSpawnConfig} disabled={savingSpawn}>
                      {savingSpawn ? 'Salvando...' : 'Salvar configuração'}
                    </Button>
                  </div>
                </div>
              )}
            </div>

                        {/* Grupos vinculados: modo "Gerenciar" (marcar/desmarcar) ou lista com entrada aberta e % */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-sm font-semibold">Grupos vinculados ({campaignGroups.length})</Label>
                <Button size="sm" variant="outline" onClick={() => setShowGroupManager(!showGroupManager)}>
                  <Settings className="mr-1 h-4 w-4" /> {showGroupManager ? 'Fechar' : 'Gerenciar'}
                </Button>
              </div>

              {showGroupManager && (
                <div className="space-y-2 rounded-xl border border-border p-3">
                  <Input
                    placeholder="Buscar grupo por nome..."
                    value={groupSearch}
                    onChange={(e) => setGroupSearch(e.target.value)}
                  />
                  <div className="max-h-[250px] space-y-1 overflow-y-auto">
                    {allGroups
                      .filter((group) => group.group_name.toLowerCase().includes(groupSearch.toLowerCase()))
                      .map((group) => (
                        <div key={group.id} className="flex items-center gap-3 rounded-lg p-2 hover:bg-muted/50">
                          <Checkbox
                            checked={pendingGroupIds.has(group.id)}
                            onCheckedChange={() => toggleGroupLocally(group.id)}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{group.group_name}</p>
                            <p className="text-xs text-muted-foreground">
                              {group.participant_count || 0} participantes
                              {group.max_participants ? ` / ${group.max_participants}` : ''}
                              {sharedGroupIds.has(group.id) && ' (compartilhado entre campanhas)'}
                            </p>
                          </div>
                          {!group.is_entry_open && (
                            <Badge variant="outline" className="text-xs">Fechado</Badge>
                          )}
                        </div>
                      ))}
                    {allGroups.filter((group) => group.group_name.toLowerCase().includes(groupSearch.toLowerCase())).length === 0 && (
                      <p className="py-4 text-center text-sm text-muted-foreground">Nenhum grupo encontrado</p>
                    )}
                  </div>
                  {hasPendingChanges && (
                    <div className="flex justify-end pt-2 border-t border-border">
                      <Button size="sm" onClick={saveGroupChanges} disabled={saving}>
                        {saving ? 'Salvando...' : `Salvar (${pendingGroupIds.size} grupos)`}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {!showGroupManager && campaignGroups.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground px-1">
                    <span>Ative para receber novos membros e defina o % de distribuição</span>
                    <span className={weightsSum > 0 && Math.abs(weightsSum - 100) > 0.01 ? 'text-amber-500' : ''}>
                      Soma: {weightsSum.toFixed(0)}%
                      {weightsSum === 0 && ' (distribuição igualitária)'}
                    </span>
                  </div>
                  {allGroups
                    .filter((group) => campaignGroups.some((campaignGroup) => campaignGroup.group_id === group.id))
                    .map((group) => (
                      <div key={group.id} className="flex items-center justify-between gap-2 rounded-lg bg-muted/30 p-2 text-sm">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <Switch
                            checked={group.is_entry_open}
                            onCheckedChange={() => toggleEntryOpen(group)}
                            title="Ativar/desativar entrada de novos membros neste grupo"
                          />
                          <div className="min-w-0">
                            <span className="truncate font-medium block">{group.group_name}</span>
                            {sharedGroupIds.has(group.id) && <span className="text-xs text-muted-foreground">(compartilhado entre campanhas)</span>}
                            {!group.invite_link && (
                              <span className="text-[11px] text-destructive">Falta adicionar o link</span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            step={1}
                            placeholder="auto"
                            value={groupWeights[group.id] ?? ''}
                            onChange={(e) => updateGroupWeight(group.id, e.target.value)}
                            onBlur={() => commitGroupWeight(group.id)}
                            className="h-8 w-16 bg-background text-xs text-right"
                            title="% de novos membros que este grupo recebe"
                          />
                          <span className="text-xs text-muted-foreground">%</span>
                          <span className="ml-2 text-xs text-muted-foreground">
                            {group.participant_count || 0}/{group.max_participants || 1024}
                          </span>
                        </div>
                      </div>
                    ))}
                </div>
              )}

            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}