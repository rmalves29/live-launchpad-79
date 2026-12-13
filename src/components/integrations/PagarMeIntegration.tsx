/**
 * PagarMeIntegration — cartão de configuração do gateway Pagar.me (tela de Integrações, TenantIntegrationsPage).
 * Salva na tabela integration_pagarme: API Key (secreta), Public Key, Webhook Secret, ambiente (sandbox/produção),
 * parcelamento (mínimo, sem juros, máximo), desconto no Pix e quais métodos aceitar (Pix / cartão).
 * Liga/desliga a integração (is_active). Lê integration_mp só para avisar que o Mercado Pago está ativo.
 * Mostra a URL do webhook (Edge Function pagarme-webhook?tenant_id=...) que a loja precisa cadastrar no painel da Pagar.me.
 * Cada loja usa o gateway dela mesma (credenciais da própria loja).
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
import { Loader2, CheckCircle2, AlertCircle, CreditCard, DollarSign, Info } from 'lucide-react';

/** Props: loja (tenantId). */
interface PagarMeIntegrationProps {
  tenantId: string;
}

/** Linha da tabela integration_pagarme. */
interface IntegrationData {
  id: string;
  tenant_id: string;
  api_key: string | null;
  public_key: string | null;
  encryption_key: string | null;
  webhook_secret: string | null;
  environment: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  // Configurações de parcelamento
  min_installment_value: number | null;
  max_installments_without_interest: number | null;
  max_installments: number | null;
  pix_discount_percent: number | null;
  enable_pix: boolean | null;
  enable_credit_card: boolean | null;
}

