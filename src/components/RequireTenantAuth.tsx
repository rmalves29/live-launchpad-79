/**
 * RequireTenantAuth — porteiro das telas internas da loja (usado em quase todas as rotas do App.tsx).
 * Regras, em ordem:
 *   1. Sem login -> /auth.  2. Contratação não paga -> /contratacao/pagamento.
 *   3. Usuário só do Fluxo de Envio -> /fluxo-envio/app.  4. Super admin entra em qualquer empresa.
 *   5. Usuário comum precisa ter empresa no perfil e ela tem que ser a empresa carregada (senão -> /auth).
 *   6. Assinatura vencida (tenants.subscription_ends_at no passado) -> /renovar-assinatura.
 * Também liga o tempo limite de sessão (useSessionTimeout) e mostra o banner de onboarding (SignupGate).
 * Depois do primeiro carregamento com sucesso, nunca mais mostra a tela de "carregando" (evita piscar).
 */
import { ReactNode, useEffect, useState, useRef } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useTenantContext } from "@/contexts/TenantContext";
import { useSessionTimeout } from "@/hooks/useSessionTimeout";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useSignupStatus, OnboardingBanner } from "@/components/SignupGate";

/** Recebe a página protegida (children). */
interface RequireTenantAuthProps {
  children: ReactNode;
}

// ===== Seção: Cache e marcadores globais (valem para a aba inteira) =====
// Cache global para status de assinatura - evita verificação repetida
const subscriptionCache = new Map<string, { expired: boolean; checkedAt: number }>();
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutos

// Flag global para saber se já carregamos uma vez
// ATENÇÃO: esta marca é global do módulo e não volta a false ao sair/trocar de conta; depois do primeiro acesso a tela de carregamento não aparece mais.
let hasInitiallyLoaded = false;

