/**
 * TenantLoader — prepara o cliente Supabase "por loja" (supabaseTenant) com a loja (tenant) atual.
 * Quem usa: src/App.tsx, envolvendo o app inteiro logo abaixo do TenantProvider.
 * Não bloqueia a tela: sempre renderiza os filhos (as rotas privadas cuidam do próprio carregamento).
 */
import { ReactNode, useContext, useEffect, useRef } from 'react';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { Card, CardContent } from '@/components/ui/card';
import { Building2 } from 'lucide-react';
import { TenantContext } from '@/contexts/TenantContext';

/** Props: só recebe o conteúdo (o app) que vai ser mostrado. */
interface TenantLoaderProps {
  children: ReactNode;
}

// Flag global - uma vez carregado, nunca mais mostra loading
let hasEverLoaded = false;

/**
 * Componente que carrega os dados do tenant e configura o cliente Supabase
 * Deve envolver toda a aplicação após o TenantProvider
 */
export const TenantLoader = ({ children }: TenantLoaderProps) => {
  const contextValue = useContext(TenantContext);
  const hasRendered = useRef(false);
  
  // Configurar o cliente Supabase com o tenant atual
  useEffect(() => {
    if (contextValue?.tenantId) {
      supabaseTenant.setTenantId(contextValue.tenantId);
    }
  }, [contextValue?.tenantId]);

  // ATENÇÃO: hasEverLoaded e hasRendered não mudam o resultado — todos os caminhos abaixo renderizam os filhos (código que sobrou de uma versão antiga com tela de carregamento).
  // Se já renderizamos uma vez com sucesso, NUNCA mostrar loading de novo
  if (hasEverLoaded) {
    return <>{children}</>;
  }

  // Se contexto ainda não montou, deixa renderizar (rotas públicas funcionam sem tenant)
  if (!contextValue) {
    return <>{children}</>;
  }

  // NUNCA bloquear o app inteiro com loading screen.
  // Rotas privadas usam RequireAuth/RequireTenantAuth, que tratam o loading individualmente.
  // Rotas públicas (landing, /t/:slug, políticas) precisam renderizar imediatamente.
  hasEverLoaded = true;
  hasRendered.current = true;

  return <>{children}</>;
};