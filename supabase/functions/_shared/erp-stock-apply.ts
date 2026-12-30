// Estoque ERP → Cartzy: aplica no Cartzy os saldos lidos do ERP (usado pela conferência geral e pela leitura rápida da Olist).
//  - Estoque no Cartzy = saldo do ERP − o que o Cartzy já reservou e o ERP ainda não sabe (public.erp_pending_qty).
//  - Produto pai de variações não recebe estoque. Nunca cria nem apaga produto; liga só quando o SKU bate com UM produto.
//  - Trava de segurança até a primeira volta completa da loja (não deixa o ERP zerar a maior parte do estoque).
// Sem dependências de outros arquivos, para caber em qualquer função.
// deno-lint-ignore-file no-explicit-any

const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const norm = (v: any) => String(v ?? "").trim();

export async function pendingQtyOf(supabase: any, tenantId: string, erp: string, productIds: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!productIds.length) return out;
  const { data } = await supabase.rpc("erp_pending_qty", { p_tenant: tenantId, p_erp: erp, p_product_ids: productIds });
  for (const r of data || []) out.set(Number(r.product_id), Number(r.qty) || 0);
  return out;
}

export async function touchStockState(supabase: any, tenantId: string, erp: string, patch: Record<string, any>) {
  await supabase.from("erp_stock_sync_state").upsert({ tenant_id: tenantId, erp, ...patch, updated_at: new Date().toISOString() }, { onConflict: "tenant_id,erp" });
}

export type Entry = { pid: number; stock: number; saldo: number };
export type Ctx = { supabase: any; tenantId: string; erp: "bling" | "olist" | "bagy"; state: any; deadline: number };

export async function parentsAmong(supabase: any, tenantId: string, ids: number[]): Promise<Set<number>> {
  const out = new Set<number>();
  if (!ids.length) return out;
  const { data } = await supabase.from("products").select("parent_product_id").eq("tenant_id", tenantId).in("parent_product_id", ids);
  for (const r of data || []) out.add(Number(r.parent_product_id));
  return out;
}

export class PausedError extends Error {}

export async function applyEntries(ctx: Ctx, entries: Entry[]): Promise<number> {
  const { supabase, tenantId, erp, state } = ctx;
  if (!entries.length) return 0;
  const pais = await parentsAmong(supabase, tenantId, entries.map((e) => e.pid));
  const list = entries.filter((e) => !pais.has(e.pid));
  const pend = await pendingQtyOf(supabase, tenantId, erp, list.map((e) => e.pid));
  const targets = list.map((e) => ({ ...e, alvo: Math.max(0, Math.floor(e.saldo) - (pend.get(e.pid) || 0)) }));

  // trava de segurança antes da primeira volta completa
  if (!state.last_full_cycle_at && !state.safety_ack) {
    const comEstoque = targets.filter((t) => t.stock > 0);
    const zerariam = comEstoque.filter((t) => t.alvo === 0);
    if (zerariam.length >= 10 && zerariam.length > comEstoque.length * 0.5) {
      throw new PausedError(`O ${erp} zeraria ${zerariam.length} de ${comEstoque.length} produtos com estoque no Cartzy. Confira o depósito escolhido e libere a conferência.`);
    }
  }

  let changed = 0;
  const now = new Date().toISOString();
  for (const t of targets) {
    if (t.alvo === t.stock) continue;
    const { error } = await supabase.from("products").update({ stock: t.alvo, updated_at: now }).eq("id", t.pid).eq("tenant_id", tenantId);
    if (!error) changed++;
  }
  return changed;
}

// Olist/Bagy: acha o produto do Cartzy pelo id do ERP ou, se não ligado, pelo SKU (único); liga e aplica o saldo.
export async function matchAndApply(ctx: Ctx, rows: Array<{ ext: number; sku: string; saldo: number }>, col: "olist_product_id" | "bagy_variation_id") {
  const { supabase, tenantId } = ctx;
  if (!rows.length) return { changed: 0, linked: 0 };
  const byExt = new Map<number, any>();
  const { data: ligados } = await supabase.from("products").select(`id, stock, sku_erp, ${col}`).eq("tenant_id", tenantId).in(col, rows.map((r) => r.ext));
  for (const p of ligados || []) byExt.set(num(p[col]), p);
  const skus = [...new Set(rows.filter((r) => !byExt.has(r.ext) && r.sku).map((r) => r.sku))];
  const bySku = new Map<string, any[]>();
  if (skus.length) {
    const { data: same } = await supabase.from("products").select(`id, stock, sku_erp, ${col}`).eq("tenant_id", tenantId).in("sku_erp", skus);
    for (const p of same || []) { const k = norm(p.sku_erp).toLowerCase(); bySku.set(k, [...(bySku.get(k) || []), p]); }
  }
  let linked = 0;
  const entries: Entry[] = [];
  for (const r of rows) {
    let p = byExt.get(r.ext);
    if (!p && r.sku) {
      const c = bySku.get(r.sku.toLowerCase()) || [];
      if (c.length === 1 && !c[0][col]) {
        const { error } = await supabase.from("products").update({ [col]: r.ext }).eq("id", c[0].id).eq("tenant_id", tenantId).is(col, null);
        if (!error) { linked++; p = c[0]; }
      }
    }
    if (p) entries.push({ pid: Number(p.id), stock: num(p.stock), saldo: r.saldo });
  }
  const changed = await applyEntries(ctx, entries);
  return { changed, linked };
}