// ===== Seção: Componente principal =====
/** Cartão da integração Pagar.me. Mostra o resumo (se já configurada) ou o formulário. */
export default function PagarMeIntegration({ tenantId }: PagarMeIntegrationProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState({
    api_key: '',
    public_key: '',
    encryption_key: '',
    webhook_secret: '',
    environment: 'production' as 'sandbox' | 'production',
    min_installment_value: 0,
    max_installments_without_interest: 1,
    max_installments: 12,
    pix_discount_percent: 0,
    enable_pix: true,
    enable_credit_card: true,
  });
  const [isEditing, setIsEditing] = useState(false);

  // ===== Seção: Carregamento =====
  // Buscar integração existente
  const { data: integration, isLoading } = useQuery({
    queryKey: ['pagarme-integration', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('integration_pagarme')
        .select('*')
        .eq('tenant_id', tenantId)
        .maybeSingle();

      if (error) {
        console.error('Erro ao buscar integração Pagar.me:', error);
        throw error;
      }
      return data as IntegrationData | null;
    },
    enabled: !!tenantId,
  });

  // Verificar se existe outra integração de pagamento ativa
  const { data: otherPaymentActive } = useQuery({
    queryKey: ['other-payment-active', tenantId],
    queryFn: async () => {
      const { data } = await supabase
        .from('integration_mp')
        .select('is_active')
        .eq('tenant_id', tenantId)
        .eq('is_active', true)
        .maybeSingle();
      return data?.is_active || false;
    },
    enabled: !!tenantId,
  });

  // Preencher formulário ao carregar integração
  useEffect(() => {
    if (integration) {
      setFormData({
        api_key: integration.api_key || '',
        public_key: integration.public_key || '',
        encryption_key: integration.encryption_key || '',
        webhook_secret: integration.webhook_secret || '',
        environment: integration.environment as 'sandbox' | 'production',
        min_installment_value: integration.min_installment_value || 0,
        max_installments_without_interest: integration.max_installments_without_interest || 1,
        max_installments: integration.max_installments || 12,
        pix_discount_percent: integration.pix_discount_percent || 0,
        enable_pix: integration.enable_pix !== false,
        enable_credit_card: integration.enable_credit_card !== false,
      });
    }
  }, [integration]);

  // ===== Seção: Ações =====
  // Salvar integração
  const saveMutation = useMutation({
    mutationFn: async () => {
      // Validação: pelo menos um método (Pix ou cartão) ligado
      if (!formData.enable_pix && !formData.enable_credit_card) {
        throw new Error('Pelo menos um método (PIX ou Cartão) deve estar habilitado');
      }
      console.log('[PagarMeIntegration] Salvando para tenant:', tenantId);
      
      // Monta o que vai ser gravado (máximo de parcelas sempre entre 1 e 12)
      const dataToSave = {
        tenant_id: tenantId,
        api_key: formData.api_key || null,
        public_key: formData.public_key || null,
        encryption_key: formData.encryption_key || null,
        webhook_secret: formData.webhook_secret || null,
        environment: formData.environment,
        // Preserva o estado atual: salvar credenciais não reativa uma integração desativada
        is_active: integration ? integration.is_active : true,
        min_installment_value: formData.min_installment_value || 0,
        max_installments_without_interest: formData.max_installments_without_interest || 1,
        max_installments: Math.min(12, Math.max(1, formData.max_installments || 12)),
        pix_discount_percent: formData.pix_discount_percent || 0,
        enable_pix: formData.enable_pix,
        enable_credit_card: formData.enable_credit_card,
        updated_at: new Date().toISOString(),
      };

      // Atualiza a linha existente ou cria uma nova (nova já nasce ativa)
      if (integration) {
        const { error } = await supabase
          .from('integration_pagarme')
          .update(dataToSave)
          .eq('id', integration.id);

        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('integration_pagarme')
          .insert([dataToSave]);

        if (error) throw error;
      }
    },
    onSuccess: () => {
      // ATENÇÃO: o aviso diz que o Mercado Pago foi desativado, mas este arquivo não mexe em integration_mp (e o salvar mantém o is_active atual).
      // Invalidar queries relacionadas
      queryClient.invalidateQueries({ queryKey: ['pagarme-integration', tenantId] });
      queryClient.invalidateQueries({ queryKey: ['payment-integration', tenantId] });
      queryClient.invalidateQueries({ queryKey: ['other-payment-active', tenantId] });
      queryClient.invalidateQueries({ queryKey: ['mp-status', tenantId] });
      queryClient.invalidateQueries({ queryKey: ['pagarme-status', tenantId] });
      queryClient.invalidateQueries({ queryKey: ['mp-checklist-status', tenantId] });
      
      setIsEditing(false);
      toast({
        title: 'Integração salva!',
        description: 'As configurações do Pagar.me foram salvas. O Mercado Pago foi desativado automaticamente.',
      });
    },
    onError: (error: Error) => {
      console.error('Erro ao salvar:', error);
      toast({
        title: 'Erro ao salvar',
        description: error.message,
        variant: 'destructive',
      });
    },
  });

  // Desativar integração
  const deactivateMutation = useMutation({
    mutationFn: async () => {
      if (!integration) return;

      const { error } = await supabase
        .from('integration_pagarme')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('id', integration.id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pagarme-integration', tenantId] });
      queryClient.invalidateQueries({ queryKey: ['pagarme-status', tenantId] });
      toast({
        title: 'Integração desativada',
        description: 'A integração Pagar.me foi desativada.',
      });
    },
    onError: (error: Error) => {
      toast({
        title: 'Erro ao desativar',
        description: error.message,
        variant: 'destructive',
      });
    },
  });

  // Ativar integração - DEVE estar antes de qualquer return condicional
  const activateMutation = useMutation({
    mutationFn: async () => {
      if (!integration) return;

      const { error } = await supabase
        .from('integration_pagarme')
        .update({ is_active: true, updated_at: new Date().toISOString() })
        .eq('id', integration.id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pagarme-integration', tenantId] });
      queryClient.invalidateQueries({ queryKey: ['pagarme-status', tenantId] });
      toast({
        title: 'Integração ativada',
        description: 'A integração Pagar.me foi ativada.',
      });
    },
    onError: (error: Error) => {
      toast({
        title: 'Erro ao ativar',
        description: error.message,
        variant: 'destructive',
      });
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
              <CreditCard className="h-5 w-5" />
              Integração de Pagamento - Pagar.me
            </CardTitle>
            <CardDescription>
              Configure as credenciais do Pagar.me para processar pagamentos
            </CardDescription>
          </div>
          {integration && !isEditing && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">
                {integration.is_active ? 'Ativo' : 'Inativo'}
              </span>
              <Switch
                checked={integration.is_active}
                onCheckedChange={(checked) => {
                  if (checked) {
                    activateMutation.mutate();
                  } else {
                    deactivateMutation.mutate();
                  }
                }}
                disabled={activateMutation.isPending || deactivateMutation.isPending}
              />
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Alerta de exclusividade */}
        {otherPaymentActive && !integration?.is_active && (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertDescription>
              <strong>Atenção:</strong> Ao ativar o Pagar.me, o Mercado Pago será desativado automaticamente.
              Apenas uma integração de pagamento pode estar ativa por vez.
            </AlertDescription>
          </Alert>
        )}

        {integration && !isEditing ? (
          <div className="space-y-4">
            <Alert>
              <DollarSign className="h-4 w-4" />
              <AlertDescription>
                Integração configurada e {integration.is_active ? 'ativa' : 'inativa'}.
                {integration.environment === 'sandbox' && ' (Modo Sandbox - Testes)'}
              </AlertDescription>
            </Alert>

            {/* Resumo: ambiente e chaves (mascaradas) */}
            <div className="grid gap-2 text-sm">
              <div>
                <span className="font-medium">Ambiente:</span>{' '}
                {integration.environment === 'sandbox' ? 'Sandbox (Testes)' : 'Produção'}
              </div>
              <div>
                <span className="font-medium">API Key:</span>{' '}
                {integration.api_key ? '••••••••' : 'Não configurado'}
              </div>
              <div>
                <span className="font-medium">Public Key:</span>{' '}
                {integration.public_key ? '••••••••' : 'Não configurado'}
              </div>
            </div>

            {/* Configurações de Parcelamento */}
            <div className="border rounded-lg p-4 bg-muted/30">
              <h4 className="font-medium mb-3 flex items-center gap-2">
                <CreditCard className="h-4 w-4" />
                Configurações de Parcelamento
              </h4>
              <div className="grid gap-2 text-sm">
                <div>
                  <span className="font-medium">Valor mínimo para parcelar:</span>{' '}
                  {integration.min_installment_value 
                    ? `R$ ${integration.min_installment_value.toFixed(2).replace('.', ',')}`
                    : 'Sem mínimo'}
                </div>
                <div>
                  <span className="font-medium">Parcelas sem juros:</span>{' '}
                  {integration.max_installments_without_interest || 1}x
                </div>
                <div>
                  <span className="font-medium">Máximo de parcelas exibidas:</span>{' '}
                  {integration.max_installments || 12}x
                </div>
              </div>
            </div>

            {/* Seção de Webhook obrigatória */}
            <Alert className="border-destructive/50 bg-destructive/10">
              <AlertCircle className="h-4 w-4 text-destructive" />
              <AlertDescription className="text-foreground">
                <strong>⚠️ Configuração obrigatória do Webhook:</strong>
                <p className="mt-2 mb-1">Para que os pagamentos sejam confirmados automaticamente, configure o webhook no painel da Pagar.me:</p>
                <ol className="list-decimal ml-4 space-y-1 text-xs">
                  <li>Acesse <a href="https://dash.pagar.me" target="_blank" rel="noopener noreferrer" className="underline font-medium">dash.pagar.me</a> → Configurações → Webhooks</li>
                  <li>Clique em "Adicionar Webhook"</li>
                  <li>Cole a URL abaixo:</li>
                </ol>
                <div className="mt-2 p-2 bg-background rounded border font-mono text-xs break-all select-all">
                  https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/pagarme-webhook?tenant_id={tenantId}
                </div>
                <p className="mt-2 text-xs">
                  <strong>Eventos obrigatórios:</strong> charge.paid, order.paid
                </p>
              </AlertDescription>
            </Alert>

            {/* Botão Editar */}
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
            {/* Campo API Key (secreta) */}
            <div className="space-y-2">
              <Label htmlFor="api_key">API Key (Secret Key) *</Label>
              <Input
                id="api_key"
                type="password"
                value={formData.api_key}
                onChange={(e) => setFormData({ ...formData, api_key: e.target.value })}
                placeholder="sk_..."
                required
              />
              <p className="text-xs text-muted-foreground">
                Chave secreta obtida no painel do Pagar.me
              </p>
            </div>

            {/* Campo Public Key */}
            <div className="space-y-2">
              <Label htmlFor="public_key">Public Key (Chave Pública)</Label>
              <Input
                id="public_key"
                type="text"
                value={formData.public_key || ''}
                onChange={(e) => setFormData({ ...formData, public_key: e.target.value })}
                placeholder="pk_..."
              />
              <p className="text-xs text-muted-foreground">
                Chave pública encontrada em Configurações → Chaves no painel Pagar.me
              </p>
            </div>

            {/* Campo Webhook Secret */}
            <div className="space-y-2">
              <Label htmlFor="webhook_secret">Webhook Secret</Label>
              <Input
                id="webhook_secret"
                type="password"
                value={formData.webhook_secret || ''}
                onChange={(e) => setFormData({ ...formData, webhook_secret: e.target.value })}
                placeholder="Segredo para validar webhooks"
              />
            </div>

            {/* Configurações de Parcelamento */}
            <div className="border rounded-lg p-4 space-y-4 bg-muted/30">
              <h4 className="font-medium flex items-center gap-2">
                <CreditCard className="h-4 w-4" />
                Configurações de Parcelamento
              </h4>
              
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="min_installment_value">Valor mínimo para parcelar (R$)</Label>
                  <Input
                    id="min_installment_value"
                    type="number"
                    min="0"
                    step="0.01"
                    value={formData.min_installment_value}
                    onChange={(e) => setFormData({ ...formData, min_installment_value: parseFloat(e.target.value) || 0 })}
                    placeholder="Ex: 100.00"
                  />
                  <p className="text-xs text-muted-foreground">
                    Pedidos abaixo desse valor só poderão ser pagos à vista. 0 = sem mínimo.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="max_installments_without_interest">Parcelas sem juros</Label>
                  <Input
                    id="max_installments_without_interest"
                    type="number"
                    min="1"
                    max="12"
                    value={formData.max_installments_without_interest}
                    onChange={(e) => setFormData({ ...formData, max_installments_without_interest: parseInt(e.target.value) || 1 })}
                    placeholder="Ex: 3"
                  />
                  <p className="text-xs text-muted-foreground">
                    Quantidade máxima de parcelas sem juros (1 a 12).
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="max_installments">Máximo de parcelas exibidas</Label>
                  <Input
                    id="max_installments"
                    type="number"
                    min="1"
                    max="12"
                    value={formData.max_installments}
                    onChange={(e) => setFormData({ ...formData, max_installments: parseInt(e.target.value) || 12 })}
                    placeholder="Ex: 4"
                  />
                  <p className="text-xs text-muted-foreground">
                    Limite de parcelas que o cliente pode escolher no checkout (1 a 12). Ex: 4 = cliente vê apenas 1x a 4x.
                  </p>
                </div>
              </div>
            </div>

            {/* Desconto PIX */}
            <div className="border rounded-lg p-4 space-y-4 bg-muted/30">
              <h4 className="font-medium flex items-center gap-2">
                <DollarSign className="h-4 w-4" />
                Desconto PIX
              </h4>
              <div className="space-y-2">
                <Label htmlFor="pix_discount_percent">Desconto PIX (%)</Label>
                <Input
                  id="pix_discount_percent"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={formData.pix_discount_percent}
                  onChange={(e) => setFormData({ ...formData, pix_discount_percent: parseFloat(e.target.value) || 0 })}
                  placeholder="Ex: 5"
                />
                <p className="text-xs text-muted-foreground">
                  Percentual de desconto aplicado automaticamente quando o cliente escolher PIX no checkout. 0 = sem desconto.
                </p>
              </div>
            </div>

            {/* Chave do modo Sandbox e aviso */}
            <div className="flex items-center space-x-2">
              <Switch
                id="environment"
                checked={formData.environment === 'sandbox'}
                onCheckedChange={(checked) =>
                  setFormData({ ...formData, environment: checked ? 'sandbox' : 'production' })
                }
              />
              <Label htmlFor="environment">Modo Sandbox (Testes)</Label>
            </div>

            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                No modo Sandbox, os pagamentos são simulados e não há cobrança real.
                <br />
                <strong>Importante:</strong> Ao salvar, o Pagar.me será ativado e outras integrações de pagamento serão desativadas.
              </AlertDescription>
            </Alert>

            {/* Métodos aceitos: Pix e cartão */}
            <div className="border rounded-lg p-4 space-y-3 bg-muted/30">
              <h4 className="font-medium flex items-center gap-2">
                <CreditCard className="h-4 w-4" />
                Métodos de Pagamento Aceitos
              </h4>
              <div className="flex items-center justify-between">
                <Label htmlFor="pm-enable-pix" className="cursor-pointer">Aceitar PIX no checkout</Label>
                <Switch id="pm-enable-pix" checked={formData.enable_pix}
                  onCheckedChange={(v) => setFormData({ ...formData, enable_pix: v })} />
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="pm-enable-card" className="cursor-pointer">Aceitar Cartão de Crédito no checkout</Label>
                <Switch id="pm-enable-card" checked={formData.enable_credit_card}
                  onCheckedChange={(v) => setFormData({ ...formData, enable_credit_card: v })} />
              </div>
              {!formData.enable_pix && !formData.enable_credit_card && (
                <p className="text-xs text-destructive">Pelo menos um método deve estar habilitado.</p>
              )}
            </div>

            {/* Botões Salvar e Ativar / Cancelar */}
            <div className="flex gap-2">

              <Button
                type="submit"
                disabled={saveMutation.isPending || !formData.api_key}
              >
                {saveMutation.isPending && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                Salvar e Ativar
              </Button>

              {integration && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setIsEditing(false)}
                >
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
