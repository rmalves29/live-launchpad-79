/**
 * Integração de frete Melhor Envio (tela de Integrações da loja).
 * - Mostra/edita o token do Melhor Envio, CEP de origem, client id/secret e modo Sandbox.
 * - Também tem o botão "Conectar" por OAuth (ProviderOAuthConnect) e a lista de serviços de frete que a loja oferece.
 * - Banco: tabela `shipping_integrations` (provider = 'melhor_envio'), colunas access_token, from_cep, enabled_services etc.
 * - API externa: ViaCEP (só para validar o CEP de origem no navegador).
 * Usado pela página de Integrações, recebendo o tenantId da loja.
 */
import ProviderOAuthConnect from '@/components/integrations/ProviderOAuthConnect';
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
import { Loader2, CheckCircle2, AlertCircle, Package, Truck } from 'lucide-react';
import ShippingServiceSelector from '@/components/integrations/ShippingServiceSelector';

/** Serviços de entrega do Melhor Envio que a loja pode ligar/desligar (a `key` é o nome do serviço salvo em enabled_services). */
const MELHOR_ENVIO_SERVICES = [
  { key: 'PAC', name: 'PAC', description: 'Correios – econômico' },
  { key: 'SEDEX', name: 'SEDEX', description: 'Correios – rápido' },
  { key: 'Mini Envios', name: 'Mini Envios', description: 'Correios – até 300g' },
  { key: 'SEDEX Hoje', name: 'SEDEX Hoje', description: 'Correios – entrega no mesmo dia' },
  { key: '.Package', name: '.Package', description: 'Jadlog – entrega econômica' },
  { key: '.Com', name: '.Com', description: 'Jadlog – entrega expressa' },
  { key: '.Package Centralizado', name: '.Package Centralizado', description: 'Jadlog – centralizado' },
  { key: 'éFácil', name: 'éFácil', description: 'LATAM Cargo – éFácil' },
  { key: 'Expresso', name: 'Expresso', description: 'Azul Cargo – Expresso' },
  { key: 'e-commerce', name: 'e-commerce', description: 'Azul Cargo – e-commerce' },
  { key: 'Rodoviário', name: 'Rodoviário', description: 'Buslog – Rodoviário' },
  { key: 'Express', name: 'Express', description: 'Loggi – Express' },
  { key: 'Coleta', name: 'Coleta', description: 'Loggi – Coleta' },
  { key: 'Standard', name: 'Standard', description: 'Loggi/J&T – Standard' },
  { key: 'Loggi Ponto', name: 'Loggi Ponto', description: 'Loggi – Ponto' },
];

/** Propriedades do componente: id da loja (tenant). */
interface ShippingIntegrationsProps {
  tenantId: string;
}

