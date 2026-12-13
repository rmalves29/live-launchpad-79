/**
 * CampaignsManager — aba "Campanhas" do Fluxo de Envio (grupos VIP de WhatsApp).
 *
 * O que faz: lista as campanhas da loja em cartões (cliques, entradas, % de entrada, nº de grupos),
 * cria campanha nova (nome + slug do link), edita nome/descrição, liga/desliga entrada e "ativa",
 * exclui, copia o link público e abre os detalhes (CampaignDetailDialog).
 *
 * Quem usa: telas do Fluxo de Envio (src/pages/fluxo-envio/).
 * Banco: fe_campaigns, fe_campaign_groups, fe_link_clicks; entradas vêm de fe_group_events via
 *   src/lib/fluxo-envio-metrics (fetchAllTenantGroupEvents + summarizeFlowEvents).
 * Regras: o plano limita quantas campanhas aparecem/podem ser criadas (useFluxoPlanLimits);
 *   os números contam a partir de stats_since quando a campanha foi zerada.
 */
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
import { useFluxoPlanLimits } from '@/hooks/useFluxoPlanLimits';
import { fetchAllTenantGroupEvents, summarizeFlowEvents } from '@/lib/fluxo-envio-metrics';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { Plus, Trash2, Users, Copy, Megaphone, MousePointerClick, ArrowRightToLine, Percent, Crown, Pencil } from 'lucide-react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import CampaignDetailDialog from './CampaignDetailDialog';

/** Campanha do Fluxo de Envio (tabela fe_campaigns). O slug forma o link /fluxo/<loja>/<slug>. */
interface FeCampaign {
  id: string;
  tenant_id: string;
  name: string;
  slug: string;
  description: string | null;
  is_entry_open: boolean;
  is_active: boolean;
  created_at: string;
  /** Início da contagem (zerar números sem apagar histórico). */
  stats_since?: string | null;
}

/** Números resumidos de uma campanha mostrados no cartão. */
interface CampaignStats {
  clicks: number;
  entries: number;
  entryRate: number;
  groupCount: number;
}

