/**
 * InfinitePayIntegration — cartão "Integração de Pagamento - InfinitePay" (Integrações > InfinitePay).
 * Usado por: TenantIntegrationsPage.tsx.
 * O que faz: guarda na tabela `integration_infinitepay` o handle (InfiniteTag) da loja, o desconto PIX (%) e quais
 * métodos aceitar (PIX / cartão); liga/desliga a integração. O link de pagamento é gerado depois pela Edge Function
 * `create-infinitepay-payment` (o desconto PIX é aplicado antes de gerar o link) e a confirmação chega por `infinitepay-webhook`.
 * Regra: só um gateway de pagamento fica ativo por loja — ao ativar este, um gatilho do banco
 * (deactivate_other_payment_integrations) desliga Mercado Pago e Pagar.me. Aqui a tela só avisa.
 * ATENÇÃO: os textos da tela ainda citam "App Max", que já foi removido do sistema (migração remove_appmax).
 */
import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useToast } from '@/hooks/use-toast';
import { Loader2, AlertCircle, Zap, DollarSign, Info } from 'lucide-react';

/** Propriedades: id da loja (tenant). */
interface InfinitePayIntegrationProps {
  tenantId: string;
}

/** Linha da tabela `integration_infinitepay`. */
interface IntegrationData {
  id: string;
  tenant_id: string;
  handle: string | null;
  environment: string;
  pix_discount_percent: number | null;
  enable_pix: boolean | null;
  enable_credit_card: boolean | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

// ===== Seção: Componente, estado e carregamento =====
/** Cartão do InfinitePay: modo "ver" (já configurado) ou formulário de edição. */
export default function InfinitePayIntegration({ tenantId }: InfinitePayIntegrationProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState({
    handle: '',
    environment: 'production' as 'sandbox' | 'production',
    pix_discount_percent: 0,
    enable_pix: true,
    enable_credit_card: true,
  });
  const [isEditing, setIsEditing] = useState(false);

  // Lê a integração InfinitePay da loja.
  const { data: integration, isLoading } = useQuery({
    queryKey: ['infinitepay-integration', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('integration_infinitepay' as any)
        .select('*')
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (error) throw error;
      return data as unknown as IntegrationData | null;
    },
    enabled: !!tenantId,
  });

  // Usado só para mostrar o aviso de que as outras serão desligadas.
  // Verificar se há outra integração de pagamento ativa (alerta de exclusividade)
  const { data: otherActive } = useQuery({
    queryKey: ['infinitepay-other-active', tenantId],
    queryFn: async () => {
      const [mp, pg] = await Promise.all([
        supabase.from('integration_mp').select('is_active').eq('tenant_id', tenantId).eq('is_active', true).maybeSingle(),
        supabase.from('integration_pagarme').select('is_active').eq('tenant_id', tenantId).eq('is_active', true).maybeSingle(),
      ]);
      return !!(mp.data?.is_active || pg.data?.is_active);
    },
    enabled: !!tenantId,
  });

  // Quando a integração chega, preenche o formulário (PIX e cartão ficam ligados se não estiverem explicitamente false).
  useEffect(() => {
    if (integration) {
      setFormData({
        handle: integration.handle || '',
        environment: (integration.environment as 'sandbox' | 'production') || 'production',
        pix_discount_percent: integration.pix_discount_percent || 0,
        enable_pix: integration.enable_pix !== false,
        enable_credit_card: integration.enable_credit_card !== false,
      });
    }
  }, [integration]);

  /** Recarrega esta tela e os selos/checklists de status de pagamento usados em outras telas. */
  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['infinitepay-integration', tenantId] });
    queryClient.invalidateQueries({ queryKey: ['infinitepay-status', tenantId] });
    queryClient.invalidateQueries({ queryKey: ['infinitepay-checklist-status', tenantId] });
    queryClient.invalidateQueries({ queryKey: ['mp-status', tenantId] });
    queryClient.invalidateQueries({ queryKey: ['pagarme-status', tenantId] });
    queryClient.invalidateQueries({ queryKey: ['infinitepay-other-active', tenantId] });
  };

  // ===== Seção: Salvar e ligar/desligar =====
  // Valida (pelo menos um método; handle limpo não vazio) e grava: update se já existe, insert se é a primeira vez.
  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!formData.enable_pix && !formData.enable_credit_card) {
        throw new Error('Pelo menos um método (PIX ou Cartão) deve estar habilitado');
      }
      // Sanitiza: remove @, $, espaços e qualquer sufixo após "/" (links fixos não servem aqui)
      const cleanHandle = formData.handle
        .trim()
        .replace(/^[@$]+/, '')
        .split('/')[0]
        .trim();
      if (!cleanHandle) throw new Error('Informe o handle (InfiniteTag)');

      const dataToSave = {
        tenant_id: tenantId,
        handle: cleanHandle,
        environment: formData.environment,
        // Preserva o estado atual: salvar credenciais não reativa uma integração desativada
        is_active: integration ? integration.is_active : true,
        pix_discount_percent: formData.pix_discount_percent || 0,
        enable_pix: formData.enable_pix,
        enable_credit_card: formData.enable_credit_card,
        updated_at: new Date().toISOString(),
      };

      if (integration) {
        const { error } = await supabase
          .from('integration_infinitepay' as any)
          .update(dataToSave)
          .eq('id', integration.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('integration_infinitepay' as any).insert([dataToSave]);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      invalidateAll();
      setIsEditing(false);
      toast({
        title: 'Integração salva!',
        description: 'InfinitePay configurado. As outras integrações de pagamento foram desativadas automaticamente.',
      });
    },
    onError: (error: Error) => {
      toast({ title: 'Erro ao salvar', description: error.message, variant: 'destructive' });
    },
  });

  // Liga/desliga a integração (coluna is_active).
  const toggleMutation = useMutation({
    mutationFn: async (active: boolean) => {
      if (!integration) return;
      const { error } = await supabase
        .from('integration_infinitepay' as any)
        .update({ is_active: active, updated_at: new Date().toISOString() })
        .eq('id', integration.id);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateAll();
      toast({ title: 'Status atualizado', description: 'Integração InfinitePay atualizada.' });
    },
    onError: (error: Error) => {
      toast({ title: 'Erro', description: error.message, variant: 'destructive' });
    },
  });

  // ===== Seção: Tela =====
  if (isLoading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-8">
          <Loader2 className="h-8 w-8 animate-spin" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5" />
              Integração de Pagamento - InfinitePay
            </CardTitle>
            <CardDescription>
              Configure seu handle (InfiniteTag) para gerar checkout do InfinitePay
            </CardDescription>
          </div>
          {integration && !isEditing && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">
                {integration.is_active ? 'Ativo' : 'Inativo'}
              </span>
              <Switch
                checked={integration.is_active}
                onCheckedChange={(checked) => toggleMutation.mutate(checked)}
                disabled={toggleMutation.isPending}
              />
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Aviso: ativar o InfinitePay desliga os outros gateways */}
        {otherActive && !integration?.is_active && (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertDescription>
              <strong>Atenção:</strong> Ao ativar o InfinitePay, as demais integrações de pagamento (Mercado Pago, Pagar.me, App Max) serão desativadas automaticamente.
            </AlertDescription>
          </Alert>
        )}

        {integration && !isEditing ? (
          <div className="space-y-4">
            <Alert>
              <DollarSign className="h-4 w-4" />
              <AlertDescription>
                Integração configurada e {integration.is_active ? 'ativa' : 'inativa'}.
              </AlertDescription>
            </Alert>

            {/* Dados salvos: handle, link do checkout e desconto PIX */}
            <div className="grid gap-2 text-sm">
              <div>
                <span className="font-medium">Handle (InfiniteTag):</span>{' '}
                <code className="bg-muted px-2 py-0.5 rounded">@{integration.handle}</code>
              </div>
              <div>
                <span className="font-medium">URL do checkout:</span>{' '}
                <a
                  href={`https://checkout.infinitepay.io/${integration.handle}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline break-all"
                >
                  checkout.infinitepay.io/{integration.handle}
                </a>
              </div>
              <div>
                <span className="font-medium">Desconto PIX:</span>{' '}
                {integration.pix_discount_percent
                  ? `${integration.pix_discount_percent}%`
                  : 'Sem desconto'}
              </div>
            </div>

            <Alert>
              <Info className="h-4 w-4" />
              <AlertDescription className="text-xs">
                <strong>Webhook automático:</strong> não é necessário configurar nada no painel do InfinitePay. O sistema envia a URL do webhook automaticamente em cada link de pagamento gerado.
              </AlertDescription>
            </Alert>

            <div className="flex gap-2">
              <Button onClick={() => setIsEditing(true)}>Editar Configurações</Button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveMutation.mutate();
            }}
            className="space-y-4"
          >
            {/* Campo do handle (InfiniteTag) */}
            <div className="space-y-2">
              <Label htmlFor="handle">Handle / InfiniteTag *</Label>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground">@</span>
                <Input
                  id="handle"
                  type="text"
                  value={formData.handle}
                  onChange={(e) => {
                    // Limpa @, $ e tudo após "/" automaticamente
                    const cleaned = e.target.value
                      .replace(/^[@$]+/, '')
                      .split('/')[0];
                    setFormData({ ...formData, handle: cleaned });
                  }}
                  placeholder="seu_handle"
                  required
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Apenas sua <strong>InfiniteTag</strong> (ex: <code>lagrandame</code>), sem <code>@</code>, <code>$</code> ou barras. Encontre no app InfinitePay → topo da tela ou Perfil. <strong>Não cole o link completo de checkout</strong> (ex: <code>checkout.infinitepay.io/seu_handle/XYZ123</code>) — apenas o nome do handle.
              </p>
            </div>

            {/* Desconto PIX */}
            <div className="border rounded-lg p-4 space-y-4 bg-muted/30">
              <h4 className="font-medium flex items-center gap-2">
                <DollarSign className="h-4 w-4" />
                Desconto PIX
              </h4>
              <div className="space-y-2">
                <Label htmlFor="ip_pix_discount">Desconto PIX (%)</Label>
                <Input
                  id="ip_pix_discount"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={formData.pix_discount_percent}
                  onChange={(e) =>
                    setFormData({ ...formData, pix_discount_percent: parseFloat(e.target.value) || 0 })
                  }
                  placeholder="Ex: 5"
                />
                <p className="text-xs text-muted-foreground">
                  Aplicado automaticamente quando o cliente escolher PIX no checkout. 0 = sem desconto.
                  Como o InfinitePay não tem desconto PIX nativo, o desconto é aplicado antes de gerar o link.
                </p>
              </div>
            </div>

            {/* Métodos aceitos: PIX e cartão */}
            <div className="border rounded-lg p-4 space-y-3 bg-muted/30">
              <h4 className="font-medium flex items-center gap-2">
                <Zap className="h-4 w-4" />
                Métodos de Pagamento Aceitos
              </h4>
              <div className="flex items-center justify-between">
                <Label htmlFor="ip-enable-pix" className="cursor-pointer">Aceitar PIX no checkout</Label>
                <Switch id="ip-enable-pix" checked={formData.enable_pix}
                  onCheckedChange={(v) => setFormData({ ...formData, enable_pix: v })} />
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="ip-enable-card" className="cursor-pointer">Aceitar Cartão de Crédito no checkout</Label>
                <Switch id="ip-enable-card" checked={formData.enable_credit_card}
                  onCheckedChange={(v) => setFormData({ ...formData, enable_credit_card: v })} />
              </div>
              {!formData.enable_pix && !formData.enable_credit_card && (
                <p className="text-xs text-destructive">Pelo menos um método deve estar habilitado.</p>
              )}
            </div>


            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-xs">
                Ativando esta integração, as demais (MP, Pagar.me, App Max) serão automaticamente desativadas — apenas uma integração de pagamento pode ficar ativa por vez.
              </AlertDescription>
            </Alert>

            <div className="flex gap-2">
              <Button type="submit" disabled={saveMutation.isPending || !formData.handle.trim()}>
                {saveMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Salvar Configurações
              </Button>
              {integration && (
                <Button type="button" variant="ghost" onClick={() => setIsEditing(false)}>
                  Cancelar
                </Button>
              )}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
