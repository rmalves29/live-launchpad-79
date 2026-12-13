/**
 * ReportsPanel — aba "Relatórios" do Fluxo de Envio (grupos VIP de WhatsApp).
 *
 * O que faz: para o período escolhido (24h, 7, 30, 90 dias ou tudo) mostra cliques nos links, entradas,
 * saídas, saldo e taxa de conversão; gráficos (ReportsCharts); tabela por campanha; movimentação por grupo;
 * últimos 50 eventos. Exporta um CSV-resumo na hora e abre a exportação de contatos/movimentação
 * (ExportContactsDialog, feita no servidor).
 *
 * Quem usa: telas do Fluxo de Envio (src/pages/fluxo-envio/).
 * Banco (só leitura): fe_campaigns, fe_groups, fe_campaign_groups, fe_group_events (entradas/saídas),
 *   fe_link_clicks (cliques). Lê tudo paginado de 1000 em 1000.
 * Regras: campanha "zerada" (stats_since) só conta eventos/cliques depois do zeramento; a conversão geral
 *   desconta as entradas sem campanha (link direto do grupo).
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  MousePointerClick, UserPlus, UserMinus, RefreshCw, TrendingUp,
  Calendar, Percent, Download, Users, Sigma,
} from 'lucide-react';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import ExportContactsDialog from './ExportContactsDialog';
import ReportsCharts, { type TimelinePoint } from './ReportsCharts';

/** Períodos do filtro. */
type PeriodKey = '24h' | '7d' | '30d' | '90d' | 'all';

/** Linha da tabela "Desempenho por Campanha". */
interface CampaignRow {
  id: string;
  name: string;
  slug: string;
  clicks: number;
  entries: number;
  exits: number;
  net: number;
  conversion: number;
}

/** Linha da tabela "Movimentação por Grupo". shared = grupo ligado a mais de uma campanha. */
interface GroupRow {
  id: string;
  jid: string;
  name: string;
  participants: number;
  shared: boolean;
  entries: number;
  exits: number;
  net: number;
}

/** Um evento recente (entrada ou saída de alguém num grupo). */
interface EventRow {
  id: string;
  event_type: string;
  phone: string | null;
  group_id: string | null;
  group_jid: string | null;
  group_name: string;
  campaign_name: string | null;
  created_at: string;
}

/** Opções do seletor de período. */
const PERIOD_OPTIONS: { value: PeriodKey; label: string }[] = [
  { value: '24h', label: 'Últimas 24 horas' },
  { value: '7d', label: 'Últimos 7 dias' },
  { value: '30d', label: 'Últimos 30 dias' },
  { value: '90d', label: 'Últimos 90 dias' },
  { value: 'all', label: 'Todo o histórico' },
];

// ===== Seção: Funções auxiliares (período, data, paginação, linha do tempo) =====
/** Devolve a data/hora de início do período (ISO) ou null para "todo o histórico". */
function periodSince(p: PeriodKey): string | null {
  if (p === 'all') return null;
  const now = Date.now();
  const map: Record<Exclude<PeriodKey, 'all'>, number> = {
    '24h': 24 * 3_600_000,
    '7d': 7 * 24 * 3_600_000,
    '30d': 30 * 24 * 3_600_000,
    '90d': 90 * 24 * 3_600_000,
  };
  return new Date(now - map[p]).toISOString();
}

/** Formata data/hora no padrão brasileiro, horário de Brasília. */
function formatDateBR(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit', month: '2-digit', year: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
}

/** Busca TODAS as linhas de uma consulta em páginas (padrão 1000), driblando o limite de linhas do Supabase. */
async function fetchAllRange<T>(builder: () => any, pageSize = 1000): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await builder().range(from, from + pageSize - 1);
    if (error) throw error;
    const batch = (data || []) as T[];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

/**
 * Monta os pontos da linha do tempo: por hora (24h) ou por dia no horário de Brasília (demais períodos;
 * "todo o histórico" vai do primeiro evento até hoje, no máximo 90 dias). Conta cliques, entradas e saídas em cada ponto.
 */
