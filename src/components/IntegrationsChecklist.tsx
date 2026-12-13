/**
 * IntegrationsChecklist — cartão "Checklist de Integrações" (só leitura) da empresa atual.
 * Mostra se cada integração está ligada: Instagram Live, Bling ERP, WhatsApp, Pagamento e Melhor Envio.
 * Tabelas lidas (uma consulta cada, via React Query): integration_whatsapp, integration_mp, integration_pagarme,
 * integration_infinitepay, shipping_integrations (provider melhor_envio), integration_bling, integration_instagram.
 */
import { useTenantContext } from '@/contexts/TenantContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CheckCircle2, XCircle, Loader2, MessageSquare, CreditCard, Truck, Building2, Wallet, Instagram, Sparkles } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/** Uma linha do checklist: nome, ícone, ligado/desligado, detalhe e (no pagamento) qual gateway. */
interface IntegrationStatus {
  name: string;
  icon: React.ReactNode;
  isActive: boolean;
  details?: string;
  provider?: string;
}

/** Componente do cartão. Não recebe props; não aparece se não houver empresa. */
export default function IntegrationsChecklist() {
  const { tenant } = useTenantContext();
  const tenantId = tenant?.id || '';

  // ===== Seção: Consultas de status de cada integração =====
  // WhatsApp (qualquer provedor): só conta como conectado quando existe número conectado
  const { data: zapiIntegration, isLoading: zapiLoading } = useQuery({
    queryKey: ['whatsapp-status', tenantId],
    queryFn: async () => {
      const { data } = await supabase
        .from('integration_whatsapp')
        .select('is_active, connected_phone, provider')
        .eq('tenant_id', tenantId)
        .maybeSingle();
      return data;
    },
    enabled: !!tenantId,
  });

  // Mercado Pago Status
  const { data: mpIntegration, isLoading: mpLoading } = useQuery({
    queryKey: ['mp-checklist-status', tenantId],
    queryFn: async () => {
      const { data } = await supabase
        .from('integration_mp')
        .select('is_active, environment')
        .eq('tenant_id', tenantId)
        .maybeSingle();
      return data;
    },
    enabled: !!tenantId,
  });

  // Pagar.me Status
  const { data: pagarmeIntegration, isLoading: pagarmeLoading } = useQuery({
    queryKey: ['pagarme-checklist-status', tenantId],
    queryFn: async () => {
      const { data } = await supabase
        .from('integration_pagarme')
        .select('is_active, environment')
        .eq('tenant_id', tenantId)
        .maybeSingle();
      return data;
    },
    enabled: !!tenantId,
  });

  // InfinitePay Status
  const { data: infinitepayIntegration, isLoading: infinitepayLoading } = useQuery({
    queryKey: ['infinitepay-checklist-status', tenantId],
    queryFn: async () => {
      const { data } = await supabase
        .from('integration_infinitepay' as any)
        .select('is_active, handle')
        .eq('tenant_id', tenantId)
        .maybeSingle();
      return data as unknown as { is_active: boolean; handle: string | null } | null;
    },
    enabled: !!tenantId,
  });

  // Melhor Envio Status
  const { data: shippingIntegration, isLoading: shippingLoading } = useQuery({
    queryKey: ['shipping-checklist-status', tenantId],
    queryFn: async () => {
      const { data } = await supabase
        .from('shipping_integrations')
        .select('is_active, sandbox, from_cep')
        .eq('tenant_id', tenantId)
        .eq('provider', 'melhor_envio')
        .maybeSingle();
      return data;
    },
    enabled: !!tenantId,
  });

  // Bling ERP Status
  const { data: blingIntegration, isLoading: blingLoading } = useQuery({
    queryKey: ['bling-checklist-status', tenantId],
    queryFn: async () => {
      const { data } = await supabase
        .from('integration_bling')
        .select('is_active, sync_orders, sync_products, sync_stock, sync_invoices, sync_marketplaces, sync_ecommerce, sync_logistics')
        .eq('tenant_id', tenantId)
        .maybeSingle();
      return data;
    },
    enabled: !!tenantId,
  });

  // Instagram Live Status
  const { data: instagramIntegration, isLoading: instagramLoading } = useQuery({
    queryKey: ['instagram-checklist-status', tenantId],
    queryFn: async () => {
      const { data } = await supabase
        .from('integration_instagram')
        .select('is_active')
        .eq('tenant_id', tenantId)
        .maybeSingle();
      return data;
    },
    enabled: !!tenantId,
  });

  // ===== Seção: Montagem do checklist =====
  const isLoading = zapiLoading || mpLoading || pagarmeLoading || infinitepayLoading || shippingLoading || blingLoading || instagramLoading;

  // Contagem de módulos ativos do Bling
  const blingActiveModules = blingIntegration ? [
    blingIntegration.sync_orders,
    blingIntegration.sync_products,
    blingIntegration.sync_stock,
    blingIntegration.sync_invoices,
    blingIntegration.sync_marketplaces,
    blingIntegration.sync_ecommerce,
    blingIntegration.sync_logistics,
  ].filter(Boolean).length : 0;

  // ATENÇÃO: aqui a prioridade é InfinitePay > Mercado Pago > Pagar.me, mas quem cobra de verdade (_shared/payment-provider.ts) usa InfinitePay > Pagar.me > Mercado Pago; com Pagar.me e MP ativos o cartão mostra o gateway errado.
  // Determinar qual integração de pagamento está ativa
  const activePaymentProvider = infinitepayIntegration?.is_active
    ? 'infinitepay'
    : mpIntegration?.is_active 
      ? 'mercado_pago' 
      : pagarmeIntegration?.is_active 
        ? 'pagarme' 
        : null;

  /** Ícone do gateway de pagamento ativo. */
  const getPaymentIcon = () => {
    if (activePaymentProvider === 'infinitepay') return <Sparkles className="h-5 w-5" />;
    if (activePaymentProvider === 'pagarme') return <Wallet className="h-5 w-5" />;
    return <CreditCard className="h-5 w-5" />;
  };

  /** Texto do gateway ativo (InfinitePay com o @handle; MP/Pagar.me com Produção ou Sandbox). */
  const getPaymentDetails = () => {
    if (activePaymentProvider === 'infinitepay') {
      return `InfinitePay (@${infinitepayIntegration?.handle || 'sem handle'})`;
    }
    if (activePaymentProvider === 'mercado_pago') {
      return `Mercado Pago (${mpIntegration?.environment === 'production' ? 'Produção' : 'Sandbox'})`;
    }
    if (activePaymentProvider === 'pagarme') {
      return `Pagar.me (${pagarmeIntegration?.environment === 'production' ? 'Produção' : 'Sandbox'})`;
    }
    return 'Nenhum configurado';
  };

  // Lista final exibida, na ordem do cartão.
  const integrations: IntegrationStatus[] = [
    {
      name: 'Instagram Live',
      icon: <Instagram className="h-5 w-5" />,
      isActive: instagramIntegration?.is_active || false,
      details: instagramIntegration?.is_active 
        ? 'Captura de pedidos ativa' 
        : 'Não configurado',
    },
    {
      name: 'Bling ERP',
      icon: <Building2 className="h-5 w-5" />,
      isActive: blingIntegration?.is_active || false,
      details: blingIntegration?.is_active
        ? `${blingActiveModules} módulo(s) ativo(s)`
        : 'Não configurado',
    },
    {
      name: 'WhatsApp',
      icon: <MessageSquare className="h-5 w-5" />,
      isActive: !!(zapiIntegration?.is_active && zapiIntegration?.connected_phone),
      details: zapiIntegration?.connected_phone 
        ? `Conectado: ${zapiIntegration.connected_phone}` 
        : 'Não conectado',
    },
    {
      name: 'Pagamento',
      icon: getPaymentIcon(),
      isActive: !!activePaymentProvider,
      details: getPaymentDetails(),
      provider: activePaymentProvider || undefined,
    },
    {
      name: 'Melhor Envio',
      icon: <Truck className="h-5 w-5" />,
      isActive: shippingIntegration?.is_active || false,
      details: shippingIntegration?.is_active 
        ? `CEP: ${shippingIntegration.from_cep || 'N/A'} ${shippingIntegration.sandbox ? '(Sandbox)' : '(Produção)'}` 
        : 'Não configurado',
    },
  ];

  if (!tenantId) {
    return null;
  }

  return (
    <Card className="glass-card">
      <CardHeader className="pb-3">
        <CardTitle className="text-lg flex items-center gap-2">
          Checklist de Integrações
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <div className="flex items-center justify-center py-4">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          // Uma linha por integração: ícone, nome, detalhe e check verde ou X vermelho.
          integrations.map((integration) => (
            <div
              key={integration.name}
              className="flex items-center justify-between p-3 rounded-lg bg-background/50 border border-border/50"
            >
              <div className="flex items-center gap-3">
                <div className={integration.isActive ? 'text-green-500' : 'text-muted-foreground'}>
                  {integration.icon}
                </div>
                <div>
                  <p className="font-medium text-sm">{integration.name}</p>
                  <p className="text-xs text-muted-foreground">{integration.details}</p>
                </div>
              </div>
              {integration.isActive ? (
                <CheckCircle2 className="h-5 w-5 text-green-500" />
              ) : (
                <XCircle className="h-5 w-5 text-destructive" />
              )}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
