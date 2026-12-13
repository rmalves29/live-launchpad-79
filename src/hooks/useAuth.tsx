/**
 * Login do Cartzy: AuthProvider (envolve o app em App.tsx) + hook useAuth() para as telas.
 * - Guarda o usuário e a sessão do Supabase Auth e carrega o perfil da tabela `profiles` (papel, loja, escopo).
 * - Papéis: super_admin, tenant_admin, staff, affiliate. isSuperAdmin = profile.role === 'super_admin'.
 * - Só reage a login (SIGNED_IN) e logout (SIGNED_OUT) explícitos; renovação de token não recarrega nada
 *   (a não ser que a sessão inicial tenha falhado e chegue depois).
 * - No logout limpa a loja escolhida pelo super admin ('previewTenantId') e o filtro do supabaseTenant.
 */
import { createContext, useContext, useEffect, useState, ReactNode, useRef } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { supabaseTenant } from '@/lib/supabase-tenant';

/** Perfil do usuário (linha da tabela `profiles`). */
interface UserProfile {
  id: string;
  email: string | null;
  role: 'super_admin' | 'tenant_admin' | 'staff' | 'affiliate';
  tenant_id: string | null;
  access_scope?: 'full' | 'fluxo_envio' | string | null;
  full_name?: string | null; // não existe em profiles hoje: o topo cai no nome da loja
  created_at: string;
  updated_at: string;
}

/** O que useAuth() entrega para as telas. */
interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: UserProfile | null;
  isLoading: boolean;
  isSuperAdmin: boolean;
  signIn: (email: string, password: string) => Promise<{ error: any }>;
  signUp: (email: string, password: string) => Promise<{ error: any }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Cache global para profile - persiste entre re-renders
let profileCache: UserProfile | null = null;

/** Provedor de login: descobre a sessão atual, escuta login/logout e carrega o perfil. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(profileCache);
  const [isLoading, setIsLoading] = useState(true);
  
  // Refs para evitar operações duplicadas
  const isInitialized = useRef(false);
  const loadingProfile = useRef(false);
  const currentUserId = useRef<string | null>(null);

  const isSuperAdmin = profile?.role === 'super_admin';

  // ===== Seção: Sessão inicial e escuta de login/logout =====
  useEffect(() => {
    let isMounted = true;
    // Segurança: se em 4 s não houver usuário, para de mostrar "carregando"
    const loadingFallback = window.setTimeout(() => {
      if (isMounted && !currentUserId.current) {
        setIsLoading(false);
      }
    }, 4000);
    
    // ATENÇÃO: com StrictMode (só em desenvolvimento) o efeito roda 2 vezes; a 2ª sai aqui sem registrar o ouvinte de login, pois a 1ª já foi desmontada. Em produção não acontece.
    // Evitar inicialização dupla
    if (isInitialized.current) return;
    isInitialized.current = true;
    
    // Get initial session - only once
    supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (!isMounted) return;
      
      // Se houve erro de refresh token, não fazer logout - manter estado atual
      if (error) {
        console.warn('Session error (ignoring):', error.message);
        setIsLoading(false);
        return;
      }
      
      setSession(session);
      setUser(session?.user ?? null);
      currentUserId.current = session?.user?.id ?? null;
      
      if (session?.user) {
        // Se já temos profile em cache para este user, usar
        if (profileCache && profileCache.id === session.user.id) {
          setProfile(profileCache);
          setIsLoading(false);
        } else {
          loadProfile(session.user.id);
        }
      } else {
        setIsLoading(false);
      }
    });

    // Listen for auth changes - only respond to explicit user actions
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, newSession) => {
        if (!isMounted) return;
        
        // Ignorar eventos automáticos quando já há sessão carregada, mas recuperar a sessão
        // se o carregamento inicial falhou e o refresh chegou depois.
        if (event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION' || event === 'USER_UPDATED') {
          if (!currentUserId.current && newSession?.user) {
            setSession(newSession);
            setUser(newSession.user);
            currentUserId.current = newSession.user.id;

            if (profileCache && profileCache.id === newSession.user.id) {
              setProfile(profileCache);
              setIsLoading(false);
            } else {
              setTimeout(() => {
                if (isMounted) loadProfile(newSession.user.id);
              }, 0);
            }
          }
          return;
        }
        
        // Só responder a login/logout explícitos
        if (event === 'SIGNED_IN') {
          setSession(newSession);
          setUser(newSession?.user ?? null);
          currentUserId.current = newSession?.user?.id ?? null;
          if (newSession?.user) {
            // Se já temos profile em cache para este user, usar
            if (profileCache && profileCache.id === newSession.user.id) {
              setProfile(profileCache);
            } else {
              setTimeout(() => {
                if (isMounted) loadProfile(newSession.user.id);
              }, 0);
            }
          }
        } else if (event === 'SIGNED_OUT') {
          // Limpar tudo ao fazer logout
          localStorage.removeItem('previewTenantId');
          supabaseTenant.setTenantId(null);
          profileCache = null;
          setSession(null);
          setUser(null);
          currentUserId.current = null;
          setProfile(null);
          setIsLoading(false);
        }
      }
    );

    return () => {
      isMounted = false;
      window.clearTimeout(loadingFallback);
      subscription.unsubscribe();
    };
  }, []);

  // ===== Seção: Perfil e ações de login =====
  /** Busca o perfil do usuário em `profiles` e guarda no cache global (evita duas buscas ao mesmo tempo). */
  const loadProfile = async (userId: string) => {
    // Evitar carregamentos simultâneos
    if (loadingProfile.current) return;
    loadingProfile.current = true;
    
    try {
      const { data: profileData, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();

      if (error) throw error;
      
      // Atualizar cache global
      profileCache = profileData;
      setProfile(profileData);
    } catch (error) {
      console.error('Error loading profile:', error);
    } finally {
      loadingProfile.current = false;
      setIsLoading(false);
    }
  };

  /** Entra com e-mail e senha; devolve { error }. */
  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password
    });
    return { error };
  };

  /** Cria conta com e-mail e senha (o link de confirmação volta para a página inicial); devolve { error }. */
  const signUp = async (email: string, password: string) => {
    const redirectUrl = `${window.location.origin}/`;
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: redirectUrl
      }
    });
    return { error };
  };

  /** Sai da conta (limpa a loja de preview e o cache do perfil). */
  const signOut = async () => {
    // Limpar localStorage de preview tenant para segurança
    localStorage.removeItem('previewTenantId');
    profileCache = null;
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
  };

  const value = {
    user,
    session,
    profile,
    isLoading,
    isSuperAdmin,
    signIn,
    signUp,
    signOut
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Hook para ler o login atual; dá erro se usado fora do AuthProvider. */
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};