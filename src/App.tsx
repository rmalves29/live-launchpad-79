/**
 * App.tsx — raiz do painel Cartzy (React).
 * Monta os provedores globais (React Query, login, empresa/tenant, OBS, tooltips, avisos) e TODAS as rotas
 * (endereços) do sistema. Cada rota diz qual tela abre e qual porteiro protege:
 *   - RequireTenantAuth: precisa estar logado na empresa (lojista).
 *   - RequireAuth: precisa estar logado (qualquer conta).
 *   - FeatureGate: só abre se o item do menu estiver ligado para a empresa.
 *   - SuperAdminOnly / RafaelOnly: telas internas de administração da plataforma.
 * As telas são carregadas sob demanda (lazy) para o site abrir mais rápido.
 */
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, useLocation, Navigate } from "react-router-dom";
import { ReactNode, Suspense, lazy } from "react";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { AppShell } from "./components/layout/AppShell";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";
import Auth from "./pages/Auth";
import TenantAuth from "./pages/TenantAuth";
import { usePageTitle } from "@/hooks/usePageTitle";
import RequireAuth from "./components/RequireAuth";
import RequireTenantAuth from "./components/RequireTenantAuth";
import { FeatureGate } from "./components/FeatureGate";
import { TenantProvider } from "@/contexts/TenantContext";
import { ObsProvider } from "@/contexts/ObsContext";
import { TenantLoader } from "@/components/TenantLoader";
import { useTenantContext } from "@/contexts/TenantContext";
// ===== Seção: Balão de suporte no WhatsApp =====
// Carregado sob demanda; se o import falhar, não mostra nada (não derruba a tela).
const WhatsAppSupportButton = lazy(() =>
  import("@/components/WhatsAppSupportButton")
    .then((m) => ({ default: m?.WhatsAppSupportButton ?? (() => null) }))
    .catch(() => ({ default: () => null }))
);

// Balão de suporte: fica de fora da Loja da Live (/t/:slug/live) e carrega sob demanda nas demais telas.
const SupportButtonGate = () => {
  const { pathname } = useLocation();
  if (/^\/t\/[^/]+\/live(\/a\/[^/]+)?\/?$/.test(pathname) || /^\/t\/[^/]+\/afiliada\/[^/]+\/?$/.test(pathname)) return null;
  if (pathname.startsWith('/contratacao/') || pathname === '/indicacao' || pathname === '/agenda' || pathname === '/afiliado' || pathname === '/afiliados/cadastro' || pathname.startsWith('/i/')) return null;
  return <Suspense fallback={null}><WhatsAppSupportButton /></Suspense>;
};

// ===== Seção: Telas carregadas sob demanda (lazy) =====
const ResetPassword = lazy(() => import("./pages/ResetPassword"));

// Callbacks
const MercadoPagoCallback = lazy(() => import("./pages/callbacks/MercadoPagoCallback"));
const PagamentoRetorno = lazy(() => import("./pages/pagamento/Retorno"));

// Pedidos
const PedidosManual = lazy(() => import("./pages/pedidos/Manual"));
const Live = lazy(() => import("./pages/pedidos/Live"));
const PublicCheckout = lazy(() => import("./pages/pedidos/PublicCheckout"));
const Pedidos = lazy(() => import("./pages/pedidos/Index"));

// Módulos
const Sorteio = lazy(() => import("./pages/sorteio/Index"));
const SorteiosEventos = lazy(() => import("./pages/sorteio/EventRaffles"));
const Config = lazy(() => import("./pages/config/Index"));
const Produtos = lazy(() => import("./pages/produtos/Index"));
const Clientes = lazy(() => import("./pages/clientes/Index"));
const Relatorios = lazy(() => import("./pages/relatorios/Index"));
const SendFlow = lazy(() => import("./pages/sendflow/Index"));
const Etiquetas = lazy(() => import("./pages/etiquetas/Index"));
const FluxoEnvio = lazy(() => import("./pages/fluxo-envio/Index"));
const CampaignRedirect = lazy(() => import("./pages/fluxo-envio/CampaignRedirect"));
const PushPage = lazy(() => import("./pages/comunicacao/push/Index"));

