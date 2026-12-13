/**
 * FeatureGate — porteiro de página por funcionalidade.
 * Envolve rotas no App.tsx: se o item do menu estiver desligado para a empresa, redireciona
 * para o primeiro item ligado. Usa useTenant (empresa atual), useAuth (perfil) e lib/menu-items.
 */
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useTenant } from '@/hooks/useTenant';
import { isMenuEnabled, firstEnabledPath, type MenuKey } from '@/lib/menu-items';
// Nomes antigos de funcionalidade -> chave atual do menu.

/** Recebe a funcionalidade e a página. Devolve a página ou um redirecionamento. */
// Bloqueia a página quando o item do menu está desligado para a empresa (Configurações > Empresas > Editar).
// Esconder o item do menu não basta: quem digita o endereço direto é mandado para o primeiro item ligado.
// Super admin sempre entra (precisa testar e ajustar qualquer empresa).
// Enquanto carrega a empresa, mostra a página normalmente (sem bloquear).
const LEGADO: Record<string, MenuKey> = { live: 'live_instagram', loja: 'loja_live', sendflow: 'sendflow' };

export function FeatureGate({ feature, children }: { feature: MenuKey | 'live' | 'loja'; children: React.ReactNode }) {
  const { tenant, loading } = useTenant();
  // Desligado: manda para o primeiro item de menu ligado; se não houver nenhum, mostra a página mesmo assim.
  const { profile } = useAuth();
  if (loading || !tenant) return <>{children}</>;
  if (profile?.role === 'super_admin') return <>{children}</>;
  const key = (LEGADO[feature] || feature) as MenuKey;
  if (isMenuEnabled(tenant as any, key)) return <>{children}</>;
  const destino = firstEnabledPath(tenant as any, key);
  return destino ? <Navigate to={destino} replace /> : <>{children}</>;
}
