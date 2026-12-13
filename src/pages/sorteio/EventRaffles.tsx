/**
 * Tela "Sorteios" por evento (rota /live-sorteios, recurso live_sorteios).
 * Aba Sorteio: a loja escolhe tipo (Live/Bazar) e data, vê quantas clientes participam e abre a roleta.
 * Aba Sorteados: histórico de sorteios com filtros, abrir pedido e excluir registro.
 * O sorteio é feito no banco pelas funções sorteio_evento_lista, sorteio_evento_participantes,
 * sorteio_evento_sortear e sorteio_evento_excluir; o histórico vem da tabela event_raffle_draws.
 * Os filtros ficam na URL (dá para recarregar a página sem perder a escolha).
 * A animação fica na janela EventRaffleModal.
 */
import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Trash2, Trophy, Users, X } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { useConfirmDialog } from '@/hooks/useConfirmDialog';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { useTenantContext } from '@/contexts/TenantContext';
import { formatBrasiliaDate, formatBrasiliaDateTime, getBrasiliaDateISO, getBrasiliaDayBoundsISO } from '@/lib/date-utils';
import { ViewOrderDialog } from '@/components/ViewOrderDialog';
import {
  type Participante, type TipoEvento, EVENTOS_CONHECIDOS, nomeEvento, nomeStatusPagamento, telefoneCompleto, tipoDoEvento,
} from '@/lib/sorteio-evento';
import EventRaffleModal from './EventRaffleModal';

/** Evento encontrado numa data: código do evento, total de clientes e quantas pagaram. */
interface EventoDaData { event_type: string; clientes: number; clientes_pagos: number }

/** Um sorteio já feito (linha de event_raffle_draws): ganhador, pedidos dele e situação do pagamento. */
interface Sorteado {
  id: string;
  created_at: string;
  event_type: string;
  event_date: string;
  somente_pagos: boolean;
  participants_count: number;
  winner_key: string;
  winner_phone: string | null;
  winner_instagram: string | null;
  winner_tiktok: string | null;
  winner_name: string | null;
  order_ids: number[];
  payment_status: string;
}

/** Atalho para chamar uma função do banco (RPC) pelo cliente do Supabase da loja. */
const rpc = (fn: string, args: Record<string, unknown>) => (supabaseTenant.raw as any).rpc(fn, args);

/** Traduz o erro do servidor para uma mensagem amigável em português. */
function mensagemErro(e: any): string {
  const m = String(e?.message || '');
  if (m.includes('SEM_PARTICIPANTES')) return 'Não há participantes para sortear neste evento.';
  if (m.includes('SEM_ACESSO')) return 'Você não tem acesso aos sorteios desta loja.';
  if (m.includes('Failed to fetch')) return 'Sem conexão com o servidor. Confira a internet e tente de novo.';
  return m || 'Tente novamente.';
}