function buildTimeline(
  events: { event_type: string; created_at: string }[],
  clicks: { clicked_at: string }[],
  period: PeriodKey,
): TimelinePoint[] {
  const isHourly = period === '24h';
  const now = new Date();

  // Determina buckets a preencher
  let bucketCount: number;
  let stepMs: number;
  if (isHourly) {
    bucketCount = 24;
    stepMs = 3_600_000;
  } else if (period === '7d') { bucketCount = 7; stepMs = 86_400_000; }
  else if (period === '30d') { bucketCount = 30; stepMs = 86_400_000; }
  else if (period === '90d') { bucketCount = 90; stepMs = 86_400_000; }
  else {
    // 'all' — do primeiro evento até hoje, cap em 90 dias
    const earliest = [...events, ...clicks].reduce<number | null>((min, row: any) => {
      const t = new Date((row as any).created_at || (row as any).clicked_at).getTime();
      return min === null || t < min ? t : min;
    }, null);
    if (earliest === null) return [];
    const days = Math.min(90, Math.max(1, Math.ceil((now.getTime() - earliest) / 86_400_000)));
    bucketCount = days;
    stepMs = 86_400_000;
  }

  const bucketKey = (d: Date) => {
    if (isHourly) {
      const c = new Date(d);
      c.setMinutes(0, 0, 0);
      return c.getTime();
    }
    // Bucket diário em UTC-3 (Brasília)
    const c = new Date(d.getTime() - 3 * 3_600_000);
    c.setUTCHours(0, 0, 0, 0);
    return c.getTime() + 3 * 3_600_000;
  };

    // Cria todos os pontos vazios (para o gráfico mostrar também os dias/horas sem movimento)
  const startBucket = bucketKey(new Date(now.getTime() - (bucketCount - 1) * stepMs));
  const buckets = new Map<number, TimelinePoint>();
  for (let i = 0; i < bucketCount; i++) {
    const ts = startBucket + i * stepMs;
    const date = new Date(ts);
    const label = isHourly
      ? date.toLocaleTimeString('pt-BR', { hour: '2-digit', timeZone: 'America/Sao_Paulo' }).replace(':00', 'h')
      : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
    buckets.set(ts, { bucket: date.toISOString(), label, clicks: 0, entries: 0, exits: 0 });
  }

    // Soma cada entrada/saída e cada clique no seu ponto (o que cair fora do período é ignorado)
  for (const e of events) {
    const ts = bucketKey(new Date(e.created_at));
    const b = buckets.get(ts);
    if (!b) continue;
    if (e.event_type === 'join') b.entries += 1;
    else if (e.event_type === 'leave') b.exits += 1;
  }
  for (const c of clicks) {
    const ts = bucketKey(new Date(c.clicked_at));
    const b = buckets.get(ts);
    if (b) b.clicks += 1;
  }

  return Array.from(buckets.values());
}

