/**
 * Barra lateral (menu) das telas internas do Cartzy.
 * - SidebarContent: o conteúdo do menu; usado aqui (computador) e dentro da gaveta do celular (AppShell).
 * - AppSidebar: a barra fixa de 240px que aparece só no computador.
 * Regras do menu:
 * - Cada item pode ser ligado/desligado por empresa (lib/menu-items -> isMenuEnabled, em Configurações > Empresas).
 * - Grupo "Super admin" só para profile.role = 'super_admin'; "API Oficial (Meta)" só para a loja de slug 'orderzap';
 *   "Monitor de Erros" só para um e-mail fixo do dono.
 * - Botão Sair: supabase.auth.signOut() e volta para /auth.
 */
import { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ShoppingBag,
  Package,
  Users,
  BarChart3,
  Send,
  GitBranch,
  MessageSquare,
  Settings,
  Tag,
  Plug,
  Building2,
  Trophy,
  PlusCircle,
  Radio,
  Instagram,
  LogOut,
  Menu,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  ShoppingCart,
  Shield,
  Bug,
  ListOrdered,
  Activity,
  Bell,
  PlayCircle,
  Link as LinkIcon, Store,
  BadgePercent, Music2 } from 'lucide-react';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useTenant } from '@/hooks/useTenant';
import { supabase } from '@/integrations/supabase/client';
import cartzyLogo from '@/assets/cartzy-logo.png';
import { isMenuEnabled, type MenuKey } from '@/lib/menu-items';

// ===== Seção: Tipos e links fixos =====
/** Um link do menu (caminho, nome, ícone). */
type NavItem = { path: string; label: string; icon?: any; external?: string };
/** Uma entrada do grupo: link simples ou grupo que abre/fecha (ex.: WhatsApp). */
type NavEntry =
  | { type: 'item'; item: NavItem }
  | { type: 'collapsible'; key: string; label: string; icon: any; items: NavItem[] };
/** Um bloco do menu com título (Principal, Live, Grupo VIP...). */
type NavGroup = { label: string; entries: NavEntry[] };

// Links externos do grupo Super admin (painel do Supabase e projeto no Lovable)
const SUPABASE_DASHBOARD_URL = 'https://supabase.com/dashboard/project/hxtbsieodbtzgcvvkeqx/reports/database';
const LOVABLE_CLOUD_URL = 'https://lovable.dev/projects/154035f9-093b-4aed-ac82-a01434f3c19b';

