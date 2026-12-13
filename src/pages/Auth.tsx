/**
 * Arquivo: pages/Auth.tsx (rota /auth quando o endereço NÃO é de uma loja específica)
 * Tela de login / criação de conta do sistema (painel principal). Com loja no endereço, src/App.tsx usa TenantAuth.
 * Depois do login confere se a conta pode entrar: super admin entra sempre; afiliada vai para /afiliado;
 * empresa sem pagamento vai para /contratacao/pagamento; assinatura vencida vai para a renovação;
 * empresa inativa/bloqueada mostra o aviso e desloga. Também envia o e-mail de "Esqueci minha senha".
 * Banco: tabelas profiles (tenant_id, role, access_scope) e tenants. Login por signInWithPasswordResilient (lib/auth-password).
 */
import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate, useLocation, Link } from "react-router-dom";
import { AlertTriangle, Phone, Mail } from "lucide-react";
import cartzyLogo from "@/assets/cartzy-logo.png";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { isInvalidCredentialsError, isNetworkAuthError, signInWithPasswordResilient } from "@/lib/auth-password";

/** Tela de login/cadastro. Depois de entrar, volta para a página que a pessoa tentou abrir (ou /relatorios). */
export default function Auth() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as any)?.from?.pathname || "/relatorios";

  // Modo da tela (entrar ou criar conta), campos digitados e erro de acesso mostrado no aviso vermelho
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);

  useEffect(() => {
    document.title = mode === "login" ? "Entrar - Sistema" : "Criar conta - Sistema";
  }, [mode]);

  /**
   * Confere se a empresa da conta pode usar o sistema.
   * Devolve { allowed: true } ou { allowed: false, reason } — reason pode ser um texto para mostrar
   * ou os códigos especiais 'signup_unpaid' e 'subscription_expired' (que mandam para outra página).
   */
  const checkTenantAccess = async (userId: string): Promise<{ allowed: boolean; reason?: string; tenantName?: string }> => {
    try {
      // Pequeno delay para garantir que a sessão está estabelecida
      await new Promise(resolve => setTimeout(resolve, 100));
      
      // Buscar o perfil do usuário para saber o tenant_id e role
      // Tentar até 3 vezes com pequenos intervalos
      let profile = null;
      let attempts = 0;
      const maxAttempts = 3;
      
      while (!profile && attempts < maxAttempts) {
        const { data, error: profileError } = await supabase
          .from('profiles')
          .select('tenant_id, role')
          .eq('id', userId)
          .maybeSingle();
        
        if (profileError) {
          console.error('Erro ao buscar profile (tentativa ' + (attempts + 1) + '):', profileError);
        }
        
        profile = data;
        attempts++;
        
        if (!profile && attempts < maxAttempts) {
          await new Promise(resolve => setTimeout(resolve, 200));
        }
      }

      console.log('Profile encontrado:', profile);

      // Super admin sempre tem acesso total
      if (profile?.role === 'super_admin') {
        console.log('Usuário é super_admin - acesso liberado');
        return { allowed: true };
      }

      // Se não tem tenant_id, não tem acesso
      if (!profile?.tenant_id) {
        return { allowed: false, reason: 'Usuário não está associado a nenhuma empresa.' };
      }

      // Buscar dados da tenant
      const { data: tenant, error: tenantError } = await supabase
        .from('tenants')
        .select('id, name, is_active, is_blocked, subscription_ends_at, signup_status')
        .eq('id', profile.tenant_id)
        .maybeSingle();

      if (tenantError) throw tenantError;

      if (!tenant) {
        return { allowed: false, reason: 'Empresa não encontrada no sistema.' };
      }

      // Contratação direta ainda sem pagamento: só a tela para concluir o pagamento
      if (['aguardando_pagamento', 'expirado'].includes((tenant as any).signup_status)) {
        return { allowed: false, reason: 'signup_unpaid', tenantName: tenant.name };
      }

      // Verificar se a empresa está inativa
      if (!tenant.is_active) {
        return { 
          allowed: false, 
          reason: `A empresa "${tenant.name}" está desativada. Entre em contato com o suporte para reativar o acesso.` 
        };
      }

      // Verificar se a empresa está bloqueada manualmente
      if (tenant.is_blocked) {
        return { 
          allowed: false, 
          reason: `A empresa "${tenant.name}" foi bloqueada. Entre em contato com o suporte para mais informações.` 
        };
      }

      // Verificar se a assinatura expirou - redirecionar para renovação ao invés de bloquear
      if (tenant.subscription_ends_at) {
        const expirationDate = new Date(tenant.subscription_ends_at);
        const now = new Date();
        
        console.log('[Auth] Verificando assinatura:', {
          tenant: tenant.name,
          expirationDate: expirationDate.toISOString(),
          now: now.toISOString(),
          expired: expirationDate < now
        });
        
        if (expirationDate < now) {
          console.log('[Auth] ASSINATURA EXPIRADA - retornando subscription_expired');
          return { 
            allowed: false, 
            reason: 'subscription_expired',
            tenantName: tenant.name
          };
        }
      }

      return { allowed: true };
    } catch (error) {
      console.error('Erro ao verificar acesso da tenant:', error);
      return { allowed: false, reason: 'Erro ao verificar permissões de acesso.' };
    }
  };

  /** Faz o login e manda a pessoa para a página certa conforme o tipo de conta e a situação da empresa. */
  const handleLogin = async () => {
    setLoading(true);
    setAccessError(null);
    
    try {
      const { data, error } = await signInWithPasswordResilient(email, password);
      if (error) throw error;

      // Verificar se a tenant do usuário tem acesso
      if (data.user) {
        // Afiliado da plataforma: não tem empresa, vai direto para o painel dele
        const { data: roleRow } = await supabase.from('profiles').select('role').eq('id', data.user.id).maybeSingle();
        if ((roleRow as any)?.role === 'affiliate') {
          navigate('/afiliado', { replace: true });
          return;
        }

        const accessCheck = await checkTenantAccess(data.user.id);
        console.log('[Auth] Resultado da verificação:', accessCheck);
        
        if (!accessCheck.allowed) {
          if (accessCheck.reason === 'signup_unpaid') {
            navigate('/contratacao/pagamento', { replace: true });
            return;
          }
          // Se assinatura expirou, redirecionar para página de renovação
          if (accessCheck.reason === 'subscription_expired') {
            // Verificar escopo para escolher página de renovação correta
            const { data: profScope } = await supabase
              .from('profiles')
              .select('access_scope')
              .eq('id', data.user.id)
              .maybeSingle();
            const target = (profScope as any)?.access_scope === 'fluxo_envio'
              ? '/fluxo-envio/pagamento'
              : '/renovar-assinatura';
            console.log('[Auth] Redirecionando para', target);
            toast({
              title: "Assinatura Expirada",
              description: "Você será redirecionado para renovar seu plano."
            });
            // NÃO fazer logout - manter o usuário logado para a página de renovação
            navigate(target, { replace: true });
            return;
          }

          
          // Outros casos: fazer logout
          await supabase.auth.signOut();
          setAccessError(accessCheck.reason || 'Acesso negado.');
          return;
        }

        // Se o usuário tem escopo restrito ao Fluxo de Envio, redirecionar
        const { data: prof } = await supabase
          .from('profiles')
          .select('access_scope')
          .eq('id', data.user.id)
          .maybeSingle();
        if ((prof as any)?.access_scope === 'fluxo_envio') {
          toast({ title: 'Bem-vindo!', description: 'Login realizado.' });
          navigate('/fluxo-envio/app', { replace: true });
          return;
        }
      }

      toast({ title: "Bem-vindo!", description: "Login realizado com sucesso." });
      navigate(from, { replace: true });
    // Erros do login: senha errada, falha de conexão ou outro erro
    } catch (err: any) {
      console.error('[Auth] Erro no login', err);

      if (isInvalidCredentialsError(err)) {
        toast({ title: 'Credenciais inválidas', description: 'Verifique seu e-mail e senha. Use "Esqueci minha senha" para redefinir.', variant: 'destructive' });
        return;
      }

      if (isNetworkAuthError(err)) {
        toast({
          title: 'Falha de conexão no login',
          description: 'Não foi possível alcançar o servidor de autenticação. O sistema tentou o fallback automático; tente novamente.',
          variant: 'destructive',
        });
        return;
      }

      toast({ title: 'Erro ao entrar', description: err.message || 'Verifique suas credenciais.', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  /** Cria uma conta nova (Supabase Auth) e volta para o modo "Entrar". */
  const handleSignup = async () => {
    setLoading(true);
    try {
      const redirectUrl = `${window.location.origin}/`;
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: redirectUrl },
      });
      if (error) throw error;
      toast({ title: "Cadastro realizado!", description: "Você já pode fazer login com suas credenciais." });
      setMode("login");
    } catch (err: any) {
      toast({ title: "Erro no cadastro", description: err.message || "Tente novamente mais tarde.", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  /** Envia o e-mail de redefinição de senha (o link abre /reset-password). */
  // Use Supabase's built-in password reset flow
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

  // ===== Seção: tela =====
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <main className="w-full max-w-md p-4">
        {/* Logo */}
        <div className="flex justify-center mb-6">
          <img src={cartzyLogo} alt="Cartzy" className="h-20 w-auto" />
        </div>

        {/* Mensagem de erro de acesso */}
        {accessError && (
          <Alert variant="destructive" className="mb-4">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Acesso Bloqueado</AlertTitle>
            <AlertDescription className="mt-2">
              <p className="mb-3">{accessError}</p>
              <div className="flex flex-col gap-1 text-sm">
                {/* ATENÇÃO: telefone (11) 99999-9999 e e-mail suporte@orderzap.com.br parecem dados de exemplo/antigos */}
                <div className="flex items-center gap-2">
                  <Phone className="h-3 w-3" />
                  <span>Suporte: (11) 99999-9999</span>
                </div>
                <div className="flex items-center gap-2">
                  <Mail className="h-3 w-3" />
                  <span>suporte@orderzap.com.br</span>
                </div>
              </div>
            </AlertDescription>
          </Alert>
        )}

        {/* Cartão com o formulário de e-mail e senha */}
        <Card>
          <CardHeader>
            <CardTitle className="text-center">
              {mode === "login" ? "Entrar" : "Criar conta"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">E-mail</Label>
              <Input 
                id="email" 
                type="email" 
                value={email} 
                onChange={(e) => {
                  setEmail(e.target.value);
                  setAccessError(null);
                }} 
                placeholder="seu@email.com" 
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Senha</Label>
              <Input 
                id="password" 
                type="password" 
                value={password} 
                onChange={(e) => {
                  setPassword(e.target.value);
                  setAccessError(null);
                }} 
                placeholder="••••••••" 
              />
            </div>

            {/* Botões: Entrar + "Esqueci minha senha" ou Criar conta */}
            {mode === "login" ? (
              <>
                <Button className="w-full" onClick={handleLogin} disabled={loading}>
                  {loading ? "Entrando..." : "Entrar"}
                </Button>
                <div className="text-center">
                  <button
                    type="button"
                    onClick={handlePasswordReset}
                    className="text-xs underline text-muted-foreground mt-2"
                    disabled={loading}
                  >
                    Esqueci minha senha
                  </button>
                </div>
              </>
            ) : (
              <Button className="w-full" onClick={handleSignup} disabled={loading}>
                {loading ? "Criando..." : "Criar conta"}
              </Button>
            )}

            {/* Alternar entre entrar e criar conta */}
            <div className="text-center text-sm text-muted-foreground">
              {mode === "login" ? (
                <>
                  Não tem conta? {" "}
                  <button className="underline" onClick={() => setMode("signup")}>Cadastre-se</button>
                </>
              ) : (
                <>
                  Já tem conta? {" "}
                  <button className="underline" onClick={() => setMode("login")}>Entrar</button>
                </>
              )}
            </div>

            <div className="text-center">
              <Link to="/" className="text-sm underline">Voltar ao início</Link>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
