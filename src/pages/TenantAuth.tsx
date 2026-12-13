/**
 * TenantAuth — Tela de login de uma loja (tenant) específica.
 *
 * Quem usa: rota "/auth" do App.tsx quando o sistema identificou a loja pelo endereço
 * (useTenantContext). Sem loja identificada, o App usa a tela Auth genérica.
 *
 * O que faz: entra com e-mail/senha (signInWithPasswordResilient, que tenta de novo se a rede falhar),
 * confere se o usuário pertence a esta loja (tabela "profiles"), se a loja está ativa/não bloqueada
 * e se a assinatura não venceu (tabela "tenants"). Também envia e-mail de "esqueci minha senha".
 *
 * Regras: super_admin entra em qualquer loja; usuário de outra loja é deslogado na hora;
 * assinatura vencida manda para "/renovar-assinatura".
 */
import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate } from "react-router-dom";
import { useTenantContext } from "@/contexts/TenantContext";
import { Building2, Shield, AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { isInvalidCredentialsError, isNetworkAuthError, signInWithPasswordResilient } from "@/lib/auth-password";

/** Componente da página de login da loja. Não recebe props; lê a loja do TenantContext. */
export default function TenantAuth() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { tenant, loading: tenantLoading } = useTenantContext();
  
  // Campos do formulário e mensagem de acesso negado
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);

  // Título da aba do navegador com o nome da loja
  useEffect(() => {
    document.title = tenant ? `Login - ${tenant.name}` : "Login - Sistema";
  }, [tenant]);

  /**
   * Faz o login e todas as checagens de acesso da loja.
   * Se tudo estiver certo, grava "lastActivity" (controle de tempo ocioso) e vai para "/".
   */
  const handleLogin = async () => {
    // Sem loja carregada não dá para validar o acesso
    if (!tenant) {
      toast({ 
        title: "Erro", 
        description: "Empresa não identificada. Recarregue a página.", 
        variant: "destructive" 
      });
      return;
    }

    setLoading(true);
    try {
      // Fazer login no Supabase
      const { data: authData, error: authError } = await signInWithPasswordResilient(email, password);
      
      if (authError) throw authError;

      // Verificar se o usuário pertence a este tenant
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('tenant_id, role')
        .eq('id', authData.user.id)
        .single();

      if (profileError) throw profileError;

      // Super admin pode acessar qualquer tenant
      if (profile.role === 'super_admin') {
        toast({ 
          title: "Bem-vindo Super Admin!", 
          description: `Acesso liberado para ${tenant.name}` 
        });
        navigate("/", { replace: true });
        return;
      }

      // Verificar se o usuário pertence a este tenant
      if (profile.tenant_id !== tenant.id) {
        await supabase.auth.signOut();
        setAccessError("Este usuário não tem permissão para acessar esta empresa.");
        return;
      }

      // Verificar se a assinatura está expirada
      const { data: tenantData } = await supabase
        .from("tenants")
        .select("is_active, is_blocked, subscription_ends_at")
        .eq("id", tenant.id)
        .single();

      if (tenantData) {
        // Verificar se está bloqueado
        if (!tenantData.is_active || tenantData.is_blocked) {
          await supabase.auth.signOut();
          setAccessError("Esta empresa está com o acesso bloqueado. Entre em contato com o suporte.");
          return;
        }

        // Verificar se assinatura expirou - redirecionar para renovação
        if (tenantData.subscription_ends_at) {
          const expirationDate = new Date(tenantData.subscription_ends_at);
          if (expirationDate < new Date()) {
            toast({ 
              title: "Assinatura Expirada", 
              description: "Você será redirecionado para renovar seu plano." 
            });
            navigate("/renovar-assinatura", { replace: true });
            return;
          }
        }
      }

      // Salvar timestamp do último acesso para controle de timeout
      localStorage.setItem('lastActivity', Date.now().toString());
      
      toast({ 
        title: "Bem-vindo!", 
        description: `Acesso liberado para ${tenant.name}` 
      });
      navigate("/", { replace: true });
      
    // ===== Tratamento de erro: credencial errada, falha de rede ou erro genérico =====
    } catch (err: any) {
      console.error('[TenantAuth] Erro no login', err);

      if (isInvalidCredentialsError(err)) {
        toast({ 
          title: "Credenciais inválidas", 
          description: "E-mail ou senha incorretos.", 
          variant: "destructive" 
        });
        return;
      }

      if (isNetworkAuthError(err)) {
        toast({ 
          title: "Falha de conexão no login", 
          description: "Não foi possível alcançar o servidor de autenticação. O sistema tentou o fallback automático; tente novamente.", 
          variant: "destructive" 
        });
        return;
      }

      toast({ 
        title: "Erro ao entrar", 
        description: err.message || "Verifique suas credenciais.", 
        variant: "destructive" 
      });
    } finally {
      setLoading(false);
    }
  };

  /** Envia o e-mail de redefinição de senha (link volta para /reset-password). */
  const handlePasswordReset = async () => {
    if (!email) {
      toast({ title: "Erro", description: "Por favor, insira seu e-mail.", variant: "destructive" });
      return;
    }
    try {
      setLoading(true);
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      toast({ title: "E-mail enviado", description: "Verifique sua caixa de entrada para redefinir sua senha." });
    } catch (err: any) {
      toast({ title: "Erro ao enviar e-mail", description: err.message || "Tente novamente.", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  // Enquanto a loja está sendo identificada, mostra "Carregando..."
  if (tenantLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background to-muted">
        <Card className="w-full max-w-md">
          <CardContent className="flex flex-col items-center justify-center py-8">
            <Building2 className="h-12 w-12 text-primary animate-pulse mb-4" />
            <p className="text-muted-foreground">Carregando...</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Endereço não corresponde a nenhuma loja
  if (!tenant) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background to-muted">
        <Card className="w-full max-w-md">
          <CardContent className="flex flex-col items-center justify-center py-8">
            <Shield className="h-12 w-12 text-destructive mb-4" />
            <h2 className="text-xl font-semibold mb-2">Empresa não encontrada</h2>
            <p className="text-muted-foreground text-center">
              Verifique se o endereço está correto
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Tela normal de login
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background to-muted">
      <main className="w-full max-w-md p-4">
        {/* Mensagem de erro de acesso */}
        {accessError && (
          <Alert variant="destructive" className="mb-4">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Acesso Bloqueado</AlertTitle>
            <AlertDescription>{accessError}</AlertDescription>
          </Alert>
        )}
        
        {/* Logo removida conforme solicitado */}
        <Card>
          <CardHeader className="text-center">
            <div className="flex justify-center mb-4">
              <Building2 className="h-12 w-12 text-primary" />
            </div>
            <CardTitle className="text-2xl">{tenant.name}</CardTitle>
            <p className="text-muted-foreground">Entre com suas credenciais</p>
          </CardHeader>
          {/* Campos de e-mail e senha (Enter também faz login) */}
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">E-mail</Label>
              <Input 
                id="email" 
                type="email" 
                value={email} 
                onChange={(e) => setEmail(e.target.value)} 
                placeholder="seu@email.com"
                onKeyPress={(e) => e.key === 'Enter' && handleLogin()}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Senha</Label>
              <Input 
                id="password" 
                type="password" 
                value={password} 
                onChange={(e) => setPassword(e.target.value)} 
                placeholder="••••••••"
                onKeyPress={(e) => e.key === 'Enter' && handleLogin()}
              />
            </div>

            {/* Botão de entrar */}
            <Button className="w-full" onClick={handleLogin} disabled={loading}>
              {loading ? "Entrando..." : "Entrar"}
            </Button>

            {/* Link "Esqueci minha senha" */}
            <div className="text-center">
              <button
                type="button"
                onClick={handlePasswordReset}
                className="text-xs underline text-muted-foreground"
                disabled={loading}
              >
                Esqueci minha senha
              </button>
            </div>

            <div className="text-center text-sm text-muted-foreground mt-4">
              <p>Acesso restrito aos usuários autorizados de {tenant.name}</p>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