/** Conteúdo do menu. `onNavigate` é chamado ao clicar num link (o celular usa para fechar a gaveta). */
export function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const [, forceUpdate] = useState(0);

  // Update counter every minute to refresh "days remaining" display
  useEffect(() => {
    const timer = setInterval(() => forceUpdate(n => n + 1), 60000);
    return () => clearInterval(timer);
  }, []);
  const { user, profile } = useAuth();
  const { tenant } = useTenant();
  const navigate = useNavigate();
  const location = useLocation();

  // Cada item do menu pode ser ligado/desligado por empresa (Configurações > Empresas > Editar).
  const on = (k: MenuKey) => isMenuEnabled(tenant as any, k);
  // ===== Seção: Montagem dos itens do menu =====
  // Itens do grupo Live (cada um só entra se o menu estiver ligado para a empresa)
  const liveItems: NavItem[] = [
    ...(on('loja_live') ? [{ path: '/loja-da-live', label: 'Loja da Live', icon: Store }] : []),
    ...(on('live_instagram') ? [{ path: '/live', label: 'Lançar pedidos Instagram', icon: Radio }] : []),
    ...(on('instagram_vendas') ? [{ path: '/instagram', label: 'Vendas pelo Instagram', icon: Instagram }] : []),
    ...(on('live_tiktok') ? [{ path: '/live-tiktok', label: 'Lançar pedidos TikTok', icon: Music2 }] : []),
    ...(on('tiktok_automacao') ? [{ path: '/tiktok-automacao', label: 'Automação TikTok', icon: Music2 }] : []),
    ...(on('live_sorteios') ? [{ path: '/live-sorteios', label: 'Sorteios', icon: Trophy }] : []),
  ];
  const showLiveMenu = liveItems.length > 0;
  const pedidoManual: NavItem[] = on('pedido_manual') ? [{ path: '/pedidos-manual', label: 'Pedido Manual', icon: PlusCircle }] : [];
  // Atalho: devolve o item só se o menu `k` estiver ligado
  const it = (k: MenuKey, item: NavItem): NavEntry[] => (on(k) ? [{ type: 'item', item }] : []);
  const isSuperAdmin = profile?.role === 'super_admin';
  const isRafael = user?.email === 'rafael@maniadmulher.com';

  /** Diz se o caminho é a página aberta (ou uma subpágina dela). "/pedidos" precisa ser exato. */
  const isActive = (path: string) => {
    if (path === '/pedidos') return location.pathname === '/pedidos';
    return location.pathname === path || location.pathname.startsWith(path + '/');
  };

  // Grupos e itens do menu, na ordem em que aparecem
  const allGroups: NavGroup[] = [
    {
      label: 'Principal',
      entries: [
        ...it('pedidos', { path: '/pedidos', label: 'Pedidos', icon: ShoppingBag }),
        // Sem nenhum item de Live o menu "Live" some; o Pedido Manual continua acessível aqui.
        ...(!showLiveMenu ? pedidoManual.map((item) => ({ type: 'item' as const, item })) : []),
        ...(tenant?.slug ? it('checkout', { path: `/t/${tenant.slug}/checkout`, label: 'Checkout', icon: ShoppingCart }) : []),
        ...it('sorteio', { path: '/sorteio', label: 'Sorteio', icon: Trophy }),
      ],
    },
    {
      label: 'Live',
      entries: showLiveMenu
        ? [...liveItems, ...pedidoManual].map((item) => ({ type: 'item' as const, item }))
        : [],
    },
    {
      label: 'Grupo VIP',
      entries: [
        ...it('sendflow', { path: '/sendflow', label: 'SendFlow', icon: Send }),
        ...it('fluxo_envio', { path: '/fluxo-envio/painel', label: 'Fluxo de Envio', icon: GitBranch }),
      ],
    },
    {
      label: 'Gestão',
      entries: [
        ...it('produtos', { path: '/produtos', label: 'Produtos', icon: Package }),
        ...it('clientes', { path: '/clientes', label: 'Clientes', icon: Users }),
        ...it('fila_espera', { path: '/fila-espera', label: 'Fila de Espera', icon: ListOrdered }),
        ...it('relatorios', { path: '/relatorios', label: 'Relatórios', icon: BarChart3 }),
      ],
    },
    {
      label: 'Comunicação',
      entries: [
        ...it('push', { path: '/comunicacao/push', label: 'Push', icon: Bell }),
        // Todos assistem na Central de Tutoriais; o super admin gerencia os vídeos pelo botão "Gerenciar vídeos" dela
        ...it('tutoriais', { path: '/ajuda', label: 'Tutoriais', icon: PlayCircle }),
        ...(on('whatsapp')
          ? [{
              type: 'collapsible' as const,
              key: 'whatsapp',
              label: 'WhatsApp',
              icon: MessageSquare,
              items: [
                { path: '/whatsapp/zapi', label: 'Conexão WhatsApp' },
                ...(tenant?.slug === 'orderzap' ? [{ path: '/whatsapp/oficial', label: 'API Oficial (Meta)' }] : []),
                { path: '/whatsapp/templates', label: 'Templates' },
                { path: '/whatsapp/cobranca', label: 'Cobrança em Massa' },
                { path: '/whatsapp/envios-ativos', label: 'Envios Ativos' },
              ],
            }]
          : []),
      ],
    },
    {
      label: 'Sistema',
      entries: [
        ...it('integracoes', { path: '/integracoes', label: 'Integrações', icon: Plug }),
        ...it('etiquetas', { path: '/etiquetas', label: 'Etiquetas', icon: Tag }),
        // O super admin sempre vê Configurações: é lá que ele liga/desliga os menus das empresas.
        ...(isSuperAdmin || on('configuracoes') ? [{ type: 'item' as const, item: { path: '/config', label: 'Configurações', icon: Settings } }] : []),
        ...(isSuperAdmin
          ? [{ type: 'item' as const, item: { path: '/empresas', label: 'Empresas', icon: Building2 } }]
          : []),
      ],
    },
  ];
  // Grupos sem nenhum item ligado não aparecem
  const groups = allGroups.filter((g) => g.entries.length > 0);

  // Open state for collapsible groups - default open if any child active
  const initialOpen: Record<string, boolean> = {};
  groups.forEach((g) =>
    g.entries.forEach((e) => {
      if (e.type === 'collapsible') {
        initialOpen[e.key] = e.items.some((i) => isActive(i.path));
      }
    }),
  );
  initialOpen['super_admin'] = ['/debug'].some((p) => isActive(p));
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(initialOpen);
  const toggle = (k: string) => setOpenGroups((s) => ({ ...s, [k]: !s[k] }));

  // ===== Seção: Ações e desenho dos itens =====
  /** Sai da conta e vai para a tela de login. */
  const handleSignOut = async () => {
    await supabase.auth.signOut();
    onNavigate?.();
    navigate('/auth');
  };

  /** Desenha um link do menu (com recuo quando está dentro de um grupo que abre/fecha). */
  const renderItem = (item: NavItem, indent = false) => {
    const active = isActive(item.path);
    const Icon = item.icon;
    return (
      <NavLink
        key={item.path}
        to={item.path}
        onClick={onNavigate}
        className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[14px] transition-colors ${
          indent ? 'pl-10' : ''
        } ${
          active
            ? 'bg-[#eef2ff] text-[#4f46e5] font-semibold'
            : 'text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827]'
        }`}
      >
        {Icon && <Icon className="w-[18px] h-[18px] shrink-0" />}
        <span className="truncate">{item.label}</span>
      </NavLink>
    );
  };

  /** Desenha um grupo que abre/fecha (botão com seta + filhos). */
  const renderCollapsible = (
    key: string,
    label: string,
    Icon: any,
    children: React.ReactNode,
  ) => {
    const open = !!openGroups[key];
    return (
      <div key={key}>
        <button
          onClick={() => toggle(key)}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[14px] text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827] transition-colors"
        >
          <Icon className="w-[18px] h-[18px] shrink-0" />
          <span className="truncate flex-1 text-left">{label}</span>
          {open ? (
            <ChevronDown className="w-4 h-4 shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 shrink-0" />
          )}
        </button>
        {open && <div className="mt-1 space-y-0.5">{children}</div>}
      </div>
    );
  };

  // ===== Seção: Tela =====
  return (
    <div className="flex flex-col h-full bg-white">
      {/* Brand */}
      <div className="p-4 border-b border-[#f3f4f6]">
        <NavLink to="/" onClick={onNavigate} className="flex items-center justify-center">
          <img src={cartzyLogo} alt="Cartzy" className="h-[4.3rem] w-auto object-contain" />
        </NavLink>
      </div>

      {/* Subscription info (visible on mobile only) */}
      {tenant?.subscription_ends_at && (
        <div className="lg:hidden px-4 py-2 border-b border-[#f3f4f6] bg-[#f9fafb]">
          {(() => {
            const end = new Date(tenant.subscription_ends_at);
            const now = new Date();
            const diffTime = end.getTime() - now.getTime();
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
            
            if (diffDays < 0) return null;

            let textColor = 'text-[#9ca3af]';
            if (diffDays <= 5) textColor = 'text-red-600 font-bold';
            else if (diffDays <= 10) textColor = 'text-yellow-500 font-bold';

            return (
              <p className="text-[11px] text-[#6b7280]">
                Faltam <span className={textColor}>{diffDays} {diffDays === 1 ? 'dia' : 'dias'}</span> para o plano expirar
              </p>
            );
          })()}
        </div>
      )}

      {/* Nav */}
      <nav className="flex-1 p-2 overflow-y-auto scrollbar-thin">
        {groups.map((group) => (
          <div key={group.label} className="mb-2">
            <div className="text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider px-3 pt-3 pb-1">
              {group.label}
            </div>
            {group.entries.map((entry) => {
              if (entry.type === 'item') return renderItem(entry.item);
              return renderCollapsible(
                entry.key,
                entry.label,
                entry.icon,
                entry.items.map((i) => renderItem(i, true)),
              );
            })}
          </div>
        ))}

        {/* Grupo Super admin: links externos e páginas de administração */}
        {isSuperAdmin && (
          <div className="mb-2">
            <div className="text-[11px] font-bold text-[#9ca3af] uppercase tracking-wider px-3 pt-3 pb-1">
              Super admin
            </div>
            {renderCollapsible(
              'super_admin',
              'Ferramentas Admin',
              Shield,
              <>
                <button
                  onClick={() => window.open(SUPABASE_DASHBOARD_URL, '_blank', 'noopener,noreferrer')}
                  className="w-full flex items-center gap-2 px-3 py-2 pl-10 rounded-lg text-[14px] text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827]"
                >
                  <ExternalLink className="w-[18px] h-[18px] shrink-0" />
                  <span className="truncate flex-1 text-left">Métricas Supabase</span>
                </button>
                <button
                  onClick={() => window.open(LOVABLE_CLOUD_URL, '_blank', 'noopener,noreferrer')}
                  className="w-full flex items-center gap-2 px-3 py-2 pl-10 rounded-lg text-[14px] text-[#6b7280] hover:bg-[#f3f4f6] hover:text-[#111827]"
                >
                  <ExternalLink className="w-[18px] h-[18px] shrink-0" />
                  <span className="truncate flex-1 text-left">Cloud Lovable</span>
                </button>
                {renderItem({ path: '/debug', label: 'Debug', icon: Settings }, true)}
                {renderItem({ path: '/admin/monitoramento-mensagens', label: 'Monitoramento WhatsApp', icon: Activity }, true)}
                {renderItem({ path: '/admin/comunicados', label: 'Comunicados', icon: Bell }, true)}
                {renderItem({ path: '/admin/relatorio-global', label: 'Relatório Global', icon: BarChart3 }, true)}
                {renderItem({ path: '/admin/links', label: 'Links do Sistema', icon: LinkIcon }, true)}
                {renderItem({ path: '/admin/afiliados', label: 'Afiliados', icon: BadgePercent }, true)}
                
                
                {isRafael && renderItem({ path: '/admin/erros', label: 'Monitor de Erros', icon: Bug }, true)}
              </>,
            )}
          </div>
        )}
      </nav>

      {/* Footer */}
      <div className="p-3 border-t border-[#f3f4f6]">
        {user ? (
          <button
            onClick={handleSignOut}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[14px] text-[#dc2626] hover:bg-[#fef2f2] transition-colors"
          >
            <LogOut className="w-[18px] h-[18px]" />
            Sair
          </button>
        ) : (
          <NavLink
            to="/auth"
            onClick={onNavigate}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-[14px] bg-[#4f46e5] text-white font-semibold hover:bg-[#4338ca]"
          >
            Entrar
          </NavLink>
        )}
      </div>
    </div>
  );
}

export function AppSidebar() {
  return (
    <aside
      style={{ width: 240, flexShrink: 0 }}
      className="hidden lg:block border-r border-[#e5e7eb] h-screen sticky top-0"
    >
      <SidebarContent />
    </aside>
  );
}

export default AppSidebar;
