/**
 * MonitoramentoMensagens — Painel técnico do super admin com métricas de WhatsApp por empresa.
 *
 * Quem usa: rota "/admin/monitoramento-mensagens" do App.tsx (RequireAuth).
 * O que faz: chama a RPC "admin_whatsapp_activity_metrics" (p_from, p_to) para um dia, mês ou ano
 * (sempre no horário de Brasília) e mostra: total de envios, picos por minuto/hora, tempo médio entre
 * envios, desconexões, itens adicionados, cancelamentos, pagamentos, sem estoque e mensagens em grupo,
 * no total e numa tabela por empresa (com filtro pelo nome da empresa).
 * Serve para acompanhar o ritmo de disparos e achar números que estão caindo (desconectando).
 */
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, RefreshCw, Activity } from "lucide-react";

/** Uma linha devolvida pela RPC: métricas de uma empresa no período. */
type Row = {
  tenant_id: string;
  tenant_name: string;
  total_sent: number;
  msgs_per_minute: number | null;
  msgs_per_hour: number | null;
  item_added_count: number;
  item_added_per_minute: number | null;
  order_cancelled_count: number;
  payment_count: number;
  out_of_stock_count: number;
  group_msg_count: number;
  received_private: number;
  avg_gap_seconds: number | null;
  last_gap_seconds: number | null;
  disconnect_count: number;
  avg_msgs_before_disconnect: number | null;
  last_msgs_before_disconnect: number | null;
};

/** Tipo de período escolhido no filtro. */
type Granularity = "day" | "month" | "year";

/** Completa com zero à esquerda (5 -> "05"). */
function pad(n: number) { return String(n).padStart(2, "0"); }

/**
 * Calcula o intervalo de datas (em UTC) para o período escolhido, considerando o fuso de Brasília (-03:00).
 * Recebe o tipo (dia/mês/ano) e a referência digitada; devolve início, fim e o rótulo para a tela.
 */
function buildRange(g: Granularity, ref: string): { from: string; to: string; label: string } {
  // ref formats: day = YYYY-MM-DD, month = YYYY-MM, year = YYYY
  if (g === "day") {
    const [y, m, d] = ref.split("-").map(Number);
    const from = new Date(Date.UTC(y, m - 1, d, 3, 0, 0)); // 00:00 -03:00 = 03:00 UTC
    const to = new Date(from.getTime() + 24 * 3600 * 1000);
    return { from: from.toISOString(), to: to.toISOString(), label: `${pad(d)}/${pad(m)}/${y}` };
  }
  if (g === "month") {
    const [y, m] = ref.split("-").map(Number);
    const from = new Date(Date.UTC(y, m - 1, 1, 3, 0, 0));
    const to = new Date(Date.UTC(y, m, 1, 3, 0, 0));
    return { from: from.toISOString(), to: to.toISOString(), label: `${pad(m)}/${y}` };
  }
  const y = Number(ref);
  const from = new Date(Date.UTC(y, 0, 1, 3, 0, 0));
  const to = new Date(Date.UTC(y + 1, 0, 1, 3, 0, 0));
  return { from: from.toISOString(), to: to.toISOString(), label: `${y}` };
}

/** Mostra segundos como "Xs", "X min" ou "X h" ("—" quando não há valor). */
function formatDuration(seconds: number | null): string {
  if (seconds == null) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = seconds / 60;
  if (m < 60) return `${m.toFixed(1)} min`;
  const h = m / 60;
  return `${h.toFixed(2)} h`;
}

