// Liga/desliga dos recursos da Loja da Live (tabela live_shop_settings, coluna features).
// Chave ausente = recurso desligado. Gravar uma chave mantém as outras.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
import type { LiveFeatures } from '@/lib/live-shop';

export function useLiveFeatures() {
  const { tenant } = useTenant();
  const [features, setFeatures] = useState<LiveFeatures>({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!tenant?.id) return;
    setLoading(true);
    const { data } = await supabase.from('live_shop_settings' as any).select('features').eq('tenant_id', tenant.id).maybeSingle();
    setFeatures(((data as any)?.features as LiveFeatures) || {});
    setLoading(false);
  }, [tenant?.id]);

  useEffect(() => { load(); }, [load]);

  const setFeature = useCallback(async <K extends keyof LiveFeatures>(key: K, value: LiveFeatures[K]) => {
    if (!tenant?.id) throw new Error('Empresa não encontrada');
    // relê antes de gravar para não apagar uma chave que outra aba acabou de salvar
    const { data: cur } = await supabase.from('live_shop_settings' as any).select('features').eq('tenant_id', tenant.id).maybeSingle();
    const next = { ...(((cur as any)?.features as LiveFeatures) || {}), [key]: value };
    const { error } = await supabase.from('live_shop_settings' as any)
      .upsert({ tenant_id: tenant.id, features: next, updated_at: new Date().toISOString() } as any, { onConflict: 'tenant_id' });
    if (error) throw error;
    setFeatures(next);
  }, [tenant?.id]);

  return { features, loading, setFeature, reload: load };
}
