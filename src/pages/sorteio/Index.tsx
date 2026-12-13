/**
 * Tela "Sorteio" (rota /sorteio, recurso sorteio) — sorteio ponderado pelo valor de compra.
 * A loja escolhe a data (ou intervalo) do evento, o sistema soma quanto cada cliente comprou
 * (tabela orders, só pedidos pagos por padrão) e sorteia no navegador: quem comprou mais tem mais chance.
 * Também busca a foto do WhatsApp da ganhadora (edge function zapi-proxy) e grava a data do prêmio
 * no cadastro da cliente (tabela customers, campo ultimo_sorteio_ganho).
 * Lojas da lista do sorteio por grupos ganham também a aba "Participantes dos grupos" (GroupRaffle).
 */
import { useState, useMemo } from 'react';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2, CalendarIcon, Trophy, Sparkles, Gift, Users } from 'lucide-react';
import { format } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import { ptBR } from 'date-fns/locale';
import { cn } from '@/lib/utils';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { useTenantContext } from '@/contexts/TenantContext';
import { formatPhoneForDisplay } from '@/lib/phone-utils';
import { formatBrasiliaDate } from '@/lib/date-utils';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import GroupRaffle, { GROUP_RAFFLE_TENANTS } from './GroupRaffle';

/** Cliente que concorre: telefone, nome, receita somada, peso no sorteio, chance (%) e nº de pedidos. */
interface Candidate {
  customer_phone: string;
  customer_name: string;
  total_revenue: number;
  weight: number;
  probability: number;
  order_count: number;
}

/** Ganhadora: dados da candidata + data(s) do evento e foto de perfil. */
interface Winner extends Candidate {
  order_id?: number;
  event_date: string;
  event_date_end?: string;
  profile_image?: string;
}

// Loja específica (Roanne) que pode escolher entre "só pagos" e "todos com pedido"
const ROANNE_TENANT_ID = '014457e5-e85f-4d62-874b-6bd0b72213bc';

/** Quem participa: só pedidos pagos ou todos os pedidos. */
type EligibilityMode = 'paid' | 'all';

