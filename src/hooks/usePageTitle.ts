/**
 * Hook usePageTitle: muda o título da aba do navegador para "Cartzy - <nome da página>".
 * Chamado no App.tsx (para todas as rotas) e em algumas páginas que passam um título próprio.
 * Rotas /t/... sem título na lista viram "Checkout"; a página pública de cadastro pelo Instagram cuida do próprio título.
 */
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/** Título de cada rota fixa do sistema. */
const pageTitles: Record<string, string> = {
  '/': 'Dashboard',
  '/pedidos-manual': 'Manual',
  '/live': 'Live',
  '/live-tiktok': 'Live TikTok',
  '/tiktok-automacao': 'Automação TikTok',
  '/produtos': 'Produtos',
  '/clientes': 'Clientes',
  '/pedidos': 'Pedidos',
  '/sendflow': 'SendFlow',
  '/relatorios': 'Relatórios',
  '/sorteio': 'Sorteio',
  '/live-sorteios': 'Sorteios',
  '/etiquetas': 'Etiquetas',
  '/integracoes': 'Integrações',
  '/admin/tenants': 'Empresas',
  '/config': 'Config',
  '/whatsapp/templates': 'Templates',
  '/whatsapp/cobranca': 'Cobrança',
  '/whatsapp/zapi': 'Conexão Z-API',
  '/whatsapp/conexao': 'Conexão WhatsApp',
  '/auth': 'Entrar',
  '/debug': 'Debug',
};

/** Atualiza o título sempre que a rota (ou o título personalizado) muda. */
export const usePageTitle = (customTitle?: string) => {
  const location = useLocation();

  useEffect(() => {
    // This public page owns its title and social preview with the store's brand.
    if (/^\/t\/[^/]+\/cadastro-instagram\/?$/.test(location.pathname)) return;
    const baseTitle = 'Cartzy';
    
    if (customTitle) {
      document.title = `${baseTitle} - ${customTitle}`;
      return;
    }

    const pageTitle = pageTitles[location.pathname];
    
    if (pageTitle) {
      document.title = `${baseTitle} - ${pageTitle}`;
    } else {
      // Check for dynamic routes
      if (location.pathname.startsWith('/t/')) {
        document.title = `${baseTitle} - Checkout`;
      } else {
        document.title = `${baseTitle} - Gestão de Pedidos`;
      }
    }
  }, [location.pathname, customTitle]);
};
