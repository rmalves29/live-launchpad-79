/**
 * Hook para buscar tenant por slug
 * Usado no sistema de path-based routing
 * Ex: /loja-da-maria => busca tenant com slug "loja-da-maria"
 * Quem usa: vitrine pública (pages/TenantStorefront.tsx) e página pública de push (pages/push/PushOptIn.tsx).
 * Banco: view pública `tenants_public` (só lojas ativas). PGRST116 = nenhuma loja com esse slug.
 */

import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

/** Dados públicos da loja (nome, logo, cores, contato, configurações). */
export interface Tenant {
  id: string;
  name: string;
  slug: string;
  domain: string | null;
  logo_url: string | null;
  primary_color: string | null;
  secondary_color: string | null;
  whatsapp_number: string | null;
  email: string | null;
  description: string | null;
  is_active: boolean;
  settings: Record<string, any>;
  created_at: string;
  updated_at: string;
}

/** Busca a loja ativa pelo slug do link; devolve { tenant, loading, error }. */
export function useTenantBySlug(slug: string | undefined) {
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadTenant() {
      if (!slug) {
        setTenant(null);
        setLoading(false);
        return;
      }

      // Remove zero-width / invisible chars que podem vir colados no link
      let normalizedSlug = slug;
      try { normalizedSlug = decodeURIComponent(slug); } catch {}
      normalizedSlug = normalizedSlug.replace(/[\u200B-\u200D\uFEFF\u2060\u00AD]/g, '').trim().toLowerCase();

      try {
        setLoading(true);
        setError(null);

        const { data, error: fetchError } = await (supabase as any)
          .from('tenants_public')
          .select('*')
          .eq('slug', normalizedSlug)
          .eq('is_active', true)
          .single();

        if (fetchError) {
          if (fetchError.code === 'PGRST116') {
            setError('Loja não encontrada');
          } else {
            setError(fetchError.message);
          }
          setTenant(null);
          return;
        }

        setTenant(data);
      } catch (err) {
        console.error('Erro ao buscar tenant por slug:', err);
        setError('Erro ao carregar loja');
        setTenant(null);
      } finally {
        setLoading(false);
      }
    }

    loadTenant();
  }, [slug]);

  return { tenant, loading, error };
}
