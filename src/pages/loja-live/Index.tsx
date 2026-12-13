/**
 * Tela "Loja da Live" (menu interno da empresa).
 * - Aba "Link e ajustes": mostra o link público da vitrine da live, liga/desliga a loja,
 *   agenda a desativação automática (horário de Brasília), checklist "Pronta para a live?",
 *   pedido aberto ao adicionar no carrinho e regra de reserva de estoque (pedido x carrinho).
 * - Demais abas só montam os gerenciadores desta pasta (produtos, pré-cadastro, roleta,
 *   preço por quantidade, recursos da vitrine, selos, kits, cupons/brindes/frete do canal "live",
 *   afiliadas, pedidos, mensagens de WhatsApp) e, para o super admin, os links de todas as empresas.
 * Banco: tabela `tenants` (live_shop_enabled, live_shop_close_at, live_reserve_mode,
 *   live_cart_minutes, live_open_order, enable_afiliados) e contagens em `products`, `coupons`,
 *   `gifts`, `custom_shipping_options`. Quem lê essas configurações é a função `live-shop` (vitrine pública).
 */

// ===== Seção: Imports =====
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
import { useAuth } from '@/hooks/useAuth';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/hooks/use-toast';
import { CouponsManager } from '@/components/CouponsManager';
import { GiftsManager } from '@/components/GiftsManager';
import { ShippingOptionsManager } from '@/components/ShippingOptionsManager';
import WhatsAppMessages from './WhatsAppMessages';
import { LiveProductsManager } from './LiveProductsManager';
import { LiveOrdersManager } from './LiveOrdersManager';
import { AffiliatesManager } from './AffiliatesManager';
import { LiveLeadsManager } from './LiveLeadsManager';
import { RouletteManager } from './RouletteManager';
import { QtyPricingManager } from './QtyPricingManager';
import { VitrineFeaturesManager } from './VitrineFeaturesManager';
import { BadgesManager } from './BadgesManager';
import { KitsManager } from './KitsManager';
import { AlertTriangle, CalendarClock, CheckCircle2, Copy, ExternalLink, Store } from 'lucide-react';
import { liveShopUrl } from '@/lib/live-shop';