/** Componente porteiro: devolve carregamento, redirecionamento ou a página (com banner de onboarding). */
export default function RequireTenantAuth({ children }: RequireTenantAuthProps) {
  const { user, profile, isLoading: authLoading } = useAuth();
  const { tenant, loading: tenantLoading, tenantId } = useTenantContext();
  const [subscriptionExpired, setSubscriptionExpired] = useState<boolean | null>(null);
  const [checkingSubscription, setCheckingSubscription] = useState(false);
  const lastCheckedTenantId = useRef<string | null>(null);
  const hasRenderedOnce = useRef(false);
  
  // Ativar timeout de sessão apenas quando logado
  useSessionTimeout();
  // Contratação direta sem pagamento: só a tela de pagamento
  const signup = useSignupStatus(profile?.role === 'super_admin' ? null : profile?.tenant_id ?? null);

  // ===== Seção: Verificação da assinatura =====
  // Verificar status da assinatura quando o tenant carregar
  useEffect(() => {
    const checkSubscription = async () => {
      if (!tenant?.id || !profile || profile.role === 'super_admin') {
        setSubscriptionExpired(false);
        return;
      }

      // Verificar cache primeiro
      const cached = subscriptionCache.get(tenant.id);
      const now = Date.now();
      if (cached && (now - cached.checkedAt) < CACHE_DURATION) {
        setSubscriptionExpired(cached.expired);
        return;
      }

      // Se já verificamos este tenant recentemente, não verificar de novo
      if (lastCheckedTenantId.current === tenant.id && subscriptionExpired !== null) {
        return;
      }

      // NÃO setar checkingSubscription se já renderizamos uma vez
      if (!hasRenderedOnce.current) {
        setCheckingSubscription(true);
      }
      
      try {
        const { data: tenantData } = await supabase
          .from("tenants")
          .select("is_active, is_blocked, subscription_ends_at")
          .eq("id", tenant.id)
          .single();

        if (tenantData) {
          let expired = false;
          if (tenantData.subscription_ends_at) {
            const expirationDate = new Date(tenantData.subscription_ends_at);
            expired = expirationDate < new Date();
          }
          
          subscriptionCache.set(tenant.id, { expired, checkedAt: now });
          lastCheckedTenantId.current = tenant.id;
          setSubscriptionExpired(expired);
        } else {
          setSubscriptionExpired(false);
        }
      } catch (error) {
        console.error('[RequireTenantAuth] Erro ao verificar assinatura:', error);
        setSubscriptionExpired(false);
      } finally {
        setCheckingSubscription(false);
      }
    };

    checkSubscription();
  }, [tenant?.id, profile?.role]);

  // ===== Seção: Decisão de acesso =====
  // Se já carregamos uma vez com sucesso, NUNCA mostrar loading de novo
  const isFirstLoad = !hasInitiallyLoaded && (authLoading || tenantLoading || checkingSubscription);
  
  // Se ainda é o primeiro carregamento, mostrar loading
  if (isFirstLoad) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  // Se não há usuário logado, redireciona para login
  if (!user) {
    return <Navigate to="/auth" replace />;
  }

  if (signup && ['aguardando_pagamento', 'expirado'].includes(signup.signup_status || '')) {
    return <Navigate to="/contratacao/pagamento" replace />;
  }

  // Usuários com escopo restrito só podem acessar /fluxo-envio/app
  if ((profile as any)?.access_scope === 'fluxo_envio' && profile?.role !== 'super_admin') {
    return <Navigate to="/fluxo-envio/app" replace />;
  }

  // Se não tem profile carregado ainda (primeiro load apenas)
  if (!profile && !hasInitiallyLoaded) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  // Super admin pode acessar qualquer tenant
  if (profile?.role === 'super_admin') {
    if (!tenant || !tenantId) {
      if (!hasInitiallyLoaded) {
        return (
          <div className="min-h-screen flex items-center justify-center">
            <div className="text-center">
              <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto mb-4" />
              <p className="text-muted-foreground">Carregando empresa...</p>
            </div>
          </div>
        );
      }
    }
    // Marcar como carregado com sucesso
    hasInitiallyLoaded = true;
    hasRenderedOnce.current = true;
    return <>{children}</>;
  }

  // Usuário normal - DEVE ter tenant do seu profile
  if (!profile?.tenant_id) {
    return <Navigate to="/auth" replace />;
  }

  // Aguardar tenant carregar (primeiro load apenas)
  if ((!tenant || !tenantId) && !hasInitiallyLoaded) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto mb-4" />
          <p className="text-muted-foreground">Carregando empresa...</p>
        </div>
      </div>
    );
  }

  // VERIFICAÇÃO CRÍTICA: O tenant carregado DEVE ser o mesmo do profile
  if (tenant && tenant.id !== profile?.tenant_id) {
    localStorage.removeItem('previewTenantId');
    return <Navigate to="/auth" replace />;
  }

  // VERIFICAÇÃO DE ASSINATURA: Aguardar verificação antes de liberar acesso
  if (subscriptionExpired === null && tenant?.id) {
    // Ainda verificando assinatura - só mostrar loading no primeiro carregamento
    if (!hasInitiallyLoaded) {
      return (
        <div className="min-h-screen flex items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      );
    }
    // ATENÇÃO: o comentário abaixo diz "não liberar até verificar", mas sem cache válido o código segue e libera a página antes da verificação terminar.
    // Se já carregou antes, não mostrar loading mas também não liberar até verificar
    // Usar o cache se disponível
    const cached = subscriptionCache.get(tenant.id);
    if (cached && (Date.now() - cached.checkedAt) < CACHE_DURATION) {
      if (cached.expired) {
        return <Navigate to="/renovar-assinatura" replace />;
      }
    }
  }

  // Se verificação concluiu e assinatura está expirada
  if (subscriptionExpired === true) {
    return <Navigate to="/renovar-assinatura" replace />;
  }

  // Marcar como carregado com sucesso
  hasInitiallyLoaded = true;
  hasRenderedOnce.current = true;
  
  return <><OnboardingBanner status={signup} />{children}</>;
}