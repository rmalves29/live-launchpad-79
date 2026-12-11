// Resumo fechado de uma live do Instagram, gravado em instagram_live_reports quando a live termina.
// Mesma conta do painel (src/components/instagram-vendas/data.ts → summarize): mantenha as duas iguais.
// deno-lint-ignore-file no-explicit-any

const SOLD = new Set(["added", "repeat_added", "processed", "order_created", "cart_added"]);
const isSold = (c: any) => !!c.product_code && (SOLD.has(String(c.comment_status)) || !!c.order_id);

export function summarizeLive(comments: any[], productsByCode: Map<string, any>) {
  const prod = new Map<string, any>();
  const cli = new Map<string, any>();
  const orders = new Set<string>();
  let withCode = 0, revenue = 0, pieces = 0;
  for (const c of comments) {
    const user = String(c.username || "").replace(/^@+/, "") || "desconhecido";
    const cs = cli.get(user) || { username: user, pieces: 0, revenue: 0, comments: 0 };
    cs.comments++;
    if (c.product_code) {
      withCode++;
      const code = String(c.product_code).toUpperCase();
      const p = productsByCode.get(code) || null;
      const ps = prod.get(code) || { code, product: p, comments: 0, buyers: 0, qty: 0, revenue: 0, buyerSet: new Set<string>() };
      ps.comments++;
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
    const { data: done } = await supabase.from("instagram_live_reports").select("id")
      .eq("tenant_id", tenantId).eq("media_id", mediaId).maybeSingle();
    if (done) return;
    const { data: comments } = await supabase.from("instagram_live_comments")
      .select("username, product_code, comment_status, matched_qty, order_id")
      .eq("tenant_id", tenantId).eq("media_id", mediaId).eq("is_live", true)
      .or("comment_status.is.null,comment_status.neq.ignored").limit(20000);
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
    const summary = summarizeLive(comments || [], byCode);
    const { error } = await supabase.from("instagram_live_reports").insert({
      tenant_id: tenantId, media_id: mediaId, started_at: startedAt, ended_at: endedAt, summary,
    });
    if (error && !String(error.message).includes("duplicate")) console.warn("[ig-live-report] gravar:", error.message);
  } catch (e) {
    console.warn("[ig-live-report] erro:", (e as any)?.message ?? e);
  }
}