const FilaEspera = lazy(() => import("./pages/fila-espera/Index"));
const TenantIntegrationsPage = lazy(() => import("./components/TenantIntegrationsPage"));
const TenantStorefront = lazy(() => import("./pages/TenantStorefront"));
const PushOptInPublic = lazy(() => import("./pages/push/PushOptIn"));
const CadastroInstagram = lazy(() => import("./pages/tenant/CadastroInstagram"));
const CadastroTikTok = lazy(() => import("./pages/tenant/CadastroTikTok"));
const TikTokAutomacao = lazy(() => import("./pages/pedidos/TikTokAutomacao"));
const InstagramVendas = lazy(() => import("./pages/instagram/Index"));
const LiveShop = lazy(() => import("./pages/live/LiveShop"));
const AffiliatePortal = lazy(() => import("./pages/affiliate/AffiliatePortal"));
const LojaDaLive = lazy(() => import("./pages/loja-live/Index"));

const EmpresasIndex = lazy(() => import("./pages/empresas/Index"));
const AdminErros = lazy(() => import("./pages/admin/Erros"));
const MonitoramentoMensagens = lazy(() => import("./pages/admin/MonitoramentoMensagens"));
const ArquivoHistorico = lazy(() => import("./pages/admin/ArquivoHistorico"));
const SaudeSistema = lazy(() => import("./pages/admin/SaudeSistema"));
const Comunicados = lazy(() => import("./pages/admin/Comunicados"));
const Tutoriais = lazy(() => import("./pages/admin/Tutoriais"));
const AdminLinks = lazy(() => import("./pages/admin/Links"));
const RelatorioGlobal = lazy(() => import("./pages/admin/RelatorioGlobal"));
const Ajuda = lazy(() => import("./pages/ajuda/Index"));
const LandingPage = lazy(() => import("./pages/LandingPage"));
const LandingFluxoEnvio = lazy(() => import("./pages/LandingFluxoEnvio"));
const FluxoEnvioAppLayout = lazy(() => import("./pages/fluxo-envio/AppLayout"));
const FluxoEnvioPagamento = lazy(() => import("./pages/fluxo-envio/Pagamento"));
const RequireFluxoScope = lazy(() => import("./components/RequireFluxoScope"));
const RenovarAssinatura = lazy(() => import("./pages/RenovarAssinatura"));

// WhatsApp
const WhatsappTemplates = lazy(() => import("./pages/whatsapp/Templates"));
const Cobranca = lazy(() => import("./pages/whatsapp/Cobranca"));
const ConexaoZAPI = lazy(() => import("./pages/whatsapp/ConexaoZAPI"));
const WhatsAppOfficialPage = lazy(() => import("./pages/whatsapp/Oficial"));
const EnviosAtivos = lazy(() => import("./pages/EnviosAtivos"));
const AgenteIA = lazy(() => import("./pages/agente-ia/Index"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const TermsOfUse = lazy(() => import("./pages/TermsOfUse"));
const SuporteIA = lazy(() => import("./pages/suporte-ia/Index"));
const DesignPreview = lazy(() => import("./pages/design-preview/Index"));
const ReferralRedirect = lazy(() => import("./pages/afiliados/ReferralRedirect"));
const Indicacao = lazy(() => import("./pages/afiliados/Indicacao"));
const AgendaManuela = lazy(() => import("./pages/agenda/AgendaManuela"));
const AfiliadoCadastro = lazy(() => import("./pages/afiliados/Cadastro"));
const AfiliadoPainel = lazy(() => import("./pages/afiliados/Painel"));
const ContratacaoObrigado = lazy(() => import("./pages/contratacao/Obrigado"));
const ContratacaoPagamento = lazy(() => import("./pages/contratacao/Pagamento"));
const AdminAfiliados = lazy(() => import("./pages/admin/Afiliados"));

// ===== Seção: Configuração do React Query (cache das consultas) =====
// Não recarrega ao voltar para a aba nem ao reconectar; dados ficam "frescos" por 5 minutos.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      staleTime: 5 * 60 * 1000, // 5 minutos
    },
  },
});