/** Página do monitoramento de mensagens. */
export default function MonitoramentoMensagens() {
  // Data de "hoje" no horário de Brasília para preencher os filtros por padrão
  const today = new Date();
  const brToday = new Date(today.getTime() - 3 * 3600 * 1000);
  const defaultDay = `${brToday.getUTCFullYear()}-${pad(brToday.getUTCMonth() + 1)}-${pad(brToday.getUTCDate())}`;
  const defaultMonth = `${brToday.getUTCFullYear()}-${pad(brToday.getUTCMonth() + 1)}`;
  const defaultYear = `${brToday.getUTCFullYear()}`;

  // ===== Seção: Filtros e estado =====
  const [granularity, setGranularity] = useState<Granularity>("day");
  const [dayRef, setDayRef] = useState(defaultDay);
  const [monthRef, setMonthRef] = useState(defaultMonth);
  const [yearRef, setYearRef] = useState(defaultYear);
  const [tenantFilter, setTenantFilter] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Referência ativa conforme o tipo de período e o intervalo calculado
  const ref = granularity === "day" ? dayRef : granularity === "month" ? monthRef : yearRef;
  const range = useMemo(() => buildRange(granularity, ref), [granularity, ref]);

  // ===== Seção: Busca das métricas =====
  /** Chama a RPC com o intervalo atual e guarda as linhas (limpa a lista se der erro). */
  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error } = await supabase.rpc("admin_whatsapp_activity_metrics", {
        p_from: range.from,
        p_to: range.to,
      });
      if (error) throw error;
      setRows((data as Row[]) || []);
    } catch (e: any) {
      setError(e.message || "Erro ao carregar métricas");
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  // Recarrega sempre que o intervalo muda
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [range.from, range.to]);

  // Filtro por nome da empresa (feito na memória)
  const filtered = rows.filter(r =>
    !tenantFilter || r.tenant_name.toLowerCase().includes(tenantFilter.toLowerCase())
  );

  // Totais dos cartões: somas, média do tempo entre envios e maiores picos entre as empresas filtradas
  const totals = useMemo(() => {
    const totalSent = filtered.reduce((s, r) => s + Number(r.total_sent || 0), 0);
    const totalReceived = filtered.reduce((s, r) => s + Number(r.received_private || 0), 0);
    const itemAdded = filtered.reduce((s, r) => s + Number(r.item_added_count || 0), 0);
    const orderCancelled = filtered.reduce((s, r) => s + Number(r.order_cancelled_count || 0), 0);
    const payment = filtered.reduce((s, r) => s + Number(r.payment_count || 0), 0);
    const outOfStock = filtered.reduce((s, r) => s + Number(r.out_of_stock_count || 0), 0);
    const groupMsg = filtered.reduce((s, r) => s + Number(r.group_msg_count || 0), 0);
    const disc = filtered.reduce((s, r) => s + Number(r.disconnect_count || 0), 0);
    const gaps = filtered.map(r => Number(r.avg_gap_seconds)).filter(v => !Number.isNaN(v) && v > 0);
    const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
    const itemPeak = filtered.reduce((m, r) => Math.max(m, Number(r.item_added_per_minute || 0)), 0);
    const perMin = filtered.reduce((m, r) => Math.max(m, Number(r.msgs_per_minute || 0)), 0);
    const perHour = filtered.reduce((m, r) => Math.max(m, Number(r.msgs_per_hour || 0)), 0);
    return { totalSent, totalReceived, itemAdded, orderCancelled, payment, outOfStock, groupMsg, disc, avgGap, perMin, perHour, itemAddedPerMin: itemPeak };
  }, [filtered, range.from, range.to]);

  // ===== Seção: Tela =====
  return (
    <div className="p-6 space-y-6 max-w-[1600px] mx-auto">
      <div className="flex items-center gap-3">
        <Activity className="w-6 h-6 text-[#4f46e5]" />
        <h1 className="text-2xl font-bold">Monitoramento de Mensagens</h1>
      </div>

      {/* Filtros: período, data/mês/ano e empresa */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filtros</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div>
            <label className="text-xs text-muted-foreground">Período</label>
            <Select value={granularity} onValueChange={(v) => setGranularity(v as Granularity)}>
              <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="day">Dia</SelectItem>
                <SelectItem value="month">Mês</SelectItem>
                <SelectItem value="year">Ano</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {granularity === "day" && (
            <div>
              <label className="text-xs text-muted-foreground">Data</label>
              <Input type="date" value={dayRef} onChange={(e) => setDayRef(e.target.value)} className="w-[180px]" />
            </div>
          )}
          {granularity === "month" && (
            <div>
              <label className="text-xs text-muted-foreground">Mês</label>
              <Input type="month" value={monthRef} onChange={(e) => setMonthRef(e.target.value)} className="w-[180px]" />
            </div>
          )}
          {granularity === "year" && (
            <div>
              <label className="text-xs text-muted-foreground">Ano</label>
              <Input type="number" min={2020} max={2100} value={yearRef} onChange={(e) => setYearRef(e.target.value)} className="w-[120px]" />
            </div>
          )}
          <div className="flex-1 min-w-[200px]">
            <label className="text-xs text-muted-foreground">Empresa</label>
            <Input placeholder="Buscar empresa..." value={tenantFilter} onChange={(e) => setTenantFilter(e.target.value)} />
          </div>
          <Button onClick={load} disabled={loading} variant="outline">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            <span className="ml-2">Atualizar</span>
          </Button>
        </CardContent>
      </Card>

      {/* Cartões de resumo — linha 1: volume, picos, tempo médio e desconexões */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Total de envios ({range.label})</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-bold">{totals.totalSent.toLocaleString("pt-BR")}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Pico msgs/min</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-bold">{Math.round(totals.perMin).toLocaleString("pt-BR")}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Pico msgs/h</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-bold">{Math.round(totals.perHour).toLocaleString("pt-BR")}</div></CardContent>
        </Card>
        {/* ATENÇÃO: o cartão "Enviadas no privado" mostra o campo received_private (nome sugere recebidas) */}
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Enviadas no privado</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-bold">{totals.totalReceived.toLocaleString("pt-BR")}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Tempo médio entre envios</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{formatDuration(totals.avgGap)}</div>
            <p className="text-xs text-muted-foreground mt-1">Ignora pausas &gt; 230 min</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Desconexões no período</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-bold">{totals.disc.toLocaleString("pt-BR")}</div></CardContent>
        </Card>
      </div>

      {/* Cartões de resumo — linha 2: eventos de pedido e mensagens em grupo */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Item adicionado</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-bold">{totals.itemAdded.toLocaleString("pt-BR")}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Pico item add./min</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-bold">{Math.round(totals.itemAddedPerMin || 0).toLocaleString("pt-BR")}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Pedidos cancelados</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-bold">{totals.orderCancelled.toLocaleString("pt-BR")}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Pagamentos</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-bold">{totals.payment.toLocaleString("pt-BR")}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Sem estoque</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-bold">{totals.outOfStock.toLocaleString("pt-BR")}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Mensagens em grupo</CardTitle></CardHeader>
          <CardContent><div className="text-3xl font-bold">{totals.groupMsg.toLocaleString("pt-BR")}</div></CardContent>
        </Card>
      </div>

      {/* Tabela detalhada por empresa */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Por empresa</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {error && <div className="text-sm text-destructive mb-3">{error}</div>}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Empresa</TableHead>
                <TableHead className="text-right">Enviadas</TableHead>
                <TableHead className="text-right">Msg/min</TableHead>
                <TableHead className="text-right">Msg/h</TableHead>
                <TableHead className="text-right">Item add.</TableHead>
                <TableHead className="text-right">Item add./min</TableHead>
                <TableHead className="text-right">Cancelados</TableHead>
                <TableHead className="text-right">Pagamento</TableHead>
                <TableHead className="text-right">Sem estoque</TableHead>
                <TableHead className="text-right">Grupo</TableHead>
                <TableHead className="text-right">Enviadas privado</TableHead>
                <TableHead className="text-right">Tempo médio</TableHead>
                <TableHead className="text-right">Última pausa</TableHead>
                <TableHead className="text-right">Desconexões</TableHead>
                <TableHead className="text-right">Média até desconectar</TableHead>
                <TableHead className="text-right">Últ. antes de desconectar</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && (
                <TableRow><TableCell colSpan={17} className="text-center py-8"><Loader2 className="w-5 h-5 animate-spin inline" /></TableCell></TableRow>
              )}
              {!loading && filtered.length === 0 && (
                <TableRow><TableCell colSpan={17} className="text-center py-8 text-muted-foreground">Nenhum dado</TableCell></TableRow>
              )}
              {!loading && filtered.map((r) => (
                <TableRow key={r.tenant_id}>
                  <TableCell className="font-medium">{r.tenant_name}</TableCell>
                  <TableCell className="text-right">{Number(r.total_sent).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-right">{r.msgs_per_minute != null ? Math.round(Number(r.msgs_per_minute)).toLocaleString("pt-BR") : "—"}</TableCell>
                  <TableCell className="text-right">{r.msgs_per_hour != null ? Math.round(Number(r.msgs_per_hour)).toLocaleString("pt-BR") : "—"}</TableCell>
                  <TableCell className="text-right">{Number(r.item_added_count || 0).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-right">{Math.round(Number(r.item_added_per_minute || 0)).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-right">{Number(r.order_cancelled_count || 0).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-right">{Number(r.payment_count || 0).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-right">{Number(r.out_of_stock_count || 0).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-right">{Number(r.group_msg_count || 0).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-right">{Number(r.received_private || 0).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-right">{formatDuration(r.avg_gap_seconds != null ? Number(r.avg_gap_seconds) : null)}</TableCell>
                  <TableCell className="text-right">{formatDuration(r.last_gap_seconds != null ? Number(r.last_gap_seconds) : null)}</TableCell>
                  <TableCell className="text-right">{Number(r.disconnect_count).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-right">{r.avg_msgs_before_disconnect != null ? Number(r.avg_msgs_before_disconnect).toFixed(1) : "—"}</TableCell>
                  <TableCell className="text-right">{r.last_msgs_before_disconnect ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