// ===== Seção: Ajudantes de data/hora (fuso de Brasília) =====
// Agendamento em horário de Brasília (UTC-3, sem horário de verão)
const BR_TZ = 'America/Sao_Paulo';
/** Converte data ISO (UTC) para o formato do campo datetime-local ("AAAA-MM-DDTHH:MM") no horário de Brasília. */
function isoToInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = new Intl.DateTimeFormat('sv-SE', { timeZone: BR_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return p.replace(' ', 'T');
}
/** Faz o caminho inverso: valor do campo datetime-local (Brasília, -03:00) para ISO em UTC; devolve null se vazio/inválido. */
function inputToIso(v: string): string | null {
  if (!v) return null;
  const d = new Date(`${v}:00-03:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
/** Texto amigável da data em português (ex.: "sexta-feira, 12 de dezembro de 2026 às 23:59"). */
function brLabel(iso: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('pt-BR', { timeZone: BR_TZ, dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso));
}

// ===== Seção: Tipos =====
/** Configurações da Loja da Live salvas na tabela `tenants`. */
type Settings = {
  live_shop_enabled: boolean;
  live_shop_close_at: string | null;
  live_reserve_mode: 'order' | 'cart';
  live_cart_minutes: number;
  live_open_order: boolean;
};

/** Contagens usadas no checklist "Pronta para a live?". */
type Readiness = { products: number; coupons: number; gifts: number; shipping: number };

/** Copia um texto para a área de transferência e avisa com toast (se falhar, mostra o texto para copiar à mão). */
async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast({ title: `${label} copiado`, description: text });
  } catch {
    toast({ title: 'Copie manualmente', description: text });
  }
}

// ===== Seção: Componente principal =====
/** Tela da Loja da Live. `settings` = o que está salvo no banco; `draft` = o que a pessoa está editando (só grava ao clicar em Salvar). */
export default function LojaDaLive() {
  const { tenant } = useTenant();
  // Afiliadas: função liberada por empresa (tenants.enable_afiliados)
  const [afiliadosEnabled, setAfiliadosEnabled] = useState(false);
  useEffect(() => {
    if (!tenant?.id) return;
    supabase.from('tenants').select('enable_afiliados' as any).eq('id', tenant.id).maybeSingle().then(({ data }) => setAfiliadosEnabled((data as any)?.enable_afiliados === true));
  }, [tenant?.id]);
  const { profile } = useAuth();
  // A visão "todas as empresas" é só do super admin e some quando ele está visualizando uma empresa específica.
  const previewingTenant = (() => { try { return !!localStorage.getItem('previewTenantId'); } catch { return false; } })();
  const isSuperAdmin = profile?.role === 'super_admin' && !previewingTenant;

  // Estado: configuração salva x rascunho em edição, checklist e diálogos de confirmação
  const [settings, setSettings] = useState<Settings>({ live_shop_enabled: true, live_shop_close_at: null, live_reserve_mode: 'order', live_cart_minutes: 15, live_open_order: false });
  const [draft, setDraft] = useState<Settings>({ live_shop_enabled: true, live_shop_close_at: null, live_reserve_mode: 'order', live_cart_minutes: 15, live_open_order: false });
  const [ready, setReady] = useState<Readiness | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);       // confirmar desativação agora
  const [confirmSchedule, setConfirmSchedule] = useState(false); // confirmar o agendamento ao salvar
  const [allTenants, setAllTenants] = useState<Array<{ id: string; name: string; slug: string; live_shop_enabled: boolean }>>([]);

  const slug = tenant?.slug || '';
  const link = slug ? liveShopUrl(slug) : '';

  // ===== Seção: Carregar dados =====
  /** Busca a configuração da loja e as contagens do checklist (produtos LIVE/AMBOS com estoque, cupons, brindes e fretes do canal live). */
  const load = useCallback(async () => {
    if (!tenant?.id) return;
    const [t, prods, coupons, gifts, ship] = await Promise.all([
      supabase.from('tenants').select('live_shop_enabled, live_shop_close_at, live_reserve_mode, live_cart_minutes, live_open_order').eq('id', tenant.id).maybeSingle(),
      supabase.from('products').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant.id).eq('is_active', true).in('sale_type', ['LIVE', 'AMBOS']).gt('stock', 0),
      supabase.from('coupons').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant.id).eq('channel', 'live').eq('is_active', true),
      supabase.from('gifts').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant.id).eq('channel', 'live').eq('is_active', true),
      supabase.from('custom_shipping_options').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant.id).eq('channel', 'live').eq('is_active', true),
    ]);
    // Preenche a configuração salva e o rascunho com os mesmos valores (com padrões seguros)
    const d: any = t.data;
    if (d) {
      setSettings({
        live_shop_enabled: d.live_shop_enabled !== false,
        live_shop_close_at: d.live_shop_close_at || null,
        live_reserve_mode: d.live_reserve_mode === 'cart' ? 'cart' : 'order',
        live_cart_minutes: Math.max(1, Number(d.live_cart_minutes) || 15),
        live_open_order: d.live_open_order === true,
      });
      setDraft({
        live_shop_enabled: d.live_shop_enabled !== false,
        live_shop_close_at: d.live_shop_close_at || null,
        live_reserve_mode: d.live_reserve_mode === 'cart' ? 'cart' : 'order',
        live_cart_minutes: Math.max(1, Number(d.live_cart_minutes) || 15),
        live_open_order: d.live_open_order === true,
      });
    }
    setReady({ products: prods.count || 0, coupons: coupons.count || 0, gifts: gifts.count || 0, shipping: ship.count || 0 });

    // Super admin: lista todas as empresas ativas com slug para a aba "Links de todas as empresas"
    if (isSuperAdmin) {
      const { data: all } = await supabase.from('tenants').select('id, name, slug, live_shop_enabled').eq('is_active', true).order('name');
      setAllTenants(((all as any[]) || []).filter((x) => x.slug));
    }
  }, [tenant?.id, isSuperAdmin]);

  useEffect(() => { load(); }, [load]);

  // Há alterações não salvas quando o rascunho difere do que está no banco
  const dirty = JSON.stringify(settings) !== JSON.stringify(draft);

  // ===== Seção: Salvar / desativar =====
  // Clique em "Salvar": se há agendamento novo, pede confirmação antes
  function requestSave() {
    if (draft.live_shop_close_at && draft.live_shop_close_at !== settings.live_shop_close_at) {
      if (new Date(draft.live_shop_close_at).getTime() <= Date.now()) {
        toast({ title: 'Data de desativação já passou', description: 'Escolha um dia e horário no futuro, ou limpe o agendamento.', variant: 'destructive' });
        return;
      }
      setConfirmSchedule(true);
      return;
    }
    save();
  }

  // Desativar agora (depois da confirmação): vale na hora, sem precisar clicar em Salvar
  async function deactivateNow() {
    if (!tenant?.id) return;
    setSaving(true);
    const { error } = await supabase.from('tenants').update({ live_shop_enabled: false, live_shop_close_at: null } as any).eq('id', tenant.id);
    setSaving(false);
    setConfirmOff(false);
    if (error) {
      toast({ title: 'Erro ao desativar', description: error.message, variant: 'destructive' });
      return;
    }
    setSettings((s) => ({ ...s, live_shop_enabled: false, live_shop_close_at: null }));
    setDraft((d) => ({ ...d, live_shop_enabled: false, live_shop_close_at: null }));
    toast({ title: 'Loja da Live desativada', description: 'O link já mostra "indisponível" para os clientes.' });
  }

  /** Grava o rascunho em `tenants`. Tempo de carrinho limitado entre 1 e 240 min; se a loja estiver desligada, o agendamento é apagado. */
  async function save() {
    if (!tenant?.id) return;
    setSaving(true);
    const minutes = Math.max(1, Math.min(240, Math.round(Number(draft.live_cart_minutes) || 15)));
    const next = { ...draft, live_cart_minutes: minutes };
    const { error } = await supabase
      .from('tenants')
      .update({ live_shop_enabled: next.live_shop_enabled, live_shop_close_at: next.live_shop_enabled ? next.live_shop_close_at : null, live_reserve_mode: next.live_reserve_mode, live_cart_minutes: next.live_cart_minutes, live_open_order: next.live_open_order } as any)
      .eq('id', tenant.id);
    setSaving(false);
    if (error) {
      toast({ title: 'Erro ao salvar', description: error.message, variant: 'destructive' });
      return;
    }
    const saved = { ...next, live_shop_close_at: next.live_shop_enabled ? next.live_shop_close_at : null };
    setSettings(saved);
    setDraft(saved);
    toast({ title: 'Configuração salva', description: saved.live_shop_close_at ? `A página será desativada em ${brLabel(saved.live_shop_close_at)}.` : undefined });
  }

  /** (Super admin) Liga/desliga a Loja da Live de qualquer empresa direto na lista; se for a empresa atual, atualiza a tela também. */
  async function toggleTenant(id: string, enabled: boolean) {
    const { error } = await supabase.from('tenants').update({ live_shop_enabled: enabled } as any).eq('id', id);
    if (error) {
      toast({ title: 'Erro ao salvar', description: error.message, variant: 'destructive' });
      return;
    }
    setAllTenants((prev) => prev.map((t) => (t.id === id ? { ...t, live_shop_enabled: enabled } : t)));
    if (id === tenant?.id) {
      setSettings((s) => ({ ...s, live_shop_enabled: enabled }));
      setDraft((d) => ({ ...d, live_shop_enabled: enabled }));
    }
  }

  // ===== Seção: Tela =====
  /** Desenha uma linha do checklist: ícone verde (ok) ou alerta amarelo com dica e link "abrir". */
  const check = (ok: boolean, text: string, hint?: string, to?: string) => (
    <div className="flex items-start gap-2 text-sm">
      {ok ? <CheckCircle2 className="h-4 w-4 mt-0.5 text-emerald-600 shrink-0" /> : <AlertTriangle className="h-4 w-4 mt-0.5 text-amber-600 shrink-0" />}
      <div>
        <span>{text}</span>
        {!ok && hint && (
          <span className="block text-xs text-muted-foreground">
            {hint}{to ? <> · <Link className="underline" to={to}>abrir</Link></> : null}
          </span>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-6 p-4 md:p-6 max-w-5xl">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-primary/10 p-2"><Store className="h-6 w-6 text-primary" /></div>
        <div>
          <h1 className="text-2xl font-semibold">Loja da Live</h1>
          <p className="text-sm text-muted-foreground">Página de compra para o link da live do Instagram: vitrine, carrinho, cupom, brinde, frete e pagamento.</p>
        </div>
      </div>

      {/* Abas da Loja da Live (Afiliadas só aparece se a empresa tiver a função; "todas as empresas" só para super admin) */}
      <Tabs defaultValue="link">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="link">Link e ajustes</TabsTrigger>
          <TabsTrigger value="products">Produtos</TabsTrigger>
          <TabsTrigger value="leads">Pré-cadastro</TabsTrigger>
          <TabsTrigger value="roulette">Roleta</TabsTrigger>
          <TabsTrigger value="qty">Preço por quantidade</TabsTrigger>
          <TabsTrigger value="vitrine">Recursos da vitrine</TabsTrigger>
          <TabsTrigger value="badges">Selos</TabsTrigger>
          <TabsTrigger value="kits">Kits</TabsTrigger>
          <TabsTrigger value="coupons">Cupons</TabsTrigger>
          <TabsTrigger value="gifts">Brindes</TabsTrigger>
          <TabsTrigger value="shipping">Frete</TabsTrigger>
          {afiliadosEnabled && <TabsTrigger value="affiliates">Afiliadas</TabsTrigger>}
          <TabsTrigger value="orders">Pedidos</TabsTrigger>
          <TabsTrigger value="whatsapp">WhatsApp</TabsTrigger>
          {isSuperAdmin && <TabsTrigger value="tenants">Links de todas as empresas</TabsTrigger>}
        </TabsList>

        {/* Aba "Link e ajustes" */}
        {/* Card: link da loja + interruptor ativar/desativar */}
        <TabsContent value="link" className="space-y-4 mt-4">
          <Card className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h3 className="font-semibold">Link da sua loja</h3>
                <p className="text-xs text-muted-foreground">Cole no link da live do Instagram. É o mesmo link para todos os clientes: cada um se identifica pelo celular.</p>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="live-enabled" className="text-sm">{draft.live_shop_enabled ? 'Ativada' : 'Desativada'}</Label>
                <Switch id="live-enabled" checked={draft.live_shop_enabled} disabled={saving} onCheckedChange={(v) => { if (v) setDraft((d) => ({ ...d, live_shop_enabled: true })); else setConfirmOff(true); }} />
              </div>
            </div>
            {link ? (
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded bg-muted px-2 py-1 text-sm break-all">{link}</code>
                <Button size="sm" variant="outline" onClick={() => copy(link, 'Link')}><Copy className="h-4 w-4 mr-1" />Copiar</Button>
                <Button size="sm" variant="outline" asChild>
                  <a href={link} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4 mr-1" />Abrir</a>
                </Button>
              </div>
            ) : (
              <p className="text-sm text-destructive">Esta empresa ainda não tem um endereço (slug) definido.</p>
            )}
            {!draft.live_shop_enabled && <Badge variant="secondary">O link mostra "indisponível" enquanto estiver desativada</Badge>}
          </Card>

          {/* Card: desativação automática agendada */}
          <Card className="p-4 space-y-3">
            <div className="flex items-start gap-2">
              <CalendarClock className="h-5 w-5 mt-0.5 text-primary shrink-0" />
              <div>
                <h3 className="font-semibold">Desativar automaticamente</h3>
                <p className="text-xs text-muted-foreground">
                  Escolha o dia e a hora em que a página sai do ar sozinha (horário de Brasília). Por exemplo, deixe aberta até a meia-noite do dia da live: depois disso o link mostra "indisponível" e o cliente não consegue mais fechar pedido.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="close-at" className="text-xs">Desativar em</Label>
                <Input id="close-at" type="datetime-local" className="w-56" disabled={saving || !draft.live_shop_enabled}
                  value={isoToInput(draft.live_shop_close_at)}
                  onChange={(e) => setDraft((d) => ({ ...d, live_shop_close_at: inputToIso(e.target.value) }))} />
              </div>
              <Button type="button" size="sm" variant="outline" disabled={saving || !draft.live_shop_enabled}
                onClick={() => {
                  // meia-noite que vira o dia de hoje (00:00 de amanhã, Brasília)
                  const now = new Date();
                  const ymd = new Intl.DateTimeFormat('sv-SE', { timeZone: BR_TZ }).format(new Date(now.getTime() + 24 * 3600 * 1000));
                  setDraft((d) => ({ ...d, live_shop_close_at: inputToIso(`${ymd}T00:00`) }));
                }}>
                Hoje à meia-noite
              </Button>
              {draft.live_shop_close_at && (
                <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => setDraft((d) => ({ ...d, live_shop_close_at: null }))}>
                  Limpar agendamento
                </Button>
              )}
            </div>
            {!draft.live_shop_enabled && <p className="text-xs text-muted-foreground">A página está desativada. Ative-a para poder agendar o horário de desativação.</p>}
            {draft.live_shop_enabled && draft.live_shop_close_at && (
              <p className="text-xs text-amber-700">
                {draft.live_shop_close_at === settings.live_shop_close_at
                  ? <>Agendado: a página será desativada em <b>{brLabel(draft.live_shop_close_at)}</b>.</>
                  : <>Novo horário (ainda não salvo): <b>{brLabel(draft.live_shop_close_at)}</b>. Clique em "Salvar alterações" para confirmar.</>}
              </p>
            )}
          </Card>

          {/* Card: checklist "Pronta para a live?" */}
          <Card className="p-4 space-y-2">
            <h3 className="font-semibold">Pronta para a live?</h3>
            {ready ? (
              <div className="space-y-2">
                {check(ready.products > 0, `${ready.products} peça(s) de venda LIVE ou AMBOS com estoque`, 'Cadastre ou marque produtos como LIVE/AMBOS e com estoque', '/produtos')}
                {check(ready.shipping > 0, `${ready.shipping} opção(ões) de frete cadastrada(s)`, 'Sem frete cadastrado o cliente só vê as transportadoras integradas', '/integracoes')}
                {check(ready.coupons > 0, `${ready.coupons} cupom(ns) ativo(s)`, 'Opcional: cupons aparecem na vitrine')}
                {check(ready.gifts > 0, `${ready.gifts} brinde(s) ativo(s)`, 'Opcional: brindes aparecem na vitrine')}
              </div>
            ) : <p className="text-sm text-muted-foreground">Verificando…</p>}
          </Card>

          {/* Card: criar pedido já ao adicionar no carrinho (live_open_order) */}
          <Card className="p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold">Criar o pedido assim que a cliente adicionar no carrinho</h3>
                <p className="text-xs text-muted-foreground">
                  Funciona como o grupo de WhatsApp: ao adicionar o primeiro produto, o pedido já nasce como <b>pendente de pagamento</b> (evento Instagram Live). Produto retirado do carrinho sai do pedido, e o estoque segue a regra normal (a peça é reservada ao entrar no pedido e volta ao sair ou ao cancelar). Se a cliente pagar, o fluxo de pagamento é o de sempre. Se não pagar, o pedido fica em aberto para você cobrar por mensagem, até o prazo de cancelamento automático da Fila de Espera. A cliente informa o celular antes do primeiro item.
                </p>
              </div>
              <Switch id="live-open-order" checked={draft.live_open_order} disabled={saving}
                onCheckedChange={(v) => setDraft((d) => ({ ...d, live_open_order: v }))} aria-label="Criar o pedido ao adicionar no carrinho" />
            </div>
            {draft.live_open_order && <p className="text-xs text-amber-700">Com isso ligado, a opção "Quando reservar a peça" abaixo deixa de valer: a peça fica reservada pelo próprio pedido aberto.</p>}
          </Card>

          {/* Card: quando reservar a peça no estoque (pedido x carrinho) */}
          <Card className="p-4 space-y-3">
            <div>
              <h3 className="font-semibold">Quando reservar a peça no estoque</h3>
              <p className="text-xs text-muted-foreground">Define se o carrinho segura a peça ou só o pedido feito.</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" role="radio" aria-checked={draft.live_reserve_mode === 'order'} disabled={saving}
                onClick={() => setDraft((d) => ({ ...d, live_reserve_mode: 'order' }))}
                className={`rounded-lg border p-3 text-left text-sm ${draft.live_reserve_mode === 'order' ? 'border-primary bg-primary/5' : ''}`}>
                <b>Só ao fazer o pedido</b>
                <span className="block text-xs text-muted-foreground">Carrinho abandonado não trava peça. Recomendado.</span>
              </button>
              <button type="button" role="radio" aria-checked={draft.live_reserve_mode === 'cart'} disabled={saving}
                onClick={() => setDraft((d) => ({ ...d, live_reserve_mode: 'cart' }))}
                className={`rounded-lg border p-3 text-left text-sm ${draft.live_reserve_mode === 'cart' ? 'border-primary bg-primary/5' : ''}`}>
                <b>Ao adicionar no carrinho</b>
                <span className="block text-xs text-muted-foreground">Reserva na hora e devolve ao estoque se o cliente sumir.</span>
              </button>
            </div>
            {draft.live_reserve_mode === 'cart' && (
              <div className="space-y-1">
                <Label htmlFor="cart-min" className="text-xs">Tempo do carrinho (minutos)</Label>
                <Input id="cart-min" type="number" min={1} max={240} className="w-32" value={draft.live_cart_minutes} onChange={(e) => setDraft((d) => ({ ...d, live_cart_minutes: Number(e.target.value) }))} />
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              O prazo para o cliente pagar o pedido (e a peça voltar ao estoque) fica em <Link className="underline" to="/fila-espera">Fila de Espera</Link>, com um campo próprio para pedidos de live.
            </p>
          </Card>

          {/* Barra fixa no rodapé com Descartar / Salvar alterações */}
          <div className="sticky bottom-0 -mx-1 flex items-center justify-end gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur">
            {dirty && <span className="text-xs text-amber-700 mr-auto">Alterações não salvas</span>}
            <Button variant="outline" disabled={!dirty || saving} onClick={() => setDraft(settings)}>Descartar</Button>
            <Button disabled={!dirty || saving} onClick={requestSave}>{saving ? 'Salvando…' : 'Salvar alterações'}</Button>
          </div>
        </TabsContent>

        {/* Demais abas: cada uma monta seu gerenciador */}
        <TabsContent value="products" className="mt-4">
          <LiveProductsManager onChanged={load} />
        </TabsContent>

        <TabsContent value="leads" className="mt-4"><LiveLeadsManager /></TabsContent>
        <TabsContent value="roulette" className="mt-4"><RouletteManager /></TabsContent>
        <TabsContent value="qty" className="mt-4"><QtyPricingManager /></TabsContent>
        <TabsContent value="vitrine" className="mt-4"><VitrineFeaturesManager /></TabsContent>
        <TabsContent value="badges" className="mt-4"><BadgesManager /></TabsContent>
        <TabsContent value="kits" className="mt-4"><KitsManager /></TabsContent>

        {/* Cupons, brindes e fretes exclusivos do canal "live" */}
        <TabsContent value="coupons" className="mt-4">
          <p className="text-xs text-muted-foreground mb-3">Cupons criados aqui valem <b>somente na Loja da Live</b>. Eles não aparecem nem funcionam nas compras do bazar.</p>
          <CouponsManager channel="live" />
        </TabsContent>
        <TabsContent value="gifts" className="mt-4">
          <p className="text-xs text-muted-foreground mb-3">Brindes criados aqui valem <b>somente na Loja da Live</b>. Eles não são oferecidos nas compras do bazar.</p>
          <GiftsManager channel="live" />
        </TabsContent>
        <TabsContent value="shipping" className="mt-4">
          <p className="text-xs text-muted-foreground mb-3">
            Fretes criados aqui valem <b>somente na Loja da Live</b> (não aparecem no bazar). Cada opção tem o seu "frete grátis acima de"; a vitrine mostra "Frete grátis" quando alguma tiver esse valor mínimo.
          </p>
          <ShippingOptionsManager channel="live" />
        </TabsContent>

        {afiliadosEnabled && <TabsContent value="affiliates" className="mt-4"><AffiliatesManager /></TabsContent>}

        <TabsContent value="orders" className="mt-4"><LiveOrdersManager /></TabsContent>

        <TabsContent value="whatsapp" className="mt-4"><WhatsAppMessages /></TabsContent>


        {/* Aba só do super admin: link e interruptor de cada empresa */}
        {isSuperAdmin && (
          <TabsContent value="tenants" className="mt-4">
            <Card className="p-4">
              <p className="text-xs text-muted-foreground mb-3">Cada empresa tem o seu link. Use o interruptor para liberar ou bloquear a Loja da Live de uma empresa.</p>
              <div className="divide-y">
                {allTenants.map((t) => (
                  <div key={t.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="font-medium text-sm w-48 truncate">{t.name}</span>
                    <code className="text-xs text-muted-foreground flex-1 break-all">{liveShopUrl(t.slug)}</code>
                    <Button size="sm" variant="ghost" onClick={() => copy(liveShopUrl(t.slug), 'Link')}><Copy className="h-4 w-4" /></Button>
                    <Button size="sm" variant="ghost" asChild><a href={liveShopUrl(t.slug)} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /></a></Button>
                    <Switch checked={t.live_shop_enabled !== false} onCheckedChange={(v) => toggleTenant(t.id, v)} aria-label={`Loja da Live de ${t.name}`} />
                  </div>
                ))}
                {allTenants.length === 0 && <p className="text-sm text-muted-foreground py-2">Nenhuma empresa encontrada.</p>}
              </div>
            </Card>
          </TabsContent>
        )}
      </Tabs>

      {/* Diálogo: confirmar desativação imediata */}
      <AlertDialog open={confirmOff} onOpenChange={setConfirmOff}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desativar a Loja da Live agora?</AlertDialogTitle>
            <AlertDialogDescription>
              O link passa a mostrar "indisponível" na hora e os clientes não conseguem mais fechar pedidos. Pedidos já feitos continuam valendo. Qualquer agendamento de desativação será apagado.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Manter ativada</AlertDialogCancel>
            <AlertDialogAction onClick={deactivateNow} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Sim, desativar agora</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmSchedule} onOpenChange={setConfirmSchedule}>
        {/* Diálogo: confirmar desativação programada antes de salvar */}
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar a desativação programada?</AlertDialogTitle>
            <AlertDialogDescription>
              A página ficará aberta até <b>{brLabel(draft.live_shop_close_at)}</b> (horário de Brasília). Nesse momento ela sai do ar sozinha e os clientes deixam de conseguir fechar pedidos.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmSchedule(false); save(); }}>Confirmar e salvar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
