// Liga/desliga dos recursos da Loja da Live (tabela live_shop_settings, coluna features).
// Chave ausente = recurso desligado. Gravar uma chave mantém as outras.
// Usado pelos gerenciadores da Loja da Live (Kits, Pré-cadastro, Roleta, Preço por quantidade, Recursos da vitrine,
// Selos, Produtos). A vitrine pública lê as mesmas chaves pela função `live-shop`.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
import type { LiveFeatures } from '@/lib/live-shop';

/**
 * Hook dos recursos da Loja da Live da empresa atual.
 * Devolve `features` (o JSON salvo), `loading`, `setFeature(chave, valor)` para gravar uma chave e `reload`.
 */
export function useLiveFeatures() {
  const { tenant } = useTenant();
  const [features, setFeatures] = useState<LiveFeatures>({});
  const [loading, setLoading] = useState(true);

  // Lê o JSON de recursos da empresa (sem linha = nenhum recurso ligado)
  const load = useCallback(async () => {
    if (!tenant?.id) return;
    setLoading(true);
    const { data } = await supabase.from('live_shop_settings' as any).select('features').eq('tenant_id', tenant.id).maybeSingle();
    setFeatures(((data as any)?.features as LiveFeatures) || {});
    setLoading(false);
  }, [tenant?.id]);

  useEffect(() => { load(); }, [load]);

  /** Grava uma chave do JSON de recursos (upsert por empresa); lança erro se falhar. */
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