/** Linha da tabela `shipping_integrations` como esta tela lê. */
interface IntegrationData {
  id: string;
  tenant_id: string | null;
  provider: string;
  access_token: string;
  refresh_token: string | null;
  client_id: string | null;
  client_secret: string | null;
  from_cep: string | null;
  sandbox: boolean;
  is_active: boolean;
  expires_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

/** Componente principal: card de configuração do Melhor Envio da loja. */
export default function ShippingIntegrations({ tenantId }: ShippingIntegrationsProps) {
  // ===== Seção: Estado da tela =====
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState({
    access_token: '',
    from_cep: '',
    sandbox: true,
    client_id: '',
    client_secret: '',
  });
  const [isEditing, setIsEditing] = useState(false);
  const [enabledServices, setEnabledServices] = useState<Record<string, boolean>>({});
  const [savingServices, setSavingServices] = useState(false);

  // ===== Seção: Serviços de frete habilitados =====
  // Load enabled services
  useEffect(() => {
    if (!tenantId) return;
    supabase
      .from('shipping_integrations')
      .select('enabled_services')
      .eq('tenant_id', tenantId)
      .eq('provider', 'melhor_envio')
      .maybeSingle()
      .then(({ data }) => {
        if (data?.enabled_services) {
          try {
            const parsed = typeof data.enabled_services === 'string'
              ? JSON.parse(data.enabled_services)
              : data.enabled_services;
            if (typeof parsed === 'object' && !Array.isArray(parsed)) {
              setEnabledServices(parsed);
            }
          } catch {}
        }
      });
  }, [tenantId]);

  /** Salva no banco quais serviços de frete estão ligados (enabled_services em JSON). */
  const saveEnabledServices = async () => {
    setSavingServices(true);
    try {
      const { error } = await supabase
        .from('shipping_integrations')
        .update({ enabled_services: JSON.stringify(enabledServices) })
        .eq('tenant_id', tenantId)
        .eq('provider', 'melhor_envio');
      if (error) throw error;
      toast({ title: 'Salvo', description: 'Serviços atualizados com sucesso.' });
    } catch (err: any) {
      toast({ title: 'Erro', description: err.message, variant: 'destructive' });
    } finally {
      setSavingServices(false);
    }
  };

  // ===== Seção: Leitura e salvamento da integração =====
  // Buscar integração existente na tabela shipping_integrations
  const { data: integration, isLoading } = useQuery({
    queryKey: ['shipping-integration', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('shipping_integrations')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('provider', 'melhor_envio')
        .maybeSingle();

      if (error) {
        console.error('Erro ao buscar integração Melhor Envio:', error);
        throw error;
      }
      return data as IntegrationData | null;
    },
    enabled: !!tenantId,
  });

  // Preencher formulário ao carregar integração
  useEffect(() => {
    if (integration) {
      setFormData({
        access_token: integration.access_token || '',
        from_cep: integration.from_cep || '',
        sandbox: integration.sandbox,
        client_id: integration.client_id || '',
        client_secret: integration.client_secret || '',
      });
    }
  }, [integration]);

  // Buscar CEP
  const searchCEP = async (cep: string) => {
    try {
      const cleanCep = cep.replace(/\D/g, '');
      if (cleanCep.length !== 8) {
        toast({ title: 'CEP inválido', variant: 'destructive' });
        return;
      }

      const response = await fetch(`https://viacep.com.br/ws/${cleanCep}/json/`);
      const data = await response.json();

      if (data.erro) {
        toast({ title: 'CEP não encontrado', variant: 'destructive' });
        return;
      }

      toast({
        title: 'CEP válido!',
        description: `${data.logradouro}, ${data.localidade} - ${data.uf}`,
      });
    } catch (error) {
      toast({ title: 'Erro ao buscar CEP', variant: 'destructive' });
    }
  };

  // Salvar integração
  const saveMutation = useMutation({
    mutationFn: async () => {
      // Monta a linha a salvar; sempre deixa a integração ativa ao salvar
      const dataToSave = {
        tenant_id: tenantId,
        provider: 'melhor_envio',
        access_token: formData.access_token,
        from_cep: formData.from_cep || null,
        sandbox: formData.sandbox,
        client_id: formData.client_id || null,
        client_secret: formData.client_secret || null,
        is_active: true,
        updated_at: new Date().toISOString(),
        // trocou o token conectado pelo botão por um colado: a renovação automática deixa de valer para ele
        ...((integration as any)?.connected_via === 'oauth' && (formData.access_token || null) !== (integration?.access_token || null)
          ? { connected_via: 'manual', refresh_token: null, expires_at: null, oauth_status: null, oauth_last_error: null }
          : {}),
      };

      // Já existe: atualiza; senão cria a linha nova
      if (integration) {
        const { error } = await supabase
          .from('shipping_integrations')
          .update(dataToSave)
          .eq('id', integration.id);

        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('shipping_integrations')
          .insert([dataToSave]);

        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shipping-integration', tenantId] });
      setIsEditing(false);
      toast({
        title: 'Integração salva!',
        description: 'As configurações do Melhor Envio foram salvas com sucesso.',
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
        .from('shipping_integrations')
        .update({ is_active: false })
        .eq('id', integration.id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shipping-integration', tenantId] });
      toast({
        title: 'Integração desativada',
        description: 'A integração foi desativada com sucesso.',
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

  // Ativar integração
  const activateMutation = useMutation({
    mutationFn: async () => {
      if (!integration) return;

      const { error } = await supabase
        .from('shipping_integrations')
        .update({ is_active: true })
        .eq('id', integration.id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['shipping-integration', tenantId] });
      toast({
        title: 'Integração ativada',
        description: 'A integração foi ativada com sucesso.',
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
  // Enquanto carrega, mostra só o spinner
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
              <Truck className="h-5 w-5" />
              Integração de Envio - Melhor Envio
            </CardTitle>
            <CardDescription>
              Configure as credenciais do Melhor Envio para calcular fretes e gerar etiquetas
            </CardDescription>
          </div>
          {/* Chave liga/desliga da integração (só quando já existe e não está editando) */}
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
        {/* Botão de conectar por OAuth (login no Melhor Envio) */}
        <ProviderOAuthConnect tenantId={tenantId} provider="melhor_envio" onChanged={() => queryClient.invalidateQueries({ queryKey: ['shipping-integration', tenantId] })} />
        {/* Modo visualização (integração salva) ou formulário de edição */}
        {integration && !isEditing ? (
          <div className="space-y-4">
            <Alert>
              <Package className="h-4 w-4" />
              <AlertDescription>
                Integração configurada e {integration.is_active ? 'ativa' : 'inativa'}.
                {integration.sandbox && ' (Modo Sandbox - Testes)'}
              </AlertDescription>
            </Alert>

            {/* Resumo: ambiente, CEP e token mascarado */}
            <div className="grid gap-2 text-sm">
              <div>
                <span className="font-medium">Ambiente:</span>{' '}
                {integration.sandbox ? 'Sandbox (Testes)' : 'Produção'}
              </div>
              <div>
                <span className="font-medium">CEP de Origem:</span>{' '}
                {integration.from_cep || 'Não configurado'}
              </div>
              <div>
                <span className="font-medium">Token:</span>{' '}
                {integration.access_token ? '••••••••' : 'Não configurado'}
              </div>
            </div>

            <div className="flex gap-2">
              <Button onClick={() => setIsEditing(true)}>Editar Configurações</Button>
            </div>

            {/* Escolha dos serviços de frete oferecidos (só com integração ativa) */}
            {integration.is_active && (
              <div className="mt-4 space-y-3">
                <ShippingServiceSelector
                  services={MELHOR_ENVIO_SERVICES}
                  enabledServices={enabledServices}
                  onToggle={(key, enabled) => {
                    setEnabledServices(prev => ({ ...prev, [key]: enabled }));
                  }}
                />
                <Button onClick={saveEnabledServices} disabled={savingServices} className="w-full">
                  {savingServices ? 'Salvando...' : 'Salvar Serviços'}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveMutation.mutate();
            }}
            className="space-y-4"
          >
            {/* Campo do token */}
            <div className="space-y-2">
              <Label htmlFor="access_token">API Token *</Label>
              <Input
                id="access_token"
                type="password"
                value={formData.access_token}
                onChange={(e) =>
                  setFormData({ ...formData, access_token: e.target.value })
                }
                placeholder="Token de acesso do Melhor Envio"
                required
              />
              <p className="text-xs text-muted-foreground">
                Obtenha em: <a href="https://melhorenvio.com.br/painel/gerenciar/tokens" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Painel Melhor Envio</a>
              </p>
            </div>

            {/* CEP de origem + botão Validar (ViaCEP) */}
            <div className="space-y-2">
              <Label htmlFor="from_cep">CEP de Origem *</Label>
              <div className="flex gap-2">
                <Input
                  id="from_cep"
                  value={formData.from_cep}
                  onChange={(e) =>
                    setFormData({ ...formData, from_cep: e.target.value })
                  }
                  placeholder="00000-000"
                  required
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => searchCEP(formData.from_cep)}
                >
                  Validar
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                CEP de onde os produtos serão despachados
              </p>
            </div>

            {/* Credenciais opcionais client id / secret */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="client_id">Client ID</Label>
                <Input
                  id="client_id"
                  type="text"
                  value={formData.client_id || ''}
                  onChange={(e) =>
                    setFormData({ ...formData, client_id: e.target.value })
                  }
                  placeholder="Opcional"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="client_secret">Client Secret</Label>
                <Input
                  id="client_secret"
                  type="password"
                  value={formData.client_secret || ''}
                  onChange={(e) =>
                    setFormData({ ...formData, client_secret: e.target.value })
                  }
                  placeholder="Opcional"
                />
              </div>
            </div>

            {/* Liga/desliga modo Sandbox (testes) */}
            <div className="flex items-center space-x-2">
              <Switch
                id="sandbox"
                checked={formData.sandbox}
                onCheckedChange={(checked) =>
                  setFormData({ ...formData, sandbox: checked })
                }
              />
              <Label htmlFor="sandbox">Modo Sandbox (Testes)</Label>
            </div>

            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                No modo Sandbox, os envios são simulados. Use para testes antes de ativar em produção.
              </AlertDescription>
            </Alert>

            {/* Botões salvar / cancelar */}
            <div className="flex gap-2">
              <Button
                type="submit"
                disabled={saveMutation.isPending || !formData.access_token || !formData.from_cep}
              >
                {saveMutation.isPending && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                Salvar Configurações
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
