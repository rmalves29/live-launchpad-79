/**
 * useInstagramVendas — hook que carrega todos os dados do painel Vendas pelo Instagram e os mantém atualizados.
 *
 * O que faz: lê de uma vez configuração, posts de venda, sacolas (até 500), produtos ativos, comentários dos
 * últimos 90 dias (até 5000, sem os ignorados), lives informadas pelo Instagram e resumos fechados de lives.
 * Recarrega quando muda sacola ou comentário (Realtime, com espera de 0,8 s para juntar várias mudanças)
 * e também a cada 1 minuto (para pegar live nova detectada pelo servidor).
 *
 * Quem usa: painel src/pages/instagram/Index.tsx e suas abas (LiveTab, OrdersTab, ReportsTab, OtherTabs...).
 * Banco: instagram_sales_settings, instagram_sale_posts, instagram_sale_bags, products, instagram_live_comments,
 *   instagram_lives, instagram_live_reports.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { Bag, CommentRow, IgLiveRow, Product, SalePost, Settings, Summary } from './data';
import { groupLives } from './data';

/** Cliente do Supabase sem tipagem (tabelas do Instagram não estão nos tipos gerados). */
const db = supabase as any;
/** Quantos dias para trás o painel carrega comentários e lives. */
const DAYS = 90;

/** Carrega tudo que o painel usa e mantém atualizado em tempo real. */
export function useInstagramVendas(tenantId: string | undefined, enabled: boolean) {
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [posts, setPosts] = useState<SalePost[]>([]);
  const [bags, setBags] = useState<Bag[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [igLives, setIgLives] = useState<IgLiveRow[]>([]);
  const [reports, setReports] = useState<Map<string, Summary>>(new Map());
  const timer = useRef<number | null>(null);

    /** Busca tudo em paralelo e guarda no estado. Sem configuração salva, usa padrões (todos os códigos, reserva 15 min). */
  const load = useCallback(async () => {
    if (!tenantId) return;
    const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
    const [s, p, b, pr, c, lv, rp] = await Promise.all([
      db.from('instagram_sales_settings').select('*').eq('tenant_id', tenantId).maybeSingle(),
      db.from('instagram_sale_posts').select('*').eq('tenant_id', tenantId).order('created_at', { ascending: false }),
      db.from('instagram_sale_bags').select('*').eq('tenant_id', tenantId).order('last_comment_at', { ascending: false }).limit(500),
      db.from('products').select('id, code, name, stock, price, image_url').eq('tenant_id', tenantId).eq('is_active', true).limit(5000),
      db.from('instagram_live_comments')
        .select('id, username, comment_text, product_code, comment_status, matched_qty, created_at, is_live, media_id, order_id')
        .eq('tenant_id', tenantId).gte('created_at', since)
        // Ignorados (conta da loja e lista "Quem não compra") não aparecem nem contam em nada.
        .or('comment_status.is.null,comment_status.neq.ignored')
        .order('created_at', { ascending: false }).limit(5000),
      // Lives que o Instagram informou (aparecem no painel mesmo antes do 1º comentário).
      db.from('instagram_lives').select('media_id, status, started_at, last_seen_at, ended_at')
        .eq('tenant_id', tenantId).gte('started_at', since).order('started_at', { ascending: false }).limit(200),
      // Resumo fechado gravado quando cada live terminou (não muda mais).
      db.from('instagram_live_reports').select('media_id, summary').eq('tenant_id', tenantId).limit(500),
    ]);
    setSettings(s.data || { tenant_id: tenantId, live_mode: 'all_codes', reservation_minutes: 15, post_send_delay_minutes: 30, ignored_usernames: [] });
    setPosts(p.data || []);
    setBags(b.data || []);
    setProducts(pr.data || []);
    setComments(c.data || []);
    setIgLives(lv.data || []);
    setReports(new Map(((rp.data as any[]) || []).map((r) => [r.media_id, r.summary as Summary])));
    setLoading(false);
  }, [tenantId]);

  // Várias mudanças seguidas (live movimentada) viram uma recarga só.
  const reload = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(load, 800);
  }, [load]);

    // Liga a carga inicial, o Realtime (sacolas e comentários) e a conferência a cada 1 min; desliga ao sair
  useEffect(() => {
    if (!tenantId || !enabled) return;
    load();
    const ch = supabase
      .channel(`ig-vendas-${tenantId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'instagram_sale_bags', filter: `tenant_id=eq.${tenantId}` }, reload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'instagram_live_comments', filter: `tenant_id=eq.${tenantId}` }, reload)
      .subscribe();
    // A live nova é detectada pelo servidor a cada poucos minutos: confere de novo a cada 1 min.
    const poll = window.setInterval(load, 60_000);
    return () => { supabase.removeChannel(ch); window.clearInterval(poll); if (timer.current) window.clearTimeout(timer.current); };
  }, [tenantId, enabled, load, reload]);

    // Produtos indexados pelo código em maiúsculas e lista de lives montada a partir de comentários + lives do Instagram
  const productsByCode = useMemo(() => new Map(products.map((p) => [p.code.toUpperCase(), p])), [products]);
  const lives = useMemo(() => groupLives(comments, igLives), [comments, igLives]);

    // reload exposto = recarga imediata (load); a recarga com espera é só para o Realtime
  return { loading, settings, setSettings, posts, bags, products, productsByCode, comments, lives, reports, reload: load };
}

/** Tipo dos dados devolvidos pelo hook (usado nas abas). */
export type IgData = ReturnType<typeof useInstagramVendas>;
