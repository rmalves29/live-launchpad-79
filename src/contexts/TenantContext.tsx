/**
 * Contexto da EMPRESA (loja/tenant) atual do usuário logado. Envolve o app inteiro em App.tsx (depois do login).
 * - Usuário normal: carrega só a loja do seu perfil (profile.tenant_id) pela função do banco `get_tenant_by_id`.
 * - Super admin: usa a loja escolhida no seletor (localStorage 'previewTenantId'); sem escolha, pega a primeira
 *   loja ativa pela função `list_active_tenants_basic`.
 * - Ao definir a loja, avisa o supabaseTenant (lib/supabase-tenant), que passa a filtrar as consultas por ela.
 * - Guarda as lojas já carregadas num cache em memória para não buscar de novo ao trocar de aba.
 * Telas leem os dados por useTenantContext() (ou pelo hook useTenant).
 */
import { createContext, useContext, ReactNode, useEffect, useState, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { supabaseTenant } from '@/lib/supabase-tenant';

/** Dados da loja que o app usa (inclui chaves de menus/recursos ligados). */
interface Tenant {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  enable_live?: boolean;
  enable_loja_live?: boolean;
  enable_sendflow?: boolean;
  menu_flags?: Record<string, boolean> | null;
  max_whatsapp_groups?: number | null;
}

/** O que o contexto entrega: loja, carregando, erro, id/slug e se o usuário é super admin (isMainSite). */
interface TenantContextType {
  tenant: Tenant | null;
  loading: boolean;
  error: string | null;
  isValidSubdomain: boolean;
  tenantId: string | null;
  tenantSlug: string | null;
  isMainSite: boolean;
}

export const TenantContext = createContext<TenantContextType | undefined>(undefined);

interface TenantProviderProps {
  children: ReactNode;
}

/** Chave do localStorage com a loja que o super admin está visualizando. */
const PREVIEW_TENANT_KEY = 'previewTenantId';

// Cache global para evitar re-fetch ao trocar de aba
const tenantCache = new Map<string, Tenant>();

/** Provedor que descobre e mantém a loja atual. */
export const TenantProvider = ({ children }: TenantProviderProps) => {
  const { user, profile, isLoading: authLoading } = useAuth();
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  // Refs para evitar re-fetch desnecessário
  const lastUserId = useRef<string | null>(null);
  const lastTenantId = useRef<string | null>(null);
  const isInitialized = useRef(false);

  // ===== Seção: Carregar a loja conforme o usuário =====
  useEffect(() => {
    async function loadTenant() {
      // Aguarda auth carregar
      if (authLoading) {
        return;
      }

      // Se não tem profile ou user, não está logado
      if (!profile || !user) {
        // Só limpa se realmente deslogou (tinha user antes)
        if (lastUserId.current && !user) {
          setTenant(null);
          supabaseTenant.setTenantId(null);
          lastUserId.current = null;
          lastTenantId.current = null;
        }
        setLoading(false);
        return;
      }

      // OTIMIZAÇÃO: Se já temos o tenant correto carregado, não recarrega
      const targetTenantId = profile.role === 'super_admin' 
        ? localStorage.getItem(PREVIEW_TENANT_KEY) || null
        : profile.tenant_id;

      if (
        isInitialized.current &&
        lastUserId.current === user.id &&
        lastTenantId.current === targetTenantId &&
        tenant
      ) {
        // Já temos o tenant correto, não precisa recarregar
        setLoading(false);
        return;
      }

      // =========================================
      // USUÁRIO NORMAL - DEVE VER APENAS SUA TENANT
      // =========================================
      if (profile.role !== 'super_admin') {
        localStorage.removeItem(PREVIEW_TENANT_KEY);

        if (!profile.tenant_id) {
          setError('Usuário não está associado a nenhuma empresa');
          setTenant(null);
          supabaseTenant.setTenantId(null);
          setLoading(false);
          return;
        }

        // Verificar cache primeiro
        const cachedTenant = tenantCache.get(profile.tenant_id);
        if (cachedTenant) {
          console.log('✅ [TenantContext] Usando tenant do cache:', cachedTenant.name);
          setTenant(cachedTenant);
          supabaseTenant.setTenantId(cachedTenant.id);
          lastUserId.current = user.id;
          lastTenantId.current = profile.tenant_id;
          isInitialized.current = true;
          setLoading(false);
          return;
        }

        try {
          console.log('🔐 [TenantContext] Carregando tenant para usuário normal:', user.id);
          
          const { data, error: fetchError } = await supabase
            .rpc('get_tenant_by_id', { tenant_id_param: profile.tenant_id })
            .maybeSingle();

          if (fetchError || !data) {
            setError('Empresa não encontrada ou inativa');
            setTenant(null);
            supabaseTenant.setTenantId(null);
          } else {
            console.log('✅ [TenantContext] Tenant carregado:', data.name);
            tenantCache.set(data.id, data as Tenant);
            setTenant(data as Tenant);
            supabaseTenant.setTenantId(data.id);
            lastUserId.current = user.id;
            lastTenantId.current = data.id;
            isInitialized.current = true;
          }
        } catch (err) {
          console.error('Erro ao carregar tenant:', err);
          setError('Erro ao carregar dados da empresa');
          supabaseTenant.setTenantId(null);
        } finally {
          setLoading(false);
        }
        return;
      }

      // =========================================
      // SUPER ADMIN - pode usar preview tenant
      // =========================================
      const previewTenantId = localStorage.getItem(PREVIEW_TENANT_KEY);
      
      if (previewTenantId) {
        // Verificar cache primeiro
        const cachedTenant = tenantCache.get(previewTenantId);
        if (cachedTenant) {
          console.log('👁️ [TenantContext] Super admin usando tenant do cache:', cachedTenant.name);
          setTenant(cachedTenant);
          supabaseTenant.setTenantId(cachedTenant.id);
          lastUserId.current = user.id;
          lastTenantId.current = previewTenantId;
          isInitialized.current = true;
          setLoading(false);
          return;
        }

        try {
          const { data, error: fetchError } = await supabase
            .rpc('get_tenant_by_id', { tenant_id_param: previewTenantId })
            .maybeSingle();

          if (!fetchError && data) {
            console.log('👁️ [TenantContext] Super admin usando preview tenant:', data.name);
            tenantCache.set(data.id, data as Tenant);
            setTenant(data as Tenant);
            supabaseTenant.setTenantId(data.id);
            lastUserId.current = user.id;
            lastTenantId.current = data.id;
            isInitialized.current = true;
            setLoading(false);
            return;
          }
          localStorage.removeItem(PREVIEW_TENANT_KEY);
        } catch (err) {
          console.error('Erro ao carregar preview tenant:', err);
        }
      }
      
      // Super admin sem preview - carrega primeiro tenant disponível
      const { data: tenants } = await supabase.rpc('list_active_tenants_basic');
      if (tenants && tenants.length > 0) {
        const firstTenant = tenants[0];
        localStorage.setItem(PREVIEW_TENANT_KEY, firstTenant.id);
        tenantCache.set(firstTenant.id, firstTenant as Tenant);
        console.log('👁️ [TenantContext] Super admin carregou primeiro tenant:', firstTenant.name);
        setTenant(firstTenant as Tenant);
        supabaseTenant.setTenantId(firstTenant.id);
        lastUserId.current = user.id;
        lastTenantId.current = firstTenant.id;
        isInitialized.current = true;
      }
      setLoading(false);
    }

    loadTenant();
  }, [user?.id, profile?.tenant_id, profile?.role, authLoading]);

  // ===== Seção: Valor entregue às telas =====
  const tenantId = tenant?.id || null;
  const tenantSlug = tenant?.slug || null;

  const value: TenantContextType = {
    tenant,
    loading: loading || authLoading,
    error,
    isValidSubdomain: !!tenant || profile?.role === 'super_admin',
    tenantId,
    tenantSlug,
    isMainSite: profile?.role === 'super_admin',
  };

  return (
    <TenantContext.Provider value={value}>
      {children}
    </TenantContext.Provider>
  );
};

/** Hook para ler a loja atual; dá erro se usado fora do TenantProvider. */
export const useTenantContext = (): TenantContextType => {
  const context = useContext(TenantContext);
  if (context === undefined) {
    throw new Error('useTenantContext deve ser usado dentro de um TenantProvider');
  }
  return context;
};