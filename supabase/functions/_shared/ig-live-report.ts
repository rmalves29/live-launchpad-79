// Resumo fechado de uma live do Instagram, gravado em instagram_live_reports quando a live termina.
// Mesma conta do painel (src/components/instagram-vendas/data.ts → summarize): mantenha as duas iguais.
// deno-lint-ignore-file no-explicit-any

/**
 * ig-live-report.ts — Fecha o resumo (relatório) de uma live do Instagram.
 * Quem usa: a Edge Function instagram-sync-live-comments, quando percebe que a live terminou.
 * Tabelas: lê instagram_live_comments e products; grava em instagram_live_reports.
 */

/** Status de comentário que contam como venda. */
const SOLD = new Set(["added", "repeat_added", "processed", "order_created", "cart_added"]);
/** Um comentário conta como vendido se tem código de produto e (status de venda ou pedido ligado). */
const isSold = (c: any) => !!c.product_code && (SOLD.has(String(c.comment_status)) || !!c.order_id);

/**
 * Calcula o resumo da live a partir dos comentários e do mapa código -> produto.
 * Devolve: total de comentários, com código, pedidos, faturamento, peças, clientes, ticket médio,
 * ranking de produtos (por comentários) e ranking de clientes (por faturamento).
 */
export function summarizeLive(comments: any[], productsByCode: Map<string, any>) {
  const prod = new Map<string, any>();
  const cli = new Map<string, any>();
  const orders = new Set<string>();
  let withCode = 0, revenue = 0, pieces = 0;
  for (const c of comments) {
    // Acumula por cliente (username sem @) quantos comentários fez
    const user = String(c.username || "").replace(/^@+/, "") || "desconhecido";
    const cs = cli.get(user) || { username: user, pieces: 0, revenue: 0, comments: 0 };
    cs.comments++;
    // Comentário com código: acumula por produto
    if (c.product_code) {
      withCode++;
      const code = String(c.product_code).toUpperCase();
      const p = productsByCode.get(code) || null;
      const ps = prod.get(code) || { code, product: p, comments: 0, buyers: 0, qty: 0, revenue: 0, buyerSet: new Set<string>() };
      ps.comments++;
      // Se virou venda: soma quantidade e valor (quantidade x preço atual do produto) no produto, na cliente e no total
      if (isSold(c)) {
        const q = c.matched_qty || 1;
        const v = q * Number(p?.price || 0);
        ps.qty += q; ps.revenue += v; ps.buyerSet.add(user);
        cs.pieces += q; cs.revenue += v;
        pieces += q; revenue += v;
        orders.add(c.order_id ? String(c.order_id) : `u:${user}`);
      }
      prod.set(code, ps);
    }
    cli.set(user, cs);
  }
  // Monta o resultado: só conta como cliente quem comprou ao menos 1 peça
  const buyers = [...cli.values()].filter((c) => c.pieces > 0);
  return {
    comments: comments.length, withCode, orders: orders.size, revenue, pieces,
    clients: buyers.length, ticket: buyers.length ? revenue / buyers.length : 0,
    products: [...prod.values()].map(({ buyerSet, ...p }) => ({ ...p, buyers: buyerSet.size })).sort((a, b) => b.comments - a.comments),
    clientsTop: buyers.sort((a, b) => b.revenue - a.revenue || b.pieces - a.pieces),
  };
}

/** Grava (uma vez só) o resumo da live que acabou de terminar. Falha aqui nunca derruba a sincronização. */
export async function saveLiveReport(supabase: any, tenantId: string, mediaId: string, startedAt: string | null, endedAt: string | null) {
  try {
    // Se o resumo dessa live já existe, não faz nada
    const { data: done } = await supabase.from("instagram_live_reports").select("id")
      .eq("tenant_id", tenantId).eq("media_id", mediaId).maybeSingle();
    if (done) return;
    // Busca os comentários da live (sem os ignorados)
    const { data: comments } = await supabase.from("instagram_live_comments")
      .select("username, product_code, comment_status, matched_qty, order_id")
      .eq("tenant_id", tenantId).eq("media_id", mediaId).eq("is_live", true)
      .or("comment_status.is.null,comment_status.neq.ignored").limit(20000);
    // Busca os produtos ativos da loja e guarda só os que apareceram nos comentários
    const codes = [...new Set((comments || []).map((c: any) => String(c.product_code || "").toUpperCase()).filter(Boolean))];
    const byCode = new Map<string, any>();
    if (codes.length) {
      const { data: prods } = await supabase.from("products").select("id, code, name, stock, price, image_url")
        .eq("tenant_id", tenantId).eq("is_active", true).limit(5000);
      for (const p of prods || []) {
        const k = String(p.code || "").toUpperCase();
        if (codes.includes(k) && !byCode.has(k)) byCode.set(k, p);
      }
    }
    // Calcula e grava o resumo; erro de "duplicado" (outra execução já gravou) é ignorado
    const summary = summarizeLive(comments || [], byCode);
    const { error } = await supabase.from("instagram_live_reports").insert({
      tenant_id: tenantId, media_id: mediaId, started_at: startedAt, ended_at: endedAt, summary,
    });
    if (error && !String(error.message).includes("duplicate")) console.warn("[ig-live-report] gravar:", error.message);
  } catch (e) {
    console.warn("[ig-live-report] erro:", (e as any)?.message ?? e);
  }
}
