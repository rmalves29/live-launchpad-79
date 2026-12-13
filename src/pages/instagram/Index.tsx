/**
 * Tela "Vendas pelo Instagram" (menu do painel).
 * Organiza abas: Live, Posts que vendem, Sacolas (cobranças pendentes + pedidos + sacolas), Relatórios e Configurações.
 * Os dados vêm do hook useInstagramVendas; cada aba é um componente em src/components/instagram-vendas/.
 * Só aparece se a empresa tiver a flag instagram_vendas ligada (tenants.menu_flags).
 */
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Instagram, Loader2, Radio, ImageIcon, ShoppingBag, FileBarChart, Settings2, Copy, ExternalLink, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { useTenant } from '@/hooks/useTenant';
import { isMenuEnabled } from '@/lib/menu-items';
import { useInstagramVendas } from '@/components/instagram-vendas/useInstagramVendas';
import { LiveTab } from '@/components/instagram-vendas/LiveTab';
import { ReportsTab } from '@/components/instagram-vendas/ReportsTab';
import { BagsTab, PostsTab, SettingsTab } from '@/components/instagram-vendas/OtherTabs';
import { OrdersTab } from '@/components/instagram-vendas/OrdersTab';
import { ChargePending } from '@/components/instagram-vendas/ChargePending';

// Vendas pelo Instagram: comentário com código (post ou live) → sacola da cliente → link de pagamento pelo WhatsApp.
// A live é detectada sozinha pelos comentários; não existe "começar live".
// Liberado por empresa em tenants.menu_flags.instagram_vendas.

/** Componente da tela. Sem a flag liberada (ou sem empresa) mostra só um aviso. */
export default function InstagramVendas() {
  const { tenant } = useTenant();
  const tenantId = (tenant as any)?.id as string | undefined;
  const enabled = isMenuEnabled(tenant as any, 'instagram_vendas');
  const data = useInstagramVendas(tenantId, enabled);

  if (!enabled || !tenantId) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <Card><CardContent className="pt-6 text-muted-foreground">Vendas pelo Instagram ainda não está liberado para esta empresa.</CardContent></Card>
      </div>
    );
  }

  // Live mais recente (para o selo "ao vivo") e quantas sacolas ainda estão abertas (número na aba Sacolas).
  const live = data.lives[0];
  const openBags = data.bags.filter((b) => ['open', 'pending_phone', 'link_sent'].includes(b.status)).length;

  return (
    <div className="p-4 md:p-6 space-y-5 max-w-7xl mx-auto">
      {/* Cabeçalho: título + selo "Live acontecendo agora" */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-amber-400 via-pink-500 to-purple-600 flex items-center justify-center shadow-sm">
            <Instagram className="h-6 w-6 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold leading-tight">Vendas pelo Instagram</h1>
            <p className="text-sm text-muted-foreground">Comentou o código, vai para a sacola. O link de pagamento chega pelo WhatsApp.</p>
          </div>
        </div>
        {live?.isNow && (
          <span className="flex items-center gap-2 rounded-full bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300 px-3 py-1.5 text-sm font-medium">
            <span className="h-2 w-2 rounded-full bg-red-600 animate-pulse" /> Live acontecendo agora
          </span>
        )}
      </div>

      {/* Cartão com o link de cadastro das clientes (/t/:slug/cadastro-instagram) para copiar ou abrir */}
      {(() => {
        const slug = (tenant as any)?.slug as string | undefined;
        if (!slug) return null;
        const cadastroUrl = `https://app.cartzy.com.br/t/${slug}/cadastro-instagram`;
        return (
          <Card>
            <CardContent className="py-3 flex flex-wrap items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-pink-100 text-pink-600 dark:bg-pink-950 dark:text-pink-300 flex items-center justify-center"><UserPlus className="h-4 w-4" /></div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">Link de cadastro das clientes</div>
                <div className="text-xs text-muted-foreground">Mande na bio, no story ou no Direct. A cliente cadastra o WhatsApp e passa a receber o link de pagamento por lá.</div>
              </div>
              <code className="text-xs rounded-md bg-muted px-2 py-1.5 max-w-full truncate">{cadastroUrl}</code>
              <Button size="sm" variant="outline" onClick={async () => { await navigator.clipboard.writeText(cadastroUrl); toast.success('Link copiado'); }}><Copy className="h-4 w-4" /> Copiar</Button>
              <Button size="sm" variant="ghost" asChild><a href={cadastroUrl} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /> Abrir</a></Button>
            </CardContent>
          </Card>
        );
      })()}

      {/* Abas (ou carregando) */}
      {data.loading ? (
        <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <Tabs defaultValue="live" className="space-y-4">
          <TabsList className="h-auto flex-wrap">
            <TabsTrigger value="live" className="gap-1.5"><Radio className="h-4 w-4" /> Live</TabsTrigger>
            <TabsTrigger value="posts" className="gap-1.5"><ImageIcon className="h-4 w-4" /> Posts que vendem</TabsTrigger>
            <TabsTrigger value="bags" className="gap-1.5"><ShoppingBag className="h-4 w-4" /> Sacolas{openBags ? <span className="ml-1 rounded-full bg-primary text-primary-foreground text-[10px] px-1.5">{openBags}</span> : null}</TabsTrigger>
            <TabsTrigger value="reports" className="gap-1.5"><FileBarChart className="h-4 w-4" /> Relatórios</TabsTrigger>
            <TabsTrigger value="settings" className="gap-1.5"><Settings2 className="h-4 w-4" /> Configurações</TabsTrigger>
          </TabsList>
          <TabsContent value="live"><LiveTab data={data} tenantId={tenantId} /></TabsContent>
          <TabsContent value="posts"><PostsTab data={data} tenantId={tenantId} /></TabsContent>
          <TabsContent value="bags"><div className="space-y-4"><ChargePending data={data} tenantId={tenantId} /><OrdersTab tenantId={tenantId} /><BagsTab data={data} tenantId={tenantId} /></div></TabsContent>
          <TabsContent value="reports"><ReportsTab data={data} /></TabsContent>
          <TabsContent value="settings"><SettingsTab data={data} tenantId={tenantId} /></TabsContent>
        </Tabs>
      )}
    </div>
  );
}