/** Tela de sorteios por evento, com as abas Sorteio e Sorteados. */
export default function EventRaffles() {
  const { tenantId } = useTenantContext();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  /** Grava/apaga parâmetros na URL (valor vazio ou nulo remove o parâmetro). */
  const set = (patch: Record<string, string | null>) =>
    setSp((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) { if (v === null || v === '') next.delete(k); else next.set(k, v); }
      return next;
    }, { replace: true });

  // Aba aberta (vem da URL)
  const aba = sp.get('aba') === 'sorteados' ? 'sorteados' : 'sorteio';

  // ---- Aba Sorteio -------------------------------------------------------
  const tipo: TipoEvento = sp.get('tipo') === 'bazar' ? 'bazar' : 'live';
  const data = sp.get('data') || '';
  const eventoEscolhido = sp.get('evento') || '';
  const somentePagos = sp.get('pagos') !== '0';
  const excluirSorteados = sp.get('excluir') === '1';
  const mascarar = sp.get('mascarar') === '1';

  // Busca os eventos (lives/bazares) que tiveram pedido na data escolhida
  const eventosQ = useQuery({
    queryKey: ['sorteio-eventos', tenantId, data],
    enabled: !!tenantId && !!data,
    queryFn: async () => {
      const { data: rows, error } = await rpc('sorteio_evento_lista', { _tenant_id: tenantId, _event_date: data });
      if (error) throw error;
      return (rows || []) as EventoDaData[];
    },
  });
  // Só os eventos do tipo escolhido; se houver só um, ele é escolhido automaticamente
  const eventosDoTipo = useMemo(() => (eventosQ.data || []).filter((e) => tipoDoEvento(e.event_type) === tipo), [eventosQ.data, tipo]);
  const evento = eventosDoTipo.length === 1
    ? eventosDoTipo[0].event_type
    : (eventosDoTipo.some((e) => e.event_type === eventoEscolhido) ? eventoEscolhido : '');

  // Busca a lista de participantes do evento conforme as opções (só pagos, tirar já sorteadas)
  const participantesQ = useQuery({
    queryKey: ['sorteio-participantes', tenantId, evento, data, somentePagos, excluirSorteados],
    enabled: !!tenantId && !!data && !!evento,
    queryFn: async () => {
      const { data: rows, error } = await rpc('sorteio_evento_participantes', {
        _tenant_id: tenantId, _event_type: evento, _event_date: data, _somente_pagos: somentePagos, _excluir_sorteados: excluirSorteados,
      });
      if (error) throw error;
      return (rows || []) as Participante[];
    },
  });
  const participantes = participantesQ.data || [];
  const total = participantes.length;

  const [sorteando, setSorteando] = useState(false);
  const [modal, setModal] = useState<{ id: string | null; ganhador: Participante | null; participantes: Participante[] } | null>(null);
  // Mesmo pedido de sorteio é reenviado com a mesma chave se a rede falhar: o servidor não sorteia duas vezes.
  const pedidoRef = useRef<{ chave: string; requestId: string } | null>(null);

  // Abre a roleta rolando devagar; o sorteio só acontece em "Iniciar sorteio".
  const abrirRoleta = () => {
    if (!evento || total === 0) return;
    setModal({ id: null, ganhador: null, participantes });
  };

  /** "Novo sorteio" na janela: volta a roleta para a espera, ou fecha se não sobrou ninguém. */
  const novoSorteio = () => {
    if (total === 0) {
      setModal(null);
      toast({ title: 'Não há mais participantes', description: 'Todos os clientes deste evento já foram sorteados.' });
      return;
    }
    setModal({ id: null, ganhador: null, participantes });
  };

  /**
   * "Iniciar sorteio": pede ao servidor para sortear e entrega o ganhador para a roleta.
   * Reaproveita o mesmo identificador de pedido se as opções não mudaram (evita sorteio duplicado).
   */
  const sortear = async () => {
    if (!tenantId || !evento || !data || sorteando) return;
    const chave = [tenantId, evento, data, somentePagos, excluirSorteados].join('|');
    if (!pedidoRef.current || pedidoRef.current.chave !== chave) pedidoRef.current = { chave, requestId: crypto.randomUUID() };
    setSorteando(true);
    try {
      // Chama o sorteio no servidor
      const { data: row, error } = await rpc('sorteio_evento_sortear', {
        _tenant_id: tenantId, _event_type: evento, _event_date: data, _somente_pagos: somentePagos,
        _excluir_sorteados: excluirSorteados, _request_id: pedidoRef.current.requestId,
      });
      if (error) throw error;
      const r = (Array.isArray(row) ? row[0] : row) as Sorteado;
      if (!r?.id) throw new Error('O servidor não devolveu o resultado do sorteio.');
      pedidoRef.current = null;
      // Acha o ganhador na lista já carregada; se não achar, monta com os dados que o servidor devolveu
      const ganhador: Participante = participantes.find((p) => p.chave === r.winner_key) || {
        chave: r.winner_key, phone: r.winner_phone, instagram: r.winner_instagram, tiktok: r.winner_tiktok,
        name: r.winner_name, order_ids: r.order_ids || [], payment_status: r.payment_status,
      };
      // mantém na roleta a mesma lista que já estava rolando antes de iniciar
      setModal((m) => ({ id: r.id, ganhador, participantes: m?.participantes.length ? m.participantes : [ganhador] }));
      qc.invalidateQueries({ queryKey: ['sorteio-participantes'] });
      qc.invalidateQueries({ queryKey: ['sorteio-sorteados'] });
    // Erro: se não há mais participantes, descarta o pedido e recarrega a lista
    } catch (e: any) {
      const semGente = String(e?.message || '').includes('SEM_PARTICIPANTES');
      if (semGente) { pedidoRef.current = null; qc.invalidateQueries({ queryKey: ['sorteio-participantes'] }); }
      toast({ title: 'Sorteio não realizado', description: mensagemErro(e), variant: 'destructive' });
    } finally {
      setSorteando(false);
    }
  };

  // ---- Aba Sorteados -----------------------------------------------------
  const fDe = sp.get('de') || '';
  const fAte = sp.get('ate') || '';
  const fEvento = sp.get('fevento') || '';
  const fTel = sp.get('tel') || '';
  const fArroba = sp.get('arroba') || '';
  const fPedido = sp.get('pedido') || '';
  const temFiltro = !!(fDe || fAte || fEvento || fTel || fArroba || fPedido);

  // Busca o histórico de sorteios (até 300), aplicando os filtros da aba Sorteados
  const sorteadosQ = useQuery({
    queryKey: ['sorteio-sorteados', tenantId, fDe, fAte, fEvento, fTel, fArroba, fPedido],
    enabled: !!tenantId && aba === 'sorteados',
    queryFn: async () => {
      let q: any = (supabaseTenant.raw as any).from('event_raffle_draws').select('*').eq('tenant_id', tenantId)
        .is('deleted_at', null); // excluídos ficam guardados no banco, fora da listagem
      // Filtros: período, evento, telefone, @ (Instagram ou TikTok) e número do pedido
      if (fDe) q = q.gte('created_at', getBrasiliaDayBoundsISO(fDe).start);
      if (fAte) q = q.lte('created_at', getBrasiliaDayBoundsISO(fAte).end);
      if (fEvento) q = q.eq('event_type', fEvento);
      const tel = fTel.replace(/\D/g, '');
      if (tel) q = q.ilike('winner_phone', `%${tel}%`);
      const arroba = fArroba.trim().replace(/^@+/, '').replace(/[%,()]/g, '');
      if (arroba) q = q.or(`winner_instagram.ilike.%${arroba}%,winner_tiktok.ilike.%${arroba}%`);
      const pedido = Number(fPedido.replace(/\D/g, ''));
      if (pedido) q = q.contains('order_ids', [pedido]);
      const { data: rows, error } = await q.order('created_at', { ascending: false }).limit(300);
      if (error) throw error;
      return (rows || []) as Sorteado[];
    },
  });

  // Excluir um sorteio do histórico: o servidor confere o acesso e só marca data e operador (nada é apagado).
  const { confirm, confirmDialogElement } = useConfirmDialog();
  const [excluindo, setExcluindo] = useState<string | null>(null);
  const excluirSorteio = async (s: Sorteado) => {
    if (excluindo) return;
    const quem = s.winner_instagram ? `@${s.winner_instagram}` : s.winner_tiktok ? `@${s.winner_tiktok}` : s.winner_phone ? telefoneCompleto(s.winner_phone) : s.winner_name || 'esta cliente';
    const ok = await confirm({
      title: 'Excluir este sorteio?',
      description: `O sorteio de ${quem} (${nomeEvento(s.event_type)} · ${formatBrasiliaDate(s.event_date)}) sai da lista de sorteados e a cliente volta a poder ser sorteada neste evento. `
        + 'Isso remove apenas o registro do sorteio: a cliente, os pedidos e os pagamentos continuam como estão.',
      confirmText: 'Excluir sorteio',
      cancelText: 'Cancelar',
      variant: 'destructive',
    });
    // Pede a exclusão ao servidor e recarrega histórico e participantes
    if (!ok) return;
    setExcluindo(s.id);
    try {
      const { data: row, error } = await rpc('sorteio_evento_excluir', { _draw_id: s.id });
      if (error) throw error;
      const r = Array.isArray(row) ? row[0] : row;
      if (!r?.deleted_at) throw new Error('O servidor não confirmou a exclusão.');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['sorteio-sorteados'] }),
        qc.invalidateQueries({ queryKey: ['sorteio-participantes'] }),
      ]);
      toast({ title: 'Sorteio excluído', description: 'O registro saiu da lista de sorteados.' });
    } catch (e: any) {
      toast({ title: 'Não foi possível excluir o sorteio', description: mensagemErro(e), variant: 'destructive' });
    } finally {
      setExcluindo(null);
    }
  };

  // Abrir o pedido clicado (mesma janela usada nas outras telas).
  const [pedidoAberto, setPedidoAberto] = useState<any>(null);
  const [abrindoPedido, setAbrindoPedido] = useState<number | null>(null);
  /** Abre o pedido clicado: busca o pedido, os dados da cliente e os itens do carrinho, e mostra na janela de pedido. */
  const abrirPedido = async (id: number) => {
    setAbrindoPedido(id);
    try {
      const { data: o, error } = await supabaseTenant.from('orders').select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      if (!o) throw new Error('Pedido não encontrado.');
      // Busca em paralelo a cliente (pelo telefone do pedido) e os itens do carrinho do pedido
      const [{ data: c }, { data: itens }] = await Promise.all([
        supabaseTenant.from('customers')
          .select('phone, name, cpf, street, number, complement, neighborhood, city, state, cep, instagram, bling_contact_id')
          .eq('phone', (o as any).customer_phone).limit(1),
        (o as any).cart_id
          ? supabaseTenant.raw.from('cart_items')
              .select('id, cart_id, qty, unit_price, product_name, product_code, product_image_url, product:products!cart_items_product_id_fkey (name, code, image_url, color, size)')
              .eq('cart_id', (o as any).cart_id)
          : Promise.resolve({ data: [] } as any),
      ]);
      setPedidoAberto({ ...(o as any), customer: (c as any[])?.[0] || undefined, cart_items: itens || [] });
    } catch (e: any) {
      toast({ title: 'Não foi possível abrir o pedido', description: e?.message || 'Tente novamente.', variant: 'destructive' });
    } finally {
      setAbrindoPedido(null);
    }
  };

  // Título mostrado na janela do sorteio (nome do evento + data)
  const tituloEvento = evento && data ? `${nomeEvento(evento)} · ${formatBrasiliaDate(data)}` : '';

  // ===== Seção: Tela =====
  return (
    <div className="container mx-auto max-w-[1600px] space-y-6 py-6">
      {/* Cabeçalho da página */}
      <div>
        <h1 className="text-2xl font-bold">Sorteios</h1>
        <p className="mt-1 text-sm text-muted-foreground">Sorteie entre as clientes de uma Live ou de um Bazar. Cada cliente tem uma chance.</p>
      </div>

      {/* Abas Sorteio / Sorteados */}
      <Tabs value={aba} onValueChange={(v) => set({ aba: v === 'sorteados' ? 'sorteados' : null })}>
        <TabsList>
          <TabsTrigger value="sorteio">Sorteio</TabsTrigger>
          <TabsTrigger value="sorteados">Sorteados</TabsTrigger>
        </TabsList>

        {/* ===== Aba Sorteio ===== */}
        <TabsContent value="sorteio" className="mt-4">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Cartão Evento: tipo, data, escolha do evento e opções */}
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-lg">Evento</CardTitle>
                <CardDescription>Escolha o tipo e a data do evento.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="sorteio-tipo">Tipo do evento</Label>
                    <Select value={tipo} onValueChange={(v) => set({ tipo: v === 'bazar' ? 'bazar' : null, evento: null })}>
                      <SelectTrigger id="sorteio-tipo"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="live">Live</SelectItem>
                        <SelectItem value="bazar">Bazar</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="sorteio-data">Data do evento</Label>
                    <Input id="sorteio-data" type="date" value={data} max={getBrasiliaDateISO()} onChange={(e) => set({ data: e.target.value, evento: null })} />
                  </div>
                </div>

                {/* Situação da busca de eventos e escolha quando há mais de um evento na data */}
                {data && eventosQ.isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Buscando eventos…</p>}
                {data && eventosQ.isError && <p className="text-sm text-destructive">Não foi possível buscar os eventos: {mensagemErro(eventosQ.error)}</p>}
                {data && eventosQ.isSuccess && eventosDoTipo.length === 0 && (
                  <p className="text-sm text-muted-foreground">Nenhum pedido de {tipo === 'live' ? 'Live' : 'Bazar'} nessa data.</p>
                )}
                {eventosDoTipo.length > 1 && (
                  <div className="space-y-2">
                    <Label htmlFor="sorteio-evento">Há mais de um evento nessa data. Qual deles?</Label>
                    <Select value={evento} onValueChange={(v) => set({ evento: v })}>
                      <SelectTrigger id="sorteio-evento"><SelectValue placeholder="Escolha o evento" /></SelectTrigger>
                      <SelectContent>
                        {eventosDoTipo.map((e) => (
                          <SelectItem key={e.event_type} value={e.event_type}>
                            {nomeEvento(e.event_type)} · {e.clientes} {e.clientes === 1 ? 'cliente' : 'clientes'} ({e.clientes_pagos} com pagamento)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {eventosDoTipo.length === 1 && (
                  <p className="text-sm">Evento: <b>{nomeEvento(eventosDoTipo[0].event_type)}</b> · {formatBrasiliaDate(data)}</p>
                )}

                {/* Quem participa: só pagos ou todas */}
                <div className="space-y-2">
                  <Label>Quem participa</Label>
                  <RadioGroup value={somentePagos ? 'pagos' : 'todos'} onValueChange={(v) => set({ pagos: v === 'todos' ? '0' : null })} className="gap-2">
                    <div className="flex items-center gap-2">
                      <RadioGroupItem value="pagos" id="sorteio-pagos" />
                      <Label htmlFor="sorteio-pagos" className="font-normal">Somente clientes com pedido pago</Label>
                    </div>
                    <div className="flex items-center gap-2">
                      <RadioGroupItem value="todos" id="sorteio-todos" />
                      <Label htmlFor="sorteio-todos" className="font-normal">Todas as clientes do evento</Label>
                    </div>
                  </RadioGroup>
                </div>

                {/* Opções: tirar já sorteadas e esconder parte do telefone */}
                <div className="space-y-3">
                  <div className="flex items-start gap-2">
                    <Checkbox id="sorteio-excluir" checked={excluirSorteados} onCheckedChange={(v) => set({ excluir: v === true ? '1' : null })} className="mt-0.5" />
                    <Label htmlFor="sorteio-excluir" className="font-normal">Tirar quem já foi sorteada neste evento</Label>
                  </div>
                  <div className="flex items-start gap-2">
                    <Checkbox id="sorteio-mascarar" checked={mascarar} onCheckedChange={(v) => set({ mascarar: v === true ? '1' : null })} className="mt-0.5" />
                    <Label htmlFor="sorteio-mascarar" className="font-normal">
                      Esconder parte do telefone na tela do sorteio (para transmitir na live). No histórico ele aparece completo.
                    </Label>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Cartão Participantes: contador e botão de abrir o sorteio */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg"><Users className="h-5 w-5" />Participantes</CardTitle>
                <CardDescription>{tituloEvento || 'Escolha um evento para ver quem participa.'}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-lg border bg-muted/40 p-6 text-center">
                  {evento && participantesQ.isLoading ? (
                    <Loader2 className="mx-auto h-8 w-8 animate-spin text-muted-foreground" />
                  ) : (
                    <p className="text-5xl font-black tabular-nums" data-testid="contador-participantes">{evento ? total : '—'}</p>
                  )}
                  <p className="mt-1 text-sm text-muted-foreground">{total === 1 ? 'cliente participando' : 'clientes participando'}</p>
                </div>
                {participantesQ.isError && <p className="text-sm text-destructive">Não foi possível contar: {mensagemErro(participantesQ.error)}</p>}
                {evento && participantesQ.isSuccess && total === 0 && (
                  <p className="text-sm text-muted-foreground">Ninguém para sortear com essas opções. Sem participantes, o sorteio não é feito.</p>
                )}
                <Button className="w-full" size="lg" onClick={abrirRoleta} disabled={!evento || total === 0 || sorteando || participantesQ.isFetching}>
                  <Trophy className="mr-2 h-4 w-4" />Abrir sorteio
                </Button>
                <p className="text-xs text-muted-foreground">O sorteio é feito no servidor, com a mesma chance para cada cliente, e fica guardado na aba Sorteados.</p>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ===== Aba Sorteados ===== */}
        <TabsContent value="sorteados" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Histórico de sorteados</CardTitle>
              <CardDescription>Todos os sorteios feitos, com os dados completos.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Filtros do histórico */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
                <div className="space-y-1">
                  <Label htmlFor="f-de">Sorteado de</Label>
                  <Input id="f-de" type="date" value={fDe} onChange={(e) => set({ de: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="f-ate">até</Label>
                  <Input id="f-ate" type="date" value={fAte} onChange={(e) => set({ ate: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="f-evento">Evento</Label>
                  <Select value={fEvento || 'todos'} onValueChange={(v) => set({ fevento: v === 'todos' ? null : v })}>
                    <SelectTrigger id="f-evento"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="todos">Todos</SelectItem>
                      {EVENTOS_CONHECIDOS.map((e) => <SelectItem key={e} value={e}>{nomeEvento(e)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="f-tel">Telefone</Label>
                  <Input id="f-tel" inputMode="numeric" placeholder="Só números" value={fTel} onChange={(e) => set({ tel: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="f-arroba">@</Label>
                  <Input id="f-arroba" placeholder="@usuario" value={fArroba} onChange={(e) => set({ arroba: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="f-pedido">Nº do pedido</Label>
                  <Input id="f-pedido" inputMode="numeric" placeholder="Ex.: 1234" value={fPedido} onChange={(e) => set({ pedido: e.target.value })} />
                </div>
              </div>
              {temFiltro && (
                <Button variant="ghost" size="sm" onClick={() => set({ de: null, ate: null, fevento: null, tel: null, arroba: null, pedido: null })}>
                  <X className="mr-1 h-4 w-4" />Limpar filtros
                </Button>
              )}

              {/* Situação do carregamento do histórico */}
              {sorteadosQ.isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</p>}
              {sorteadosQ.isError && <p className="text-sm text-destructive">Não foi possível carregar o histórico: {mensagemErro(sorteadosQ.error)}</p>}
              {sorteadosQ.isSuccess && sorteadosQ.data.length === 0 && (
                <p className="py-8 text-center text-sm text-muted-foreground">{temFiltro ? 'Nenhum sorteio com esses filtros.' : 'Nenhum sorteio feito ainda.'}</p>
              )}
              {/* Tabela do histórico de sorteados */}
              {sorteadosQ.isSuccess && sorteadosQ.data.length > 0 && (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Sorteado em</TableHead>
                        <TableHead>Evento</TableHead>
                        <TableHead>Pedidos</TableHead>
                        <TableHead>@</TableHead>
                        <TableHead>Telefone</TableHead>
                        <TableHead>Pagamento na hora</TableHead>
                        <TableHead className="text-right">Participantes</TableHead>
                        <TableHead className="text-right">Ações</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {sorteadosQ.data.map((s) => (
                        <TableRow key={s.id}>
                          <TableCell className="whitespace-nowrap">{formatBrasiliaDateTime(s.created_at)}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            {nomeEvento(s.event_type)} · {formatBrasiliaDate(s.event_date)}
                            <span className="block text-xs text-muted-foreground">{s.somente_pagos ? 'Somente pagos' : 'Todas as clientes'}</span>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              {(s.order_ids || []).map((id) => (
                                <Button key={id} variant="link" size="sm" className="h-auto p-0 font-mono" disabled={abrindoPedido === id}
                                  aria-label={`Abrir pedido ${id}`} onClick={() => abrirPedido(Number(id))}>
                                  #{id}
                                </Button>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell>
                            {s.winner_instagram ? `@${s.winner_instagram}` : s.winner_tiktok ? `@${s.winner_tiktok} (TikTok)` : '—'}
                            {s.winner_name && <span className="block text-xs text-muted-foreground">{s.winner_name}</span>}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">{s.winner_phone ? telefoneCompleto(s.winner_phone) : '—'}</TableCell>
                          <TableCell>
                            <Badge variant={s.payment_status === 'pago' ? 'default' : s.payment_status === 'parcial' ? 'secondary' : 'outline'}>
                              {nomeStatusPagamento(s.payment_status)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{s.participants_count}</TableCell>
                          <TableCell className="text-right">
                            <Button variant="ghost" size="icon" className="text-destructive hover:text-destructive" title="Excluir"
                              aria-label={`Excluir sorteio de ${formatBrasiliaDateTime(s.created_at)}`}
                              disabled={excluindo !== null} onClick={() => excluirSorteio(s)}>
                              {excluindo === s.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Janela da roleta do sorteio */}
      <EventRaffleModal
        open={!!modal}
        participantes={modal?.participantes || []}
        ganhador={modal?.ganhador || null}
        sorteioId={modal?.id || null}
        tipo={tipo}
        mascarar={mascarar}
        tituloEvento={tituloEvento}
        sorteando={sorteando}
        onIniciar={sortear}
        onNovoSorteio={novoSorteio}
        onClose={() => setModal(null)}
      />
      {/* Diálogos de confirmação e de visualização do pedido */}
      {confirmDialogElement}
      <ViewOrderDialog open={!!pedidoAberto} onOpenChange={(o) => { if (!o) setPedidoAberto(null); }} order={pedidoAberto} />
    </div>
  );
}