// ===== Seção: Componente da tela =====
/** Tela de relatórios. Não recebe props: usa a loja logada. */
export default function ReportsPanel() {
  const { tenant } = useTenant();
  const [period, setPeriod] = useState<PeriodKey>('30d');
  const [exportMode, setExportMode] = useState<'contacts' | 'movements' | null>(null);
  const [loading, setLoading] = useState(true);

  const [totals, setTotals] = useState({ clicks: 0, entries: 0, exits: 0 });
  const [unattributedEntries, setUnattributedEntries] = useState(0);
  const [campaignRows, setCampaignRows] = useState<CampaignRow[]>([]);
  const [groupRows, setGroupRows] = useState<GroupRow[]>([]);
  const [recentEvents, setRecentEvents] = useState<EventRow[]>([]);
  const [timeline, setTimeline] = useState<TimelinePoint[]>([]);

    /** Carrega tudo do período e calcula os totais, rankings, eventos recentes e linha do tempo. */
  const fetchData = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);

    try {
      const since = periodSince(period);

      // 1. Base data (campanhas, grupos, vínculos) — leve
      const [{ data: campaignsData }, { data: groupsData }, { data: cgData }] = await Promise.all([
        supabase
          .from('fe_campaigns' as any)
          .select('id, name, slug, stats_since')
          .eq('tenant_id', tenant.id),
        supabase
          .from('fe_groups' as any)
          .select('id, group_jid, group_name, participant_count, is_admin')
          .eq('tenant_id', tenant.id),
                // Vínculos campanha↔grupo sem filtro de loja aqui; depois só valem os das campanhas desta loja
        supabase
          .from('fe_campaign_groups' as any)
          .select('campaign_id, group_id'),
      ]);

      const campaigns = (campaignsData || []) as any[];
      const allGroups = (groupsData || []) as any[];
      const links = (cgData || []) as any[];

      const campaignIds = campaigns.map((c) => c.id);
      const campaignById = new Map(campaigns.map((c) => [c.id, c]));
      const linkedGroupIds = new Set(
        links.filter((l) => campaignIds.includes(l.campaign_id)).map((l) => l.group_id),
      );

      // groupId -> campanhas às quais pertence
      const groupToCampaigns = new Map<string, string[]>();
      for (const l of links) {
        if (!campaignIds.includes(l.campaign_id)) continue;
        const arr = groupToCampaigns.get(l.group_id) || [];
        arr.push(l.campaign_id);
        groupToCampaigns.set(l.group_id, arr);
      }

      const groupById = new Map(allGroups.map((g) => [g.id, g]));
      const groupByJid = new Map(allGroups.map((g) => [g.group_jid, g]));

      // Inclui entradas sem campanha de todos os grupos do tenant.
      const events = await fetchAllRange<any>(() => {
          let q: any = supabase
            .from('fe_group_events' as any)
            .select('id, event_type, phone, group_id, group_jid, created_at, campaign_id')
            .eq('tenant_id', tenant.id)
            .order('created_at', { ascending: false });
          if (since) q = q.gte('created_at', since);
          return q;
        });

      // 3. Clicks
      let clicks: any[] = [];
      if (campaignIds.length > 0) {
        clicks = await fetchAllRange<any>(() => {
          let q: any = supabase
            .from('fe_link_clicks' as any)
            .select('campaign_id, clicked_at')
            .in('campaign_id', campaignIds)
            .order('clicked_at', { ascending: false });
          if (since) q = q.gte('clicked_at', since);
          return q;
        });
      }

      // 4. Agregações
      let totalEntries = 0;
      let totalExits = 0;
      const perCampaign = new Map<string, { entries: number; exits: number; clicks: number }>();
      const perGroup = new Map<string, { entries: number; exits: number }>();

      for (const c of campaigns) {
        perCampaign.set(c.id, { entries: 0, exits: 0, clicks: 0 });
      }

      for (const e of events) {
        const grp = (e.group_id && groupById.get(e.group_id))
          || (e.group_jid && groupByJid.get(e.group_jid));

        const isJoin = e.event_type === 'join';
        const isLeave = e.event_type === 'leave';
        if (isJoin) totalEntries += 1;
        if (isLeave) totalExits += 1;

        if (grp && linkedGroupIds.has(grp.id)) {
          const gAgg = perGroup.get(grp.id) || { entries: 0, exits: 0 };
          if (isJoin) gAgg.entries += 1;
          if (isLeave) gAgg.exits += 1;
          perGroup.set(grp.id, gAgg);
        }

        const cAgg = perCampaign.get(e.campaign_id);
        const cSince = (campaignById.get(e.campaign_id) as any)?.stats_since;
        // Campanha zerada: só conta a partir do zeramento (stats_since).
        if (cAgg && !(cSince && new Date(e.created_at) < new Date(cSince))) {
          if (isJoin) cAgg.entries += 1;
          if (isLeave) cAgg.exits += 1;
        }
      }

      for (const cl of clicks) {
        const cAgg = perCampaign.get(cl.campaign_id);
        const cSince = (campaignById.get(cl.campaign_id) as any)?.stats_since;
        if (cAgg && !(cSince && new Date(cl.clicked_at) < new Date(cSince))) cAgg.clicks += 1;
      }

      // 5. Rankings
            // Tabela de campanhas, ordenada por cliques + entradas
      const campaignRowsBuilt: CampaignRow[] = campaigns.map((c) => {
        const agg = perCampaign.get(c.id) || { entries: 0, exits: 0, clicks: 0 };
        return {
          id: c.id,
          name: c.name,
          slug: c.slug,
          clicks: agg.clicks,
          entries: agg.entries,
          exits: agg.exits,
          net: agg.entries - agg.exits,
          conversion: agg.clicks > 0 ? (agg.entries / agg.clicks) * 100 : 0,
        };
      }).sort((a, b) => (b.clicks + b.entries) - (a.clicks + a.entries));

            // Tabela de grupos (só grupos ligados a campanha e com movimento), ordenada pelo saldo
      const groupRowsBuilt: GroupRow[] = Array.from(perGroup.entries())
        .map(([gid, agg]) => {
          const grp = groupById.get(gid);
          return {
            id: gid,
            jid: grp?.group_jid || '',
            name: grp?.group_name || grp?.group_jid || gid,
            participants: grp?.participant_count || 0,
            shared: (groupToCampaigns.get(gid)?.length || 0) > 1,
            entries: agg.entries,
            exits: agg.exits,
            net: agg.entries - agg.exits,
          };
        })
        .filter((r) => r.entries + r.exits > 0)
        .sort((a, b) => b.net - a.net);

            // Últimos 50 eventos com nome do grupo e da campanha
      const recent: EventRow[] = events.slice(0, 50).map((e) => {
        const grp = (e.group_id && groupById.get(e.group_id))
          || (e.group_jid && groupByJid.get(e.group_jid));
        const campName = (campaignById.get(e.campaign_id) as any)?.name || null;
        return {
          id: e.id,
          event_type: e.event_type,
          phone: e.phone,
          group_id: e.group_id,
          group_jid: e.group_jid,
          group_name: grp?.group_name || grp?.group_jid || 'Grupo desconhecido',
          campaign_name: campName,
          created_at: e.created_at,
        };
      });

      setTotals({ clicks: clicks.length, entries: totalEntries, exits: totalExits });
      setUnattributedEntries(events.filter((event) => event.event_type === 'join' && !event.campaign_id).length);
      setCampaignRows(campaignRowsBuilt);
      setGroupRows(groupRowsBuilt);
      setRecentEvents(recent);
      setTimeline(buildTimeline(events, clicks, period));
    } finally {
      setLoading(false);
    }
  }, [tenant, period]);

  useEffect(() => { fetchData(); }, [fetchData]);

    /** Conversão geral: (entradas − entradas sem campanha) ÷ cliques × 100. */
  const conversion = useMemo(
    () => (totals.clicks > 0 ? ((totals.entries - unattributedEntries) / totals.clicks) * 100 : 0),
    [totals, unattributedEntries],
  );
  const net = totals.entries - totals.exits;

    /** Baixa um CSV (separado por ";", com BOM para o Excel) com as tabelas de campanhas e grupos. */
  const exportCsv = () => {
    const rows = [
      ['Tipo', 'Nome', 'Clicks', 'Entradas', 'Saídas', 'Saldo', 'Taxa conversão (%)'],
      ...campaignRows.map((c) => ['Campanha', c.name, c.clicks, c.entries, c.exits, c.net, c.conversion.toFixed(1)]),
      ...groupRows.map((g) => ['Grupo', g.name, '', g.entries, g.exits, g.net, '']),
    ];
    const csv = rows.map((r) => r.map((cell) => {
      const s = String(cell ?? '');
      return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(';')).join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `relatorio-fluxo-envio-${period}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

    /** Cartões de números do topo. */
  const kpiCards = [
    { icon: MousePointerClick, label: 'Clicks em links', value: totals.clicks, tone: 'primary' },
    { icon: UserPlus, label: 'Entradas em grupos', value: totals.entries, tone: 'primary' },
    { icon: UserMinus, label: 'Saídas de grupos', value: totals.exits, tone: 'destructive' },
    { icon: Sigma, label: 'Saldo líquido', value: (net >= 0 ? '+' : '') + net, tone: net >= 0 ? 'primary' : 'destructive' },
    { icon: Percent, label: 'Taxa de conversão', value: `${conversion.toFixed(1)}%`, tone: 'primary' },
  ];

    // ===== Seção: Tela =====
  return (
    <div className="space-y-6">
            {/* Cabeçalho: título, período e botões de exportação/atualizar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold text-foreground">Relatórios</h3>
          <p className="text-sm text-muted-foreground">
            Desempenho consolidado das campanhas do Fluxo de Envio.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={period} onValueChange={(v) => setPeriod(v as PeriodKey)}>
            <SelectTrigger className="w-[190px]">
              <Calendar className="mr-1 h-4 w-4" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIOD_OPTIONS.map((p) => (
                <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" onClick={() => setExportMode('contacts')} disabled={!tenant?.id}>
            <Users className="mr-1 h-4 w-4" /> Exportar contatos
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setExportMode('movements')} disabled={!tenant?.id}>
            <Download className="mr-1 h-4 w-4" /> Exportar movimentação
          </Button>
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={loading}>
            <Download className="mr-1 h-4 w-4" /> CSV
          </Button>
          <Button variant="outline" size="icon" onClick={fetchData} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {kpiCards.map((k) => (
          <Card key={k.label}>
            <CardContent className="flex items-center gap-3 pt-6">
              <div className={`rounded-xl p-3 ${k.tone === 'destructive' ? 'bg-destructive/10' : 'bg-primary/10'}`}>
                <k.icon className={`h-5 w-5 ${k.tone === 'destructive' ? 'text-destructive' : 'text-primary'}`} />
              </div>
              <div className="min-w-0">
                <p className={`text-xl font-bold ${k.tone === 'destructive' ? 'text-destructive' : 'text-foreground'}`}>
                  {loading ? '—' : k.value}
                </p>
                <p className="truncate text-xs text-muted-foreground">{k.label}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <p className="text-sm text-muted-foreground">Entradas sem campanha (link direto): <span className="font-semibold text-foreground">{loading ? '—' : unattributedEntries}</span></p>

      {/* Gráficos futuristas */}
      <ReportsCharts
        timeline={timeline}
        topGroups={groupRows}
        conversion={conversion}
        entries={totals.entries}
        exits={totals.exits}
        clicks={totals.clicks}
      />

      {/* Ranking de Campanhas */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <TrendingUp className="h-4 w-4" /> Desempenho por Campanha
          </CardTitle>
        </CardHeader>
        <CardContent>
          {campaignRows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {loading ? 'Carregando…' : 'Nenhuma campanha cadastrada.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Campanha</TableHead>
                    <TableHead className="text-right">Clicks</TableHead>
                    <TableHead className="text-right">Entradas</TableHead>
                    <TableHead className="text-right">Saídas</TableHead>
                    <TableHead className="text-right">Saldo</TableHead>
                    <TableHead className="text-right">Conversão</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {campaignRows.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.clicks}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.entries}</TableCell>
                      <TableCell className="text-right tabular-nums text-destructive">{c.exits}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        <Badge variant={c.net >= 0 ? 'default' : 'destructive'}>
                          {c.net >= 0 ? '+' : ''}{c.net}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {c.clicks > 0 ? `${c.conversion.toFixed(1)}%` : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Movimentação por Grupo */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4" /> Movimentação por Grupo
          </CardTitle>
        </CardHeader>
        <CardContent>
          {groupRows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {loading ? 'Carregando…' : 'Nenhuma movimentação no período.'}
            </p>
          ) : (
            <div className="max-h-[420px] overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Grupo</TableHead>
                    <TableHead className="text-right">Participantes</TableHead>
                    <TableHead className="text-right">Entradas</TableHead>
                    <TableHead className="text-right">Saídas</TableHead>
                    <TableHead className="text-right">Saldo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {groupRows.map((g) => (
                    <TableRow key={g.id}>
                      <TableCell className="max-w-[260px] truncate font-medium">{g.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{g.participants}{g.shared && <p className="text-xs text-muted-foreground">(compartilhado entre campanhas)</p>}</TableCell>
                      <TableCell className="text-right tabular-nums">{g.entries}</TableCell>
                      <TableCell className="text-right tabular-nums text-destructive">{g.exits}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        <Badge variant={g.net >= 0 ? 'default' : 'destructive'}>
                          {g.net >= 0 ? '+' : ''}{g.net}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Eventos Recentes */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Eventos Recentes</CardTitle>
        </CardHeader>
        <CardContent>
          {recentEvents.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {loading ? 'Carregando…' : 'Nenhum evento registrado no período.'}
            </p>
          ) : (
            <div className="max-h-[400px] space-y-2 overflow-y-auto">
              {recentEvents.map((e) => (
                <div key={e.id} className="flex items-center gap-3 rounded-lg border border-border p-2">
                  {e.event_type === 'join' ? (
                    <UserPlus className="h-4 w-4 shrink-0 text-primary" />
                  ) : (
                    <UserMinus className="h-4 w-4 shrink-0 text-destructive" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">
                      {e.phone || 'Contato desconhecido'}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {e.group_name}{e.campaign_name ? ` • ${e.campaign_name}` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatDateBR(e.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
            {/* Janela de exportação (contatos ou movimentação) */}
      {tenant?.id && exportMode && (
        <ExportContactsDialog open={!!exportMode} onOpenChange={(o) => { if (!o) setExportMode(null); }} tenantId={tenant.id} mode={exportMode} />
      )}
    </div>
  );
}