// ===== Seção: Conteúdo do app (rotas + regras de acesso) =====
/**
 * AppContent — decide se a tela aparece dentro do layout com menu (AppShell) e define todas as rotas.
 * Páginas públicas (loja /t/..., landing, checkout, afiliados, contratação) aparecem sem o menu.
 */
const AppContent = () => {
  const location = useLocation();
  const { tenant, isMainSite } = useTenantContext();
  // showShell = true quando a página deve aparecer com menu lateral (painel interno).
  const showShell = location.pathname !== '/mp/callback' && location.pathname !== '/auth' && location.pathname !== '/landing' && location.pathname !== '/renovar-assinatura' && location.pathname !== '/politica-de-privacidade' && location.pathname !== '/termos-de-uso' && location.pathname !== '/design-preview' && !location.pathname.startsWith('/t/') && !location.pathname.startsWith('/fluxo/') && location.pathname !== '/fluxo-envio' && !location.pathname.startsWith('/fluxo-envio/app') && location.pathname !== '/fluxo-envio/pagamento' && !location.pathname.startsWith('/i/') && location.pathname !== '/indicacao' && location.pathname !== '/agenda' && location.pathname !== '/afiliados/cadastro' && location.pathname !== '/afiliado' && !location.pathname.startsWith('/contratacao/');
  
  // Atualiza o título da aba do navegador baseado na página atual
  usePageTitle();
  const { profile: authProfile } = useAuth();

  // Se estamos em um subdomínio de tenant, usar autenticação específica
  const TenantAuthComponent = tenant ? TenantAuth : Auth;

  // ATENÇÃO: SuperAdminOnly e RafaelOnly são criados dentro do AppContent; a cada nova renderização viram componentes novos e a tela protegida é remontada (perde estado).
  // Componente para restringir acesso apenas a super_admin
  const SuperAdminOnly = ({ children }: { children: ReactNode }) => {
    const { profile, isLoading } = useAuth();
    
    // Aguardar carregamento do perfil
    if (isLoading) {
      return <div className="flex items-center justify-center h-screen">Carregando...</div>;
    }
    
    // Verifica role super_admin no perfil
    if (profile?.role !== 'super_admin') {
      return <Navigate to="/" replace />;
    }
    
    return <>{children}</>;
  };

  // Componente para restringir acesso apenas ao usuário rafael@maniadmulher.com
  const RafaelOnly = ({ children }: { children: ReactNode }) => {
    const { user, isLoading } = useAuth();

    if (user?.email === 'rafael@maniadmulher.com') {
      return <>{children}</>;
    }
    
    if (isLoading) {
      return <div className="flex items-center justify-center min-h-[60vh]">Carregando...</div>;
    }

    if (!user) {
      return <Navigate to="/auth" replace />;
    }
    
    if (user.email !== 'rafael@maniadmulher.com') {
      return <Navigate to="/" replace />;
    }
    
    return <>{children}</>;
  };

  // ===== Seção: Tabela de rotas =====
  const routes = (
    <Suspense fallback={<div className="flex items-center justify-center h-screen">Carregando...</div>}>
    <Routes>
      {/* Landing page pública institucional */}
      <Route path="/landing" element={<LandingPage />} />
      <Route path="/fluxo-envio" element={<LandingFluxoEnvio />} />
      {/* Programa de afiliados da plataforma */}
      <Route path="/i/:codigo" element={<ReferralRedirect />} />
      <Route path="/indicacao" element={<Indicacao />} />
      <Route path="/agenda" element={<AgendaManuela />} />
      <Route path="/afiliados/cadastro" element={<AfiliadoCadastro />} />
      <Route path="/afiliado" element={<AfiliadoPainel />} />
      <Route path="/contratacao/obrigado" element={<ContratacaoObrigado />} />
      <Route path="/contratacao/pagamento" element={<RequireAuth><ContratacaoPagamento /></RequireAuth>} />

        {/* Painel interno da loja e login */}
        
        {/* Rota principal - Index ou TenantAuth dependendo do contexto */}
        <Route path="/" element={
          tenant ? (
            // Se há tenant, sempre mostrar auth primeiro, Index será protegido
            <RequireTenantAuth><Index /></RequireTenantAuth>
          ) : (
            // Site principal - também requer autenticação
            <RequireAuth><Index /></RequireAuth>
          )
        } />
        
        {/* Auth genérico para site principal */}
        {/* Login (do site principal ou da loja, conforme o subdomínio) e troca de senha */}
        <Route path="/auth" element={<TenantAuthComponent />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        
        {/* Callback do Mercado Pago */}
        <Route path="/mp/callback" element={<MercadoPagoCallback />} />
        <Route path="/mp/return" element={<Navigate to={`/pagamento/retorno${window.location.search}`} replace />} />
        
        {/* Página universal de retorno de pagamento */}
        <Route path="/pagamento/retorno" element={<PagamentoRetorno />} />
        
        {/* Rotas protegidas */}
        {/* Checkout antigo removido em 21/11/2026: links salvos vão para o início */}
        <Route path="/checkout" element={<Navigate to="/" replace />} />
        {/* Telas de vendas: pedido manual, live Instagram/TikTok, Instagram, pedidos e sorteios */}
        <Route path="/pedidos-manual" element={
          <RequireTenantAuth><FeatureGate feature="pedido_manual"><PedidosManual /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/live" element={
          <RequireTenantAuth><FeatureGate feature="live"><Live /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/live-tiktok" element={
          <RequireTenantAuth><FeatureGate feature="live_tiktok"><Live key="tiktok" platform="tiktok" /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/instagram" element={
          <RequireTenantAuth><FeatureGate feature="instagram_vendas"><InstagramVendas /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/tiktok-automacao" element={
          <RequireTenantAuth><FeatureGate feature="tiktok_automacao"><TikTokAutomacao /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/pedidos" element={
          <RequireTenantAuth><FeatureGate feature="pedidos"><Pedidos /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/live-sorteios" element={
          <RequireTenantAuth><FeatureGate feature="live_sorteios"><SorteiosEventos /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/sorteio" element={
          <RequireTenantAuth><FeatureGate feature="sorteio"><Sorteio /></FeatureGate></RequireTenantAuth>
        } />
        
        {/* Configurações - tenant_admin e super_admin podem acessar */}
        <Route path="/config" element={
          <RequireTenantAuth>
            <FeatureGate feature="configuracoes"><Config /></FeatureGate>
          </RequireTenantAuth>
        } />
        
        
        {/* Dashboard de Empresas (apenas super_admin) */}
        <Route path="/empresas" element={
          <RequireAuth>
            <SuperAdminOnly>
              <EmpresasIndex />
            </SuperAdminOnly>
          </RequireAuth>
        } />
        
        {/* Cadastros e relatórios da loja */}
        <Route path="/produtos" element={
          <RequireTenantAuth><FeatureGate feature="produtos"><Produtos /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/clientes" element={
          <RequireTenantAuth><FeatureGate feature="clientes"><Clientes /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/relatorios" element={
          <RequireTenantAuth><FeatureGate feature="relatorios"><Relatorios /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/fila-espera" element={
          <RequireTenantAuth><FeatureGate feature="fila_espera"><FilaEspera /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/loja-da-live" element={
          <RequireTenantAuth><FeatureGate feature="loja"><LojaDaLive /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/sendflow" element={
          <RequireTenantAuth><FeatureGate feature="sendflow"><SendFlow /></FeatureGate></RequireTenantAuth>
        } />
        
        {/* Rota para etiquetas */}
        <Route path="/etiquetas" element={
          <RequireTenantAuth><FeatureGate feature="etiquetas"><Etiquetas /></FeatureGate></RequireTenantAuth>
        } />
        
        {/* Fluxo de Envio - app público para usuários da landing (sem sidebar) */}
        <Route path="/fluxo-envio/app" element={
          <RequireFluxoScope><FluxoEnvioAppLayout /></RequireFluxoScope>
        } />
        <Route path="/fluxo-envio/pagamento" element={<FluxoEnvioPagamento />} />
        {/* Fluxo de Envio - dentro do sistema completo (com sidebar) */}
        <Route path="/fluxo-envio/painel" element={
          <RequireTenantAuth><FeatureGate feature="fluxo_envio"><FluxoEnvio /></FeatureGate></RequireTenantAuth>
        } />
        {/* Notificações push para clientes */}
        <Route path="/comunicacao/push" element={
          <RequireTenantAuth><FeatureGate feature="push"><PushPage /></FeatureGate></RequireTenantAuth>
        } />


        
        {/* Rota para templates de WhatsApp */}
        <Route path="/whatsapp/templates" element={
          <RequireTenantAuth><FeatureGate feature="whatsapp"><WhatsappTemplates /></FeatureGate></RequireTenantAuth>
        } />
        
        {/* Rota para cobrança em massa */}
        <Route path="/whatsapp/cobranca" element={
          <RequireTenantAuth><FeatureGate feature="whatsapp"><Cobranca /></FeatureGate></RequireTenantAuth>
        } />

        {/* Painel de envios ativos */}
        <Route path="/envios-ativos" element={
          <RequireTenantAuth><FeatureGate feature="whatsapp"><EnviosAtivos /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/whatsapp/envios-ativos" element={
          <RequireTenantAuth><FeatureGate feature="whatsapp"><EnviosAtivos /></FeatureGate></RequireTenantAuth>
        } />
        
        {/* Rota para conexão WhatsApp Z-API */}
        <Route path="/whatsapp/conexao" element={
          <RequireTenantAuth><FeatureGate feature="whatsapp"><ConexaoZAPI /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/whatsapp/zapi" element={
          <RequireTenantAuth><FeatureGate feature="whatsapp"><ConexaoZAPI /></FeatureGate></RequireTenantAuth>
        } />
        <Route path="/whatsapp/oficial" element={
          <RequireAuth><SuperAdminOnly><WhatsAppOfficialPage /></SuperAdminOnly></RequireAuth>
        } />
        
        {/* Rota para integrações (Mercado Pago, Melhor Envio) */}
        <Route path="/integracoes" element={
          <RequireTenantAuth>
            <FeatureGate feature="integracoes"><TenantIntegrationsPage /></FeatureGate>
          </RequireTenantAuth>
        } />
        
        {/* Rota para Agente de IA */}
        <Route
          path="/agente-ia"
          element={
            <RequireTenantAuth>
              <AgenteIA />
            </RequireTenantAuth>
          }
        />
        
        {/* Rota para Suporte IA - Base de Conhecimento */}
        <Route
          path="/suporte-ia"
          element={
            <RequireTenantAuth>
              <SuporteIA />
            </RequireTenantAuth>
          }
        />
        
        {/* Rota para renovação de assinatura */}
        <Route path="/renovar-assinatura" element={
          <RequireAuth><RenovarAssinatura /></RequireAuth>
        } />

        {/* Painel de erros do Sentry - apenas rafael@maniadmulher.com */}
        {/* Telas de administração da plataforma (super admin) */}
        <Route path="/admin/erros" element={
          <RequireAuth>
            <RafaelOnly>
              <AdminErros />
            </RafaelOnly>
          </RequireAuth>
        } />
        {/* Gestão de afiliados da plataforma */}
        <Route path="/admin/afiliados" element={
          <RequireAuth>
            <SuperAdminOnly>
              <AdminAfiliados />
            </SuperAdminOnly>
          </RequireAuth>
        } />
        <Route path="/admin/monitoramento-mensagens" element={
          <RequireAuth>
            <SuperAdminOnly>
              <MonitoramentoMensagens />
            </SuperAdminOnly>
          </RequireAuth>
        } />
        <Route path="/admin/arquivo-historico" element={
          <RequireAuth>
            <SuperAdminOnly>
              <ArquivoHistorico />
            </SuperAdminOnly>
          </RequireAuth>
        } />
        <Route path="/admin/saude" element={
          <RequireAuth>
            <SuperAdminOnly>
              <SaudeSistema />
            </SuperAdminOnly>
          </RequireAuth>
        } />
        <Route path="/admin/comunicados" element={
          <RequireAuth>
            <SuperAdminOnly>
              <Comunicados />
            </SuperAdminOnly>
          </RequireAuth>
        } />
        <Route path="/admin/tutoriais" element={
          <RequireAuth>
            <SuperAdminOnly>
              <Tutoriais />
            </SuperAdminOnly>
          </RequireAuth>
        } />
        <Route path="/admin/relatorio-global" element={
          <RequireAuth>
            <SuperAdminOnly>
              <RelatorioGlobal />
            </SuperAdminOnly>
          </RequireAuth>
        } />
        <Route path="/admin/links" element={
          <RequireAuth>
            <SuperAdminOnly>
              <AdminLinks />
            </SuperAdminOnly>
          </RequireAuth>
        } />
        {/* Central de ajuda / tutoriais da loja */}
        <Route path="/ajuda" element={
          <RequireAuth>
            <FeatureGate feature="tutoriais"><Ajuda /></FeatureGate>
          </RequireAuth>
        } />
        {/* Prévia de componentes de design (uso interno) */}
        <Route path="/design-preview" element={
          <RequireAuth><DesignPreview /></RequireAuth>
        } />

        {/* Páginas públicas legais */}
        <Route path="/politica-de-privacidade" element={<PrivacyPolicy />} />
        <Route path="/termos-de-uso" element={<TermsOfUse />} />
        
        {/* Redirect público de campanha do Fluxo de Envio */}
        <Route path="/fluxo/:tenantSlug/:campaignSlug" element={<CampaignRedirect />} />
        
        {/* Cadastro público Instagram */}
        <Route path="/t/:slug/cadastro-instagram" element={<CadastroInstagram />} />
        <Route path="/t/:slug/cadastro-tiktok" element={<CadastroTikTok />} />
        {/* Loja da Live (vitrine da live) e link de afiliada */}
        <Route path="/t/:slug/live" element={<LiveShop />} />
        <Route path="/t/:slug/live/a/:ref" element={<LiveShop />} />
        <Route path="/t/:slug/afiliada/:token" element={<AffiliatePortal />} />

        {/* Opt-in público de notificações push */}
        <Route path="/t/:slug/push" element={<PushOptInPublic />} />

        {/* Rotas públicas da loja por slug (path-based) - prefixo /t/ para evitar conflitos */}
        <Route path="/t/:slug" element={<TenantStorefront />} />
        <Route path="/t/:slug/checkout" element={<PublicCheckout />} />
        <Route path="/t/:slug/*" element={<TenantStorefront />} />
        
        {/* Qualquer outro endereço: página "não encontrada" */}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );

  // ===== Seção: Bloqueio do afiliado da plataforma =====
  // Afiliado da plataforma não acessa nada de empresa: fica só no painel dele e nas páginas públicas
  const affiliateAllowed = ['/afiliado', '/indicacao', '/afiliados/cadastro', '/auth', '/reset-password'].includes(location.pathname) || location.pathname.startsWith('/i/');
  if (authProfile?.role === 'affiliate' && !affiliateAllowed) return <Navigate to="/afiliado" replace />;

  // Com menu (AppShell) ou tela cheia, conforme showShell.
  return showShell ? <AppShell>{routes}</AppShell> : routes;
};


// ===== Seção: Raiz do app — provedores globais =====
/** Ordem importa: login (AuthProvider) -> empresa (TenantProvider/TenantLoader) -> OBS -> rotas. */
const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <TenantProvider>
        <TenantLoader>
          <ObsProvider>
          <TooltipProvider>
            <Toaster />
            <Sonner />
          <BrowserRouter>
              <AppContent />
              <SupportButtonGate />
            </BrowserRouter>
          </TooltipProvider>
          </ObsProvider>
        </TenantLoader>
      </TenantProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
