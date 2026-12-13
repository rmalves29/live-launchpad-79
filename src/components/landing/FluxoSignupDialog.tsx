/**
 * Janela de cadastro/login do produto "Fluxo de Envio" (aberta pela landing page pages/LandingFluxoEnvio.tsx).
 * - Cadastro: chama a Edge Function `landing-fluxo-signup` (cria a conta), depois faz login com a senha.
 * - Login: usa signInWithPasswordResilient (lib/auth-password).
 * - Depois de entrar, leva para /fluxo-envio/app.
 */
import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useNavigate } from 'react-router-dom';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { Loader2 } from 'lucide-react';
import { signInWithPasswordResilient } from '@/lib/auth-password';

/** Propriedades: aberto/fechado, callback para fechar e modo inicial (cadastro ou login). */
interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initialMode?: 'signup' | 'login';
}

/** Diálogo com nome, negócio, e-mail e senha; alterna entre "criar conta" e "entrar". */
export default function FluxoSignupDialog({ open, onOpenChange, initialMode = 'signup' }: Props) {
  // ===== Seção: Estado do formulário =====
  const { toast } = useToast();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'signup' | 'login'>(initialMode);
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  /** Fecha o diálogo e navega para o app do Fluxo de Envio (com recarga forçada se o roteador não trocar de página). */
  const redirectToFluxoApp = async () => {
    const target = `${window.location.origin}/fluxo-envio/app`;

    // Garante que a sessão foi persistida no storage antes de trocar de rota.
    await supabase.auth.getSession().catch(() => null);

    onOpenChange(false);
    navigate('/fluxo-envio/app', { replace: true });

    // Fallback forte para produção/mobile caso o router não processe a navegação
    // imediatamente após o login.
    window.setTimeout(() => {
      if (window.location.pathname !== '/fluxo-envio/app') {
        window.location.replace(target);
      }
    }, 150);
  };

  // Ao abrir, volta para o modo pedido por quem abriu
  useEffect(() => {
    if (open) setMode(initialMode);
  }, [open, initialMode]);

  /** Traduz mensagens de erro do Supabase (inglês) para português. */
  const translateError = (msg: string): string => {
    const m = (msg || '').toLowerCase();
    if (m.includes('already been registered') || m.includes('already registered') || m.includes('user already') || m.includes('já') && m.includes('cadastrad')) {
      return 'Este e-mail já está cadastrado. Faça login abaixo.';
    }
    if (m.includes('invalid login') || m.includes('invalid_credentials')) {
      return 'E-mail ou senha incorretos.';
    }
    if (m.includes('email') && m.includes('invalid')) return 'E-mail inválido.';
    if (m.includes('password')) return 'Senha inválida (mínimo 6 caracteres).';
    return msg || 'Tente novamente.';
  };

  /** Envia o formulário: no cadastro cria a conta pela Edge Function e entra; no login só entra. */
  const handleSubmit = async () => {
    setLoading(true);
    try {
      if (mode === 'signup') {
        // Cadastro: cria conta pelo servidor
        const { data, error } = await supabase.functions.invoke('landing-fluxo-signup', {
          body: { email, password, name, company },
        });
        if (error) throw error;
        // Se o e-mail já existe, troca para o modo login em vez de mostrar erro
        if (!data?.success) {
          const errMsg = data?.error || 'Falha ao criar conta.';
          const isDuplicate = /already been registered|already registered|user already|já.*cadastrad/i.test(errMsg);
          if (isDuplicate) {
            toast({
              title: 'E-mail já cadastrado',
              description: 'Alternamos para o login. Informe sua senha para entrar.',
            });
            setMode('login');
            return;
          }
          throw new Error(errMsg);
        }
        // Conta criada: entra com a mesma senha
        const { error: signInErr } = await supabase.auth.signInWithPassword({ email, password });
        if (signInErr) throw signInErr;
        toast({ title: 'Conta criada!', description: 'Bem-vindo ao Fluxo de Envio.' });
        await redirectToFluxoApp();
      } else {
        // Login normal
        const { error } = await signInWithPasswordResilient(email, password);
        if (error) throw error;
        toast({ title: 'Bem-vindo de volta!' });
        await redirectToFluxoApp();
      }
    } catch (e: any) {
      toast({ title: 'Erro', description: translateError(e.message), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  // ===== Seção: Tela =====
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === 'signup' ? 'Criar sua conta grátis' : 'Entrar no Fluxo de Envio'}</DialogTitle>
          <DialogDescription>
            {mode === 'signup'
              ? 'Teste 3 dias sem cartão. Acesso ao painel do Fluxo de Envio.'
              : 'Acesse sua conta do Fluxo de Envio.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* Campos só do cadastro: nome e nome do negócio */}
          {mode === 'signup' && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="fx-name">Seu nome</Label>
                <Input id="fx-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Como te chamam" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fx-company">Nome do negócio</Label>
                <Input id="fx-company" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Ex: Loja da Mari" />
              </div>
            </>
          )}
          {/* E-mail e senha */}
          <div className="space-y-1.5">
            <Label htmlFor="fx-email">E-mail</Label>
            <Input id="fx-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fx-pass">Senha</Label>
            <Input id="fx-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mín. 6 caracteres" />
          </div>

          <Button className="w-full" onClick={handleSubmit} disabled={loading}>
            {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {mode === 'signup' ? 'Criar conta e entrar' : 'Entrar'}
          </Button>

          {/* Link para alternar entre cadastro e login */}
          <button
            type="button"
            className="w-full text-xs text-muted-foreground underline text-center"
            onClick={() => setMode(mode === 'signup' ? 'login' : 'signup')}
          >
            {mode === 'signup' ? 'Já tenho conta — entrar' : 'Não tenho conta — criar agora'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
