/**
 * Hook useSessionTimeout: desloga o usuário depois de um longo tempo sem mexer no sistema (clique, tecla ou toque).
 * Chamado em components/RequireTenantAuth.tsx (telas internas). Guarda o horário da última atividade em
 * localStorage 'lastActivity'. Não desloga se houver envio ativo (isSendingActive, de useSendingActivity).
 */
import { useEffect, useRef, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { isSendingActive } from '@/hooks/useSendingActivity';

/** Tempo de inatividade até deslogar. */
// ATENÇÃO: setTimeout só aceita até ~24,8 dias; 365 dias "dá a volta" no navegador e o aviso dispara bem antes (cerca de 17 dias). A checagem ao abrir o app usa os 365 dias certos.
const TIMEOUT_DURATION = 365 * 24 * 60 * 60 * 1000; // 365 dias

/** Liga o controle de inatividade (uma vez só por montagem). */
export const useSessionTimeout = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInitialized = useRef(false);

  /** Tempo esgotado: se houver envio ativo, espera de novo; senão sai da conta, avisa e vai para /auth. */
  const handleSessionExpired = useCallback(async () => {
    // NÃO deslogar se houver envio ativo
    if (isSendingActive()) {
      console.log('⏸️ Sessão timeout ignorado - envio ativo em andamento');
      // Reagendar o timeout
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      timeoutRef.current = setTimeout(handleSessionExpired, TIMEOUT_DURATION);
      return;
    }

    await supabase.auth.signOut();
    localStorage.removeItem('lastActivity');
    toast({
      title: "Sessão expirada",
      description: "Você foi desconectado por inatividade.",
      variant: "destructive"
    });
    navigate('/auth', { replace: true });
  }, [navigate, toast]);

  /** Registra atividade agora e reinicia a contagem. */
  const resetTimeout = useCallback(() => {
    localStorage.setItem('lastActivity', Date.now().toString());
    
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    timeoutRef.current = setTimeout(handleSessionExpired, TIMEOUT_DURATION);
  }, [handleSessionExpired]);

  useEffect(() => {
    // Só inicializa uma vez
    if (isInitialized.current) return;
    isInitialized.current = true;

    // Ao abrir: se a última atividade foi há mais tempo que o limite, sai da conta sem aviso
    // Verificar se sessão expirou (só na inicialização)
    const lastActivity = localStorage.getItem('lastActivity');
    if (lastActivity) {
      const timeSinceLastActivity = Date.now() - parseInt(lastActivity);
      if (timeSinceLastActivity > TIMEOUT_DURATION) {
        // Sessão expirou silenciosamente
        supabase.auth.signOut();
        localStorage.removeItem('lastActivity');
        return;
      }
    }
    
    // Iniciar timeout
    resetTimeout();

    // Eventos que resetam o timeout - apenas interações diretas
    const events = ['mousedown', 'keypress', 'touchstart'];
    
    const handleActivity = () => {
      resetTimeout();
    };
    
    events.forEach(event => {
      document.addEventListener(event, handleActivity, { passive: true });
    });

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      events.forEach(event => {
        document.removeEventListener(event, handleActivity);
      });
    };
  }, [resetTimeout]);
};