/** Sorteio por pedidos: configurações, lista de participantes e roleta com a ganhadora. */
const SorteioPedidos = () => {
  const { toast } = useToast();
  const { tenantId } = useTenantContext();
  const [eventRange, setEventRange] = useState<DateRange | undefined>();
  const [winner, setWinner] = useState<Winner | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [excludedPhones, setExcludedPhones] = useState<Set<string>>(new Set());
  const [eligibilityMode, setEligibilityMode] = useState<EligibilityMode>('paid');

  const showEligibilityToggle = tenantId === ROANNE_TENANT_ID;

  // Candidatos filtrados (remove já sorteados na sessão)
  const activeCandidates = useMemo(() => {
    return candidates.filter(c => !excludedPhones.has(c.customer_phone));
  }, [candidates, excludedPhones]);

  // Recalcular probabilidades para candidatos ativos
  const candidatesWithProbability = useMemo(() => {
    const totalWeight = activeCandidates.reduce((sum, c) => sum + c.weight, 0);
    return activeCandidates.map(c => ({
      ...c,
      probability: totalWeight > 0 ? (c.weight / totalWeight) * 100 : 0,
    }));
  }, [activeCandidates]);

  // Buscar foto de perfil do WhatsApp via Z-API
  const getWhatsAppProfilePicture = async (phone: string): Promise<string> => {
    try {
      if (!tenantId) throw new Error('Tenant não identificado');
      const cleanPhone = phone.replace(/\D/g, '');
      const formattedPhone = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;

      const { data, error } = await supabaseTenant.raw.functions.invoke('zapi-proxy', {
        body: { action: 'profile-picture', tenant_id: tenantId, phone: formattedPhone }
      });

      // Aceita retorno de Z-API (link/imgUrl/image) e uazapi (profilePictureUrl)
      const url =
        data?.profilePictureUrl ||
        (data?.link && data.link !== 'null' ? data.link : null) ||
        data?.imgUrl ||
        data?.image ||
        data?.url ||
        data?.picture;
      if (!error && url && !data?.errorMessage) return url as string;
    } catch (error) {
      console.log('Erro ao buscar foto do WhatsApp:', error);
    }
    const lastDigits = phone.replace(/\D/g, '').slice(-2);
    return `https://ui-avatars.com/api/?name=${lastDigits}&background=9b59b6&color=fff&size=256&format=png&rounded=true&bold=true`;
  };

  // Carregar candidatos elegíveis
  /**
   * Calcula os participantes do período: busca os pedidos, soma a receita por telefone,
   * completa nomes pelo cadastro de clientes e calcula peso e chance de cada um.
   */
  const loadCandidates = async () => {
    if (!eventRange?.from) {
      toast({ title: 'Erro', description: 'Selecione a data (ou intervalo) do evento', variant: 'destructive' });
      return;
    }

    setLoadingCandidates(true);
    setWinner(null);
    setExcludedPhones(new Set());

    try {
      const fromDate = format(eventRange.from, 'yyyy-MM-dd');
      const toDate = format(eventRange.to ?? eventRange.from, 'yyyy-MM-dd');
      const usePaidOnly = showEligibilityToggle ? eligibilityMode === 'paid' : true;

      // Buscar pedidos da data (pagos ou todos, conforme modo)
      let query = supabaseTenant
        .from('orders')
        .select('id, customer_phone, customer_name, total_amount, event_date, is_paid')
        .gte('event_date', fromDate)
        .lte('event_date', toDate);

      if (usePaidOnly) {
        query = query.eq('is_paid', true);
      }

      const { data: paidOrders, error } = await query;

      if (error) throw error;

      if (!paidOrders || paidOrders.length === 0) {
        toast({ title: 'Nenhum Pedido', description: usePaidOnly ? 'Não há pedidos pagos nesse período.' : 'Não há pedidos nesse período.', variant: 'destructive' });
        setCandidates([]);
        return;
      }

      // Agrupar por telefone (cliente) e somar receita
      const customerMap = new Map<string, { name: string; revenue: number; count: number }>();

      for (const order of paidOrders) {
        const phone = order.customer_phone;
        const existing = customerMap.get(phone);
        if (existing) {
          existing.revenue += Number(order.total_amount);
          existing.count += 1;
          if (!existing.name && order.customer_name) existing.name = order.customer_name;
        } else {
          customerMap.set(phone, {
            name: order.customer_name || phone,
            revenue: Number(order.total_amount),
            count: 1,
          });
        }
      }

      // Buscar nomes de customers para quem não tem nome no pedido
      const phonesWithoutName = Array.from(customerMap.entries())
        .filter(([_, v]) => !v.name || v.name === _.toString())
        .map(([phone]) => phone);

      if (phonesWithoutName.length > 0) {
        // ATENÇÃO: busca todos os clientes da loja (sem filtrar pelos telefones sem nome); com muitos clientes pode ficar lento ou vir incompleto.
        const { data: customerData } = await supabaseTenant
          .from('customers')
          .select('phone, name');

        if (customerData) {
          for (const c of customerData) {
            const entry = customerMap.get(c.phone);
            if (entry && (!entry.name || entry.name === c.phone)) {
              entry.name = c.name;
            }
          }
        }
      }

      // ATENÇÃO: o comentário abaixo descreve uma fórmula antiga; o peso real é a própria receita (mínimo 1).
      // Calcular pesos: Peso = 1.0 + (receita / 100) * 0.1
      const candidateList: Candidate[] = [];
      let totalWeight = 0;

      customerMap.forEach((value, phone) => {
        // Peso proporcional puro: quem gastou mais tem chance diretamente proporcional ao valor
        // Piso mínimo de R$ 1 para evitar peso zero em pedidos de valor irrisório
        const weight = Math.max(1, value.revenue);
        totalWeight += weight;
        candidateList.push({
          customer_phone: phone,
          customer_name: value.name,
          total_revenue: value.revenue,
          weight,
          probability: 0, // será recalculado
          order_count: value.count,
        });
      });

      // Calcular probabilidades
      const withProb = candidateList.map(c => ({
        ...c,
        probability: (c.weight / totalWeight) * 100,
      }));

      // Ordenar por peso decrescente
      withProb.sort((a, b) => b.weight - a.weight);

      setCandidates(withProb);

      toast({ title: 'Candidatos Carregados', description: `${withProb.length} clientes elegíveis encontrados.` });
    } catch (error: any) {
      console.error('Error loading candidates:', error);
      toast({ title: 'Erro', description: error?.message || 'Erro ao carregar candidatos', variant: 'destructive' });
    } finally {
      setLoadingCandidates(false);
    }
  };

  // Sorteio ponderado (roleta)
  /** Gira a roleta: sorteia uma candidata pelo peso, busca a foto, registra a ganhadora e a tira dos próximos giros. */
  const performRaffle = async () => {
    if (candidatesWithProbability.length === 0) {
      toast({ title: 'Erro', description: 'Nenhum candidato disponível para sorteio.', variant: 'destructive' });
      return;
    }

    setLoading(true);

    try {
      // Sorteio ponderado: número aleatório entre 0 e o peso total; vence quem "consumir" esse número
      const totalWeight = candidatesWithProbability.reduce((sum, c) => sum + c.weight, 0);
      let random = Math.random() * totalWeight;

      let selected: Candidate | null = null;
      for (const candidate of candidatesWithProbability) {
        random -= candidate.weight;
        if (random <= 0) {
          selected = candidate;
          break;
        }
      }

      // Fallback
      if (!selected) selected = candidatesWithProbability[candidatesWithProbability.length - 1];

      // Buscar foto de perfil
      const profileImage = await getWhatsAppProfilePicture(selected.customer_phone);

      const fromDate = format(eventRange!.from!, 'yyyy-MM-dd');
      const toDate = format(eventRange!.to ?? eventRange!.from!, 'yyyy-MM-dd');

      const winnerData: Winner = {
        ...selected,
        event_date: fromDate,
        event_date_end: toDate !== fromDate ? toDate : undefined,
        profile_image: profileImage,
      };

      setWinner(winnerData);

      // Adicionar à lista de excluídos para próximos giros na mesma sessão
      setExcludedPhones(prev => new Set([...prev, selected!.customer_phone]));

      // Atualizar ultimo_sorteio_ganho no banco
      try {
        await supabaseTenant
          .from('customers')
          .update({ ultimo_sorteio_ganho: new Date().toISOString() } as any)
          .eq('phone', selected.customer_phone);
      } catch (e) {
        console.log('Aviso: campo ultimo_sorteio_ganho pode não existir ainda:', e);
      }

      toast({ title: '🎉 Sorteio Realizado!', description: `${selected.customer_name} foi sorteado(a)!` });
    } catch (error: any) {
      console.error('Error performing raffle:', error);
      toast({ title: 'Erro', description: error?.message || 'Erro ao realizar sorteio', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  /** Recomeça do zero: limpa ganhadora, participantes, excluídas e data. */
  const newRaffle = () => {
    setWinner(null);
    setCandidates([]);
    setExcludedPhones(new Set());
    setEventRange(undefined);
  };

  /** Formata valor em reais (R$). */
  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  };

  // ===== Seção: Tela do sorteio por pedidos =====
  return (
    <div className="container mx-auto py-6 max-w-[1600px] space-y-6">
      {/* Header */}
      <div className="flex justify-between items-start gap-4">
        <div>
          <h1 className="text-2xl font-bold">Sorteio</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Realize sorteios ponderados por valor de compra
          </p>
        </div>
        {(candidates.length > 0 || winner) && (
          <Button onClick={newRaffle} variant="outline" size="sm">
            Novo Sorteio
          </Button>
        )}
      </div>

      {/* 3 colunas */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Coluna 1: Configurações */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Configurações do Sorteio</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              {/* Escolha da data ou intervalo do evento */}
              <label className="text-sm font-medium">Data(s) do Evento</label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className={cn("w-full justify-start text-left font-normal", !eventRange?.from && "text-muted-foreground")}
                  >
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {eventRange?.from ? (
                      eventRange.to && format(eventRange.to, 'yyyy-MM-dd') !== format(eventRange.from, 'yyyy-MM-dd')
                        ? `${format(eventRange.from, 'dd/MM/yyyy', { locale: ptBR })} — ${format(eventRange.to, 'dd/MM/yyyy', { locale: ptBR })}`
                        : format(eventRange.from, "PPP", { locale: ptBR })
                    ) : "Selecionar data ou intervalo"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="range"
                    selected={eventRange}
                    onSelect={setEventRange}
                    numberOfMonths={2}
                    initialFocus
                    className="pointer-events-auto"
                  />
                </PopoverContent>
              </Popover>
              <p className="text-xs text-muted-foreground">
                Clique em uma data para dia único ou selecione duas datas para um intervalo.
              </p>
            </div>

            {/* Escolha de quem participa (só para a loja liberada) */}
            {showEligibilityToggle && (
              <div className="space-y-2">
                <label className="text-sm font-medium">Quem participa</label>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant={eligibilityMode === 'paid' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setEligibilityMode('paid')}
                    className="w-full"
                  >
                    Só pedidos pagos
                  </Button>
                  <Button
                    type="button"
                    variant={eligibilityMode === 'all' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setEligibilityMode('all')}
                    className="w-full"
                  >
                    Todos com pedido
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {eligibilityMode === 'paid'
                    ? 'Somente clientes com pedidos pagos na data selecionada.'
                    : 'Todos os clientes com pedido (pago ou não) na data selecionada.'}
                </p>
              </div>
            )}

            {/* Botão de calcular participantes */}
            <Button
              onClick={loadCandidates}
              disabled={loadingCandidates || !eventRange?.from}
              className="w-full"
              size="lg"
            >
              {loadingCandidates ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Users className="h-4 w-4 mr-2" />}
              {loadingCandidates ? 'Carregando...' : 'Calcular participantes'}
            </Button>

            <Separator />

            {/* Explicação das regras do sorteio */}
            <div className="space-y-2 text-xs text-muted-foreground">
              <div className="flex items-start gap-2">
                <div className="w-1.5 h-1.5 bg-primary rounded-full mt-1.5 shrink-0" />
                <span>
                  {showEligibilityToggle && eligibilityMode === 'all'
                    ? <>Todos os pedidos <strong className="text-foreground">(pagos ou não)</strong> da data participam</>
                    : <>Apenas pedidos <strong className="text-foreground">PAGOS</strong> da data participam</>}
                </span>
              </div>
              <div className="flex items-start gap-2">
                <div className="w-1.5 h-1.5 bg-primary rounded-full mt-1.5 shrink-0" />
                <span><strong className="text-foreground">Peso</strong> = Receita Paga (proporcional puro)</span>
              </div>
              <div className="flex items-start gap-2">
                <div className="w-1.5 h-1.5 bg-primary rounded-full mt-1.5 shrink-0" />
                <span>Quem compra mais tem <strong className="text-foreground">maior chance</strong></span>
              </div>
              <div className="flex items-start gap-2">
                <div className="w-1.5 h-1.5 bg-primary rounded-full mt-1.5 shrink-0" />
                <span>Ganhadores são <strong className="text-foreground">removidos</strong> da roleta na sessão</span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Coluna 2: Participantes */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-lg">
              <span>Participantes</span>
              {candidatesWithProbability.length > 0 && (
                <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-primary/10 text-primary">
                  {candidatesWithProbability.length} participantes
                </span>
              )}
            </CardTitle>
            {excludedPhones.size > 0 && (
              <p className="text-xs text-muted-foreground">{excludedPhones.size} já sorteado(s)</p>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {/* Tabela com os 8 primeiros participantes (maior peso primeiro) */}
            {candidatesWithProbability.length === 0 ? (
              <div className="px-6 pb-6 text-sm text-muted-foreground text-center py-8">
                Selecione uma data e clique em "Calcular participantes"
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="border-foreground/10">
                    <TableHead className="text-xs uppercase tracking-wide">Cliente</TableHead>
                    <TableHead className="text-xs uppercase tracking-wide">Rec. Paga</TableHead>
                    <TableHead className="text-xs uppercase tracking-wide text-right">Peso</TableHead>
                    <TableHead className="text-xs uppercase tracking-wide text-right">Prob.</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {candidatesWithProbability.slice(0, 8).map((candidate) => (
                    <TableRow key={candidate.customer_phone} className="border-foreground/5">
                      <TableCell className="py-3">
                        <div className="font-medium text-sm">{candidate.customer_name}</div>
                      </TableCell>
                      <TableCell className="py-3 font-mono text-sm">
                        {formatCurrency(candidate.total_revenue)}
                      </TableCell>
                      <TableCell className="py-3 text-right font-mono text-sm">
                        {candidate.weight.toFixed(2)}
                      </TableCell>
                      <TableCell className="py-3 text-right font-mono text-sm text-primary">
                        {candidate.probability.toFixed(1)}%
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {candidatesWithProbability.length > 8 && (
              <div className="px-6 py-3 text-xs italic text-muted-foreground">
                ... mais {candidatesWithProbability.length - 8} participantes
              </div>
            )}
          </CardContent>
        </Card>

        {/* Coluna 3: Realizar Sorteio */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg text-center">Realizar Sorteio</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* Círculo da roleta: gira enquanto sorteia e mostra a foto da ganhadora */}
            <div className="flex items-center justify-center py-4">
              <div className={cn(
                "w-40 h-40 rounded-full border-[6px] border-primary/30 bg-primary/5 flex items-center justify-center transition-transform",
                loading && "animate-spin border-primary"
              )}>
                {winner?.profile_image ? (
                  <img
                    src={winner.profile_image}
                    alt={winner.customer_name}
                    className="w-32 h-32 rounded-full object-cover"
                  />
                ) : (
                  <Trophy className="w-16 h-16 text-primary" strokeWidth={1.5} />
                )}
              </div>
            </div>

            <Button
              onClick={performRaffle}
              disabled={loading || candidatesWithProbability.length === 0}
              className="w-full"
              size="lg"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Sparkles className="h-4 w-4 mr-2" />}
              {loading ? 'Sorteando...' : 'Girar Roleta'}
            </Button>

            {/* Cartão com os dados da ganhadora */}
            {winner && (
              <div className="rounded-lg bg-primary/5 border border-primary/20 p-4 text-center space-y-1">
                <div className="text-sm text-primary font-medium">🎉 Ganhadora</div>
                <div className="text-xl font-bold">{winner.customer_name}</div>
                <div className="text-sm text-muted-foreground">{formatPhoneForDisplay(winner.customer_phone)}</div>
                <div className="text-xs text-muted-foreground pt-1">
                  Receita: {formatCurrency(winner.total_revenue)} · Probabilidade: {winner.probability.toFixed(1)}%
                </div>
                <div className="text-xs text-muted-foreground">
                  {winner.event_date_end
                    ? `${formatBrasiliaDate(winner.event_date)} — ${formatBrasiliaDate(winner.event_date_end)}`
                    : formatBrasiliaDate(winner.event_date)} · {winner.order_count} pedido(s)
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

// Lojas liberadas ganham a aba "Participantes dos grupos"; as demais seguem só com o sorteio por pedidos.
/** Tela principal: lojas comuns veem só o sorteio por pedidos; lojas liberadas veem as duas abas. */
const Sorteio = () => {
  const { tenantId } = useTenantContext();
  if (!tenantId || !GROUP_RAFFLE_TENANTS.includes(tenantId)) return <SorteioPedidos />;
  return (
    <div className="container mx-auto pt-6 max-w-[1600px]">
      <Tabs defaultValue="grupos">
        <TabsList>
          <TabsTrigger value="grupos">Participantes dos grupos</TabsTrigger>
          <TabsTrigger value="pedidos">Por pedidos pagos</TabsTrigger>
        </TabsList>
        {/* Aba de sorteio entre participantes dos grupos de WhatsApp */}
        <TabsContent value="grupos" className="pt-4">
          <div className="mb-4">
            <h1 className="text-2xl font-bold">Sorteio entre participantes dos grupos</h1>
            <p className="text-sm text-muted-foreground mt-1">Sorteia entre quem está nos grupos de WhatsApp agora. O resultado aparece só aqui.</p>
          </div>
          <GroupRaffle tenantId={tenantId} />
        </TabsContent>
        <TabsContent value="pedidos"><SorteioPedidos /></TabsContent>
      </Tabs>
    </div>
  );
};

export default Sorteio;
