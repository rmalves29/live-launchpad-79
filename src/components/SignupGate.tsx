/**
 * SignupGate — controle da "contratação direta" (loja que se cadastrou e pagou sozinha pelo site).
 * Quem usa: src/components/RequireTenantAuth.tsx (envolve as telas internas da loja).
 * Banco: lê a tabela `tenants` (signup_status, signup_token, onboarding_meeting_at).
 * Mostra um aviso para a loja agendar a reunião de onboarding enquanto ela ainda não foi marcada.
 */
import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';

/** Dados da contratação direta de uma loja (status do cadastro, token da página de agendamento e data da reunião). */
export type SignupInfo = { signup_status: string | null; signup_token: string | null; onboarding_meeting_at: string | null };
// Cache em memória por loja (vale 60 segundos) para não consultar o banco a cada troca de tela.
const cache = new Map<string, { v: SignupInfo | null; at: number }>();

/** Status da contratação direta do tenant logado (null = cadastro normal). */
export function useSignupStatus(tenantId: string | null): SignupInfo | null {
  const [v, setV] = useState<SignupInfo | null>(() => (tenantId ? cache.get(tenantId)?.v ?? null : null));
  useEffect(() => {
    // Sem loja selecionada: não há o que buscar.
    if (!tenantId) { setV(null); return; }
    const c = cache.get(tenantId);
    // Usa o cache se ele tem menos de 1 minuto.
    if (c && Date.now() - c.at < 60_000) { setV(c.v); return; }
    // Busca no banco; só considera "contratação direta" se a loja tiver signup_status preenchido.
    supabase.from('tenants').select('signup_status, signup_token, onboarding_meeting_at').eq('id', tenantId).maybeSingle()
      .then(({ data }) => {
        const info = (data as any)?.signup_status ? (data as unknown as SignupInfo) : null;
        cache.set(tenantId, { v: info, at: Date.now() });
        setV(info);
      });
  }, [tenantId]);
  return v;
}

/** Banner até a reunião de onboarding ser marcada. */
export function OnboardingBanner({ status }: { status: SignupInfo | null }) {
  // Só aparece para loja que já pagou ("pago"), ainda não marcou a reunião e tem o token do link de agendamento.
  if (!status || status.signup_status !== 'pago' || status.onboarding_meeting_at || !status.signup_token) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm">
      <span className="flex items-center gap-2"><CalendarClock className="h-4 w-4 text-primary" />Agende sua reunião de onboarding para configurarmos tudo com você.</span>
      <Button asChild size="sm"><a href={`/contratacao/obrigado?t=${status.signup_token}`}>Agendar agora</a></Button>
    </div>
  );
}