/** Tela de campanhas. Não recebe props: usa a loja logada e o limite do plano. */
export default function CampaignsManager() {
  const { tenant } = useTenant();
  const { toast } = useToast();
  const { maxCampaigns, planLabel } = useFluxoPlanLimits();
  const [campaigns, setCampaigns] = useState<FeCampaign[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [newCampaign, setNewCampaign] = useState({ name: '', slug: '', description: '' });
  const [campaignStats, setCampaignStats] = useState<Record<string, CampaignStats>>({});
  const [selectedCampaign, setSelectedCampaign] = useState<FeCampaign | null>(null);
  const [editCampaign, setEditCampaign] = useState<FeCampaign | null>(null);
  const [editForm, setEditForm] = useState({ name: '', description: '' });
  const [savingEdit, setSavingEdit] = useState(false);

    // ===== Seção: Carregamento das campanhas e números =====
    /** Busca as campanhas da loja (mais novas primeiro), limitadas ao máximo do plano, e o total real. */
  const fetchCampaigns = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);
    let query = supabase
      .from('fe_campaigns' as any)
      .select('*', { count: 'exact' })
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: false });
    if (Number.isFinite(maxCampaigns)) query = query.limit(maxCampaigns);
    const { data, count } = await query;
    if (data) setCampaigns(data as any);
    if (typeof count === 'number') setTotalCount(count);
    setLoading(false);
  }, [tenant, maxCampaigns]);

    /** Para cada campanha calcula cliques (fe_link_clicks), entradas (eventos de grupo) e nº de grupos ligados. */
  const fetchStats = useCallback(async () => {
    if (!tenant || campaigns.length === 0) return;

    const tenantEvents = await fetchAllTenantGroupEvents(tenant.id);
    const statsEntries = await Promise.all(campaigns.map(async (campaign) => {
      const [{ count: clickCount }, { count: gCount }] = await Promise.all([
        (() => {
          let q: any = supabase
            .from('fe_link_clicks' as any)
            .select('id', { count: 'exact', head: true })
            .eq('campaign_id', campaign.id);
          if (campaign.stats_since) q = q.gte('clicked_at', campaign.stats_since);
          return q;
        })(),
        supabase
          .from('fe_campaign_groups' as any)
          .select('id', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id),
      ]);
      const eventSummary = summarizeFlowEvents(tenantEvents, campaign.id, campaign.stats_since ?? undefined);
      const clicks = clickCount || 0;
      const entries = eventSummary.entries || 0;

      return [campaign.id, {
        clicks,
        entries,
        entryRate: clicks > 0 ? (entries / clicks) * 100 : 0,
        groupCount: gCount || 0,
      }] as const;
    }));

    setCampaignStats(Object.fromEntries(statsEntries));
  }, [tenant, campaigns]);

  useEffect(() => { fetchCampaigns(); }, [fetchCampaigns]);
  useEffect(() => { fetchStats(); }, [fetchStats]);

    // ===== Seção: Ações (criar, editar, ligar/desligar, excluir, copiar link) =====
    /** Gera o slug do link a partir do nome (minúsculas, sem acento/símbolo, separado por "-"). */
  const generateSlug = (name: string) =>
    name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

    /** Cria a campanha, se nome e slug estiverem preenchidos e o limite do plano não foi atingido. */
  const addCampaign = async () => {
    if (!tenant || !newCampaign.name || !newCampaign.slug) {
      toast({ title: 'Preencha nome e slug', variant: 'destructive' });
      return;
    }
    if (Number.isFinite(maxCampaigns) && totalCount >= maxCampaigns) {
      toast({
        title: `Limite do plano ${planLabel} atingido`,
        description: `Seu plano permite até ${maxCampaigns} campanhas. Faça upgrade para criar mais.`,
        variant: 'destructive',
      });
      return;
    }
    const { error } = await supabase
      .from('fe_campaigns' as any)
      .insert({ tenant_id: tenant.id, name: newCampaign.name, slug: newCampaign.slug, description: newCampaign.description || null } as any);
    if (error) {
      toast({ title: 'Erro', description: error.message, variant: 'destructive' });
    } else {
      toast({ title: 'Campanha criada' });
      setNewCampaign({ name: '', slug: '', description: '' });
      setAddOpen(false);
      fetchCampaigns();
    }
  };

    /** Liga/desliga a entrada de novos membros pela campanha (fe_campaigns.is_entry_open). */
  const toggleCampaignEntry = async (c: FeCampaign) => {
    await supabase.from('fe_campaigns' as any).update({ is_entry_open: !c.is_entry_open } as any).eq('id', c.id);
    fetchCampaigns();
  };

    /** Ativa/desativa a campanha (fe_campaigns.is_active). */
  const toggleCampaignActive = async (c: FeCampaign) => {
    await supabase.from('fe_campaigns' as any).update({ is_active: !c.is_active } as any).eq('id', c.id);
    fetchCampaigns();
  };

    /** Abre a janela de edição com nome e descrição atuais. */
  const openEdit = (c: FeCampaign) => {
    setEditCampaign(c);
    setEditForm({ name: c.name, description: c.description || '' });
  };

    /** Salva nome e descrição da campanha (o slug/link não muda). */
  const saveEdit = async () => {
    if (!editCampaign) return;
    if (!editForm.name.trim()) {
      toast({ title: 'Informe o nome da campanha', variant: 'destructive' });
      return;
    }
    setSavingEdit(true);
    const { error } = await supabase
      .from('fe_campaigns' as any)
      .update({ name: editForm.name.trim(), description: editForm.description.trim() || null } as any)
      .eq('id', editCampaign.id);
    setSavingEdit(false);
    if (error) {
      toast({ title: 'Erro ao salvar', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: 'Campanha atualizada' });
    setEditCampaign(null);
    fetchCampaigns();
  };

    /** Exclui a campanha depois de confirmar. Não confere erro do banco. */
  const deleteCampaign = async (id: string) => {
    if (!confirm('Excluir esta campanha?')) return;
    await supabase.from('fe_campaigns' as any).delete().eq('id', id);
    fetchCampaigns();
  };

    /** Link público da campanha: https://app.cartzy.com.br/fluxo/<slug da loja>/<slug da campanha>. */
  const getCampaignLink = (slug: string) => {
    if (!tenant) return '';
    return `https://app.cartzy.com.br/fluxo/${tenant.slug}/${slug}`;
  };

    /** Copia o link público da campanha. */
  const copyLink = (slug: string) => {
    navigator.clipboard.writeText(getCampaignLink(slug));
    toast({ title: 'Link copiado!' });
  };

    // ===== Seção: Tela =====
  return (
    <div className="space-y-4">
            {/* Cabeçalho: título, uso do plano e janela "Nova Campanha" */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-lg font-semibold text-foreground">Campanhas</h3>
          <Badge variant="secondary" className="gap-1">
            <Crown className="h-3 w-3" />
            {planLabel} · {totalCount}/{Number.isFinite(maxCampaigns) ? maxCampaigns : '∞'}
          </Badge>
        </div>
        <Dialog open={addOpen} onOpenChange={setAddOpen}>
          <DialogTrigger asChild>
            <Button size="sm"><Plus className="h-4 w-4 mr-1" />Nova Campanha</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Nova Campanha</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div>
                <Label>Nome</Label>
                <Input placeholder="Campanha Black Friday" value={newCampaign.name}
                  onChange={(e) => setNewCampaign(p => ({ ...p, name: e.target.value, slug: generateSlug(e.target.value) }))} />
              </div>
              <div>
                <Label>Slug (link)</Label>
                <Input value={newCampaign.slug}
                  onChange={(e) => setNewCampaign(p => ({ ...p, slug: e.target.value }))} />
              </div>
              <div>
                <Label>Descrição (opcional)</Label>
                <Textarea placeholder="Descrição da campanha..." value={newCampaign.description}
                  onChange={(e) => setNewCampaign(p => ({ ...p, description: e.target.value }))} />
              </div>
              <Button onClick={addCampaign} className="w-full">Criar Campanha</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Edit Campaign Dialog */}
      <Dialog open={!!editCampaign} onOpenChange={(o) => !o && setEditCampaign(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Editar Campanha</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Nome</Label>
              <Input value={editForm.name} onChange={(e) => setEditForm(p => ({ ...p, name: e.target.value }))} />
            </div>
            <div>
              <Label>Descrição (opcional)</Label>
              <Textarea value={editForm.description} onChange={(e) => setEditForm(p => ({ ...p, description: e.target.value }))} />
            </div>
            <p className="text-xs text-muted-foreground">O link (/{editCampaign?.slug}) não é alterado.</p>
            <Button onClick={saveEdit} disabled={savingEdit} className="w-full">
              {savingEdit ? 'Salvando...' : 'Salvar'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Campaign Detail Dialog */}
      {selectedCampaign && (
        <CampaignDetailDialog
          campaignId={selectedCampaign.id}
          campaignName={selectedCampaign.name}
          campaignSlug={selectedCampaign.slug}
          onClose={() => setSelectedCampaign(null)}
          onRefresh={fetchStats}
        />
      )}

            {/* Lista de campanhas (ou carregando / vazio) */}
      {loading ? (
        <div className="text-center py-8 text-muted-foreground">Carregando...</div>
      ) : campaigns.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <Megaphone className="h-12 w-12 mx-auto mb-3 opacity-40" />
            <p className="font-medium">Nenhuma campanha criada</p>
            <p className="text-sm mt-1">Crie uma campanha para agrupar grupos e gerar links de entrada balanceados.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {campaigns.map(c => {
            const stats = campaignStats[c.id] || { clicks: 0, entries: 0, entryRate: 0, groupCount: 0 };
            return (
              <Card
                key={c.id}
                className="relative overflow-hidden border border-border hover:border-primary/40 transition-colors cursor-pointer"
                onClick={() => setSelectedCampaign(c)}
              >
                <CardContent className="p-0">
                  {/* Stats bar */}
                  <div className="flex items-center gap-4 px-4 py-2 bg-muted/50 border-b border-border text-xs font-medium text-muted-foreground">
                    <span className="flex items-center gap-1" title="Cliques">
                      <MousePointerClick className="h-3.5 w-3.5" />{stats.clicks.toLocaleString()}
                    </span>
                    <span className="flex items-center gap-1" title="Entradas">
                      <ArrowRightToLine className="h-3.5 w-3.5" />{stats.entries.toLocaleString()}
                    </span>
                    <span className="flex items-center gap-1" title="% de entrada">
                      <Percent className="h-3.5 w-3.5" />{stats.entryRate.toFixed(0)}
                    </span>
                    <span className="flex items-center gap-1" title="Grupos">
                      <Users className="h-3.5 w-3.5" />{stats.groupCount}
                    </span>
                  </div>

                  {/* Campaign info */}
                  <div className="p-4">
                    <div className="flex items-start gap-3">
                      <div className="mt-1">
                        <div className={`h-3 w-3 rounded-full ${c.is_active ? 'bg-green-500' : 'bg-destructive'}`} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="font-semibold text-foreground truncate">{c.name}</h4>
                        {c.description && <p className="text-xs text-muted-foreground truncate">{c.description}</p>}
                        <p className="text-xs text-muted-foreground font-mono mt-0.5">/{c.slug}</p>
                      </div>
                    </div>

                    {/* Actions row */}
                    <div className="flex items-center justify-between mt-3 pt-3 border-t border-border" onClick={e => e.stopPropagation()}>
                      <div className="flex items-center gap-3">
                        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Switch checked={c.is_entry_open} onCheckedChange={() => toggleCampaignEntry(c)} />Entrada
                        </label>
                        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Switch checked={c.is_active} onCheckedChange={() => toggleCampaignActive(c)} />Ativa
                        </label>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="icon" onClick={() => openEdit(c)} title="Editar nome">
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => copyLink(c.slug)} title="Copiar link">
                          <Copy className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => deleteCampaign(c.id)} title="Excluir">
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </div>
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
