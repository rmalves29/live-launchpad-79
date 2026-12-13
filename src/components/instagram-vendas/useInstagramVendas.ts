import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { Bag, CommentRow, IgLiveRow, Product, SalePost, Settings, Summary } from './data';
import { groupLives } from './data';

const db = supabase as any;
const DAYS = 90;

// O banco devolve no máximo 1.000 linhas por consulta: busca em páginas.
async function fetchComments(tenantId: string, since: string): Promise<CommentRow[]> {
  const rows: CommentRow[] = [];
  for (let from = 0; from < 5000; from += 1000) {
    const { data } = await db.from('instagram_live_comments')
      .select('id, username, comment_text, product_code, comment_status, matched_qty, created_at, is_live, media_id, order_id')
      .eq('tenant_id', tenantId).gte('created_at', since)
      // Ignorados (conta da loja e lista "Quem não compra") não aparecem nem contam em nada.
      .or('comment_status.is.null,comment_status.neq.ignored')
      .order('created_at', { ascending: false }).range(from, from + 999);
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

// Carrega só os produtos comentados (há lojas com mais de 10 mil produtos).
async function fetchProducts(tenantId: string, comments: CommentRow[]): Promise<Product[]> {
  const codes = [...new Set(comments.flatMap((c) => (c.product_code ? [c.product_code, c.product_code.toUpperCase()] : [])))];
  const chunks = Array.from({ length: Math.ceil(codes.length / 200) }, (_, i) => codes.slice(i * 200, i * 200 + 200));
  const results = await Promise.all(chunks.map((chunk) =>
    db.from('products').select('id, code, name, stock, price, image_url').eq('tenant_id', tenantId).eq('is_active', true).in('code', chunk)));
  return results.flatMap((r: any) => r.data || []);
}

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

  const load = useCallback(async () => {
    if (!tenantId) return;
    const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
    const [s, p, b, c, lv, rp] = await Promise.all([
      db.from('instagram_sales_settings').select('*').eq('tenant_id', tenantId).maybeSingle(),
      db.from('instagram_sale_posts').select('*').eq('tenant_id', tenantId).order('created_at', { ascending: false }),
      db.from('instagram_sale_bags').select('*').eq('tenant_id', tenantId).order('last_comment_at', { ascending: false }).limit(500),
      fetchComments(tenantId, since),
      // Lives que o Instagram informou (aparecem no painel mesmo antes do 1º comentário).
      db.from('instagram_lives').select('media_id, status, started_at, last_seen_at, ended_at')
        .eq('tenant_id', tenantId).gte('started_at', since).order('started_at', { ascending: false }).limit(200),
      // Resumo fechado gravado quando cada live terminou (não muda mais).
      db.from('instagram_live_reports').select('media_id, summary').eq('tenant_id', tenantId).limit(500),
    ]);
    setSettings(s.data || { tenant_id: tenantId, live_mode: 'all_codes', reservation_minutes: 15, post_send_delay_minutes: 30, ignored_usernames: [] });
    setPosts(p.data || []);
    setBags(b.data || []);
    const found = await fetchProducts(tenantId, c);
    setProducts(found);
    setComments(c);
    setIgLives(lv.data || []);
    setReports(new Map(((rp.data as any[]) || []).map((r) => [r.media_id, r.summary as Summary])));
    setLoading(false);
  }, [tenantId]);

  // Várias mudanças seguidas (live movimentada) viram uma recarga só.
  const reload = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(load, 800);
  }, [load]);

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

  const productsByCode = useMemo(() => new Map(products.map((p) => [p.code.toUpperCase(), p])), [products]);
  const lives = useMemo(() => groupLives(comments, igLives), [comments, igLives]);

  return { loading, settings, setSettings, posts, bags, products, productsByCode, comments, lives, reports, reload: load };
}

export type IgData = ReturnType<typeof useInstagramVendas>;
