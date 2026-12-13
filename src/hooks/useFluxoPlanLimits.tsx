/**
 * Limites do plano do produto "Fluxo de Envio" (quantos grupos e campanhas a conta pode ter).
 * Usado em components/fluxo-envio/CampaignsManager.tsx para bloquear novas campanhas/grupos acima do limite.
 * Regra: só contas com profile.access_scope = 'fluxo_envio' têm limite (lido de `tenants.plan_type`);
 * os demais usuários (escopo completo, super admin) ficam como 'enterprise' = ilimitado.
 */
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';

/** Resultado do hook: plano, nome do plano, limites e se ainda está carregando. */
export interface FluxoPlanLimits {
  planId: 'trial' | 'basic' | 'pro' | 'enterprise' | string;
  planLabel: string;
  maxGroups: number; // Infinity = ilimitado
  maxCampaigns: number;
  loading: boolean;
}

/** Limites por plano (plano desconhecido vira 'trial'). */
const LIMITS: Record<string, { label: string; maxGroups: number; maxCampaigns: number }> = {
  trial: { label: 'Trial', maxGroups: 5, maxCampaigns: 15 },
  basic: { label: 'Essencial', maxGroups: 5, maxCampaigns: 15 },
  pro: { label: 'Profissional', maxGroups: 10, maxCampaigns: 30 },
  enterprise: { label: 'Alto Volume', maxGroups: Infinity, maxCampaigns: Infinity },
};

/** Hook que descobre o plano da conta e devolve os limites. */
export function useFluxoPlanLimits(): FluxoPlanLimits {
  const { profile } = useAuth();
  const [planId, setPlanId] = useState<string>('trial');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      if (!profile?.tenant_id) {
        setLoading(false);
        return;
      }
      // super_admin e usuários com escopo full ficam sem limites
      if ((profile as any)?.access_scope !== 'fluxo_envio') {
        setPlanId('enterprise');
        setLoading(false);
        return;
      }
      // Conta só do Fluxo de Envio: lê o plano da loja
      const { data } = await supabase
        .from('tenants')
        .select('plan_type')
        .eq('id', profile.tenant_id)
        .maybeSingle();
      const pt = (data?.plan_type || 'trial').toLowerCase();
      setPlanId(LIMITS[pt] ? pt : 'trial');
      setLoading(false);
    })();
  }, [profile?.tenant_id, (profile as any)?.access_scope]);

  const cfg = LIMITS[planId] || LIMITS.trial;
  return {
    planId,
    planLabel: cfg.label,
    maxGroups: cfg.maxGroups,
    maxCampaigns: cfg.maxCampaigns,
    loading,
  };
}
