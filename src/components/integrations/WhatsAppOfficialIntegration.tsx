/**
 * Integração com a API Oficial do WhatsApp (Meta / WhatsApp Business) da loja.
 * Usado pela tela /whatsapp/oficial (pages/whatsapp/Oficial.tsx) e pela página de Integrações.
 * - Conectar: chama a Edge Function `whatsapp-official-oauth-url` e manda o usuário para o login da Meta;
 *   a volta (whatsapp-official-auth-callback) retorna com ?whatsapp_success ou ?whatsapp_error na URL.
 * - Banco: lê/grava `integration_whatsapp_official` (token, número, nome verificado) e `tenants.whatsapp_provider`.
 * - Regra: a API Oficial só troca o canal de envio individual (1:1); grupos continuam pela conexão Z-API/uazapi.
 */
import { useEffect } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Loader2, MessageCircle, CheckCircle2, AlertTriangle, Link2, AlertCircle } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenantContext } from "@/contexts/TenantContext";
import { toast } from "sonner";
import { useSearchParams } from "react-router-dom";

/** Tela da API Oficial: status da conexão, botão conectar/desconectar e escolha do canal 1:1 (Z-API ou Oficial). */
export default function WhatsAppOfficialIntegration() {
  const { tenant } = useTenantContext();
  const tenantId = tenant?.id;
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  // ===== Seção: Retorno do login da Meta (lê e limpa os parâmetros da URL) =====
  // Trata retorno do OAuth
  useEffect(() => {
    const success = searchParams.get("whatsapp_success");
    const err = searchParams.get("whatsapp_error");

    if (success === "true") {
      toast.success("WhatsApp conectado com sucesso!");
      queryClient.invalidateQueries({ queryKey: ["whatsapp-official", tenantId] });
      searchParams.delete("whatsapp_success");
      setSearchParams(searchParams, { replace: true });
    }
    if (err) {
      const messages: Record<string, string> = {
        codigo_nao_fornecido: "Código de autorização não fornecido",
        tenant_nao_identificado: "Tenant não identificado",
        credenciais_nao_configuradas: "Credenciais do app Meta não configuradas",
        falha_token: "Falha ao obter token de acesso",
        nenhuma_waba_encontrada: "Nenhuma conta WhatsApp Business encontrada",
        nenhum_numero_encontrado: "Nenhum número de telefone encontrado nesta WABA",
        erro_salvar: "Erro ao salvar credenciais",
      };
      toast.error(messages[err] || `Erro: ${err}`);
      searchParams.delete("whatsapp_error");
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams, queryClient, tenantId]);

  // ===== Seção: Dados do banco =====
  // Configuração da API Oficial desta loja
  const { data: config, isLoading } = useQuery({
    queryKey: ["whatsapp-official", tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("integration_whatsapp_official" as any)
        .select("*")
        .eq("tenant_id", tenantId!)
        .maybeSingle();
      if (error) throw error;
      return data as any;
    },
    enabled: !!tenantId,
  });

  // Canal de envio 1:1 escolhido pela loja (tenants.whatsapp_provider)
  const { data: tenantRow } = useQuery({
    queryKey: ["tenant-whatsapp-provider", tenantId],
    queryFn: async () => {
      const { data } = await supabase
        .from("tenants")
        .select("whatsapp_provider")
        .eq("id", tenantId!)
        .maybeSingle();
      return data as any;
    },
    enabled: !!tenantId,
  });

  // Sem escolha salva, o padrão é Z-API; "conectado" exige estar ativo E ter token
  const provider: "zapi" | "official" = tenantRow?.whatsapp_provider || "zapi";
  const isConnected = !!(config?.is_active && config?.access_token);

  // ===== Seção: Ações =====
  /** Pede à Edge Function a URL de autorização da Meta e redireciona o navegador para ela. */
  const connect = async () => {
    try {
      const { data, error } = await supabase.functions.invoke("whatsapp-official-oauth-url", {
        body: { tenantId },
      });
      if (error || !data?.url) {
        toast.error("Erro ao gerar URL de autorização");
        return;
      }
      window.location.href = data.url;
    } catch (e) {
      console.error(e);
      toast.error("Erro ao iniciar conexão");
    }
  };

  // Desconecta: desativa e apaga o token; se o canal 1:1 era o Oficial, volta para Z-API
  const disconnectMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("integration_whatsapp_official" as any)
        .update({ is_active: false, access_token: null, updated_at: new Date().toISOString() })
        .eq("tenant_id", tenantId!);
      if (error) throw error;
      // Volta canal para Z-API se estava em official
      if (provider === "official") {
        await supabase.from("tenants").update({ whatsapp_provider: "zapi" } as any).eq("id", tenantId!);
      }
    },
    onSuccess: () => {
      toast.success("WhatsApp desconectado");
      queryClient.invalidateQueries({ queryKey: ["whatsapp-official", tenantId] });
      queryClient.invalidateQueries({ queryKey: ["tenant-whatsapp-provider", tenantId] });
    },
    onError: () => toast.error("Erro ao desconectar"),
  });

  // Troca o canal de envio 1:1 da loja
  const providerMutation = useMutation({
    mutationFn: async (val: "zapi" | "official") => {
      const { error } = await supabase.from("tenants").update({ whatsapp_provider: val } as any).eq("id", tenantId!);
      if (error) throw error;
    },
    onSuccess: (_, val) => {
      queryClient.invalidateQueries({ queryKey: ["tenant-whatsapp-provider", tenantId] });
      toast.success(`Canal 1:1 alterado para ${val === "official" ? "API Oficial" : "Z-API"}`);
    },
    onError: () => toast.error("Erro ao alterar canal"),
  });

  // ===== Seção: Tela =====
  if (isLoading) {
    return <div className="flex items-center justify-center h-64"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  }

  return (
    <div className="space-y-6">
      {/* Aviso: a conexão WhatsApp normal continua ativa para grupos */}
      <Alert>
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>
          A <strong>conexão WhatsApp da loja permanece ativa</strong> para leitura de grupos e mensagens recebidas.
          A API Oficial afeta apenas o <strong>envio individual (1:1)</strong>. Grupos continuam pela conexão WhatsApp.
        </AlertDescription>
      </Alert>

      {/* Card de conexão com a Meta */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-gradient-to-br from-green-500 to-emerald-600">
                <MessageCircle className="h-6 w-6 text-white" />
              </div>
              <div>
                <CardTitle>WhatsApp Business API (Meta)</CardTitle>
                <CardDescription>Conecte sua conta WhatsApp Business oficial</CardDescription>
              </div>
            </div>
            {isConnected ? (
              <div className="flex items-center gap-2 text-primary">
                <CheckCircle2 className="h-5 w-5" />
                <span className="text-sm font-medium">Conectado</span>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-muted-foreground">
                <AlertTriangle className="h-5 w-5" />
                <span className="text-sm font-medium">Desconectado</span>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {/* Conectado: número/conta + Desconectar; desconectado: botão Conectar */}
          {isConnected ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <p className="text-sm text-muted-foreground">
                    Número: <span className="font-medium text-foreground">{config?.display_phone_number || "—"}</span>
                  </p>
                  {config?.verified_name && (
                    <p className="text-sm text-muted-foreground">
                      Conta: <span className="font-medium text-foreground">{config.verified_name}</span>
                    </p>
                  )}
                </div>
                <Button variant="outline" onClick={() => disconnectMutation.mutate()} disabled={disconnectMutation.isPending}>
                  {disconnectMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  Desconectar
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <Button
                onClick={connect}
                className="w-full bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 text-white"
              >
                <Link2 className="h-4 w-4 mr-2" />
                Conectar WhatsApp Business
              </Button>
              <p className="text-xs text-center text-muted-foreground">
                Você será redirecionado para o Facebook para autorizar e escolher sua conta WhatsApp Business
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Escolha do canal de envio 1:1 (só quando conectado) */}
      {isConnected && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              Canal de envio 1:1
              <Badge variant={provider === "official" ? "default" : "secondary"}>
                {provider === "official" ? "API Oficial Meta" : "Z-API"}
              </Badge>
            </CardTitle>
            <CardDescription>Define quem envia as mensagens individuais para clientes</CardDescription>
          </CardHeader>
          <CardContent>
            <Select value={provider} onValueChange={(v) => providerMutation.mutate(v as any)}>
              <SelectTrigger className="max-w-sm"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="zapi">Z-API (padrão)</SelectItem>
                <SelectItem value="official">API Oficial Meta</SelectItem>
              </SelectContent>
            </Select>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
