// Olist ERP (Tiny, API v3): escrita de produtos do Cartzy no ERP (cadastro de produto simples e preço) e leitura das
// formas de envio. Usado pelo envio de pedido (produto sem vínculo) e pela função olist-push-products.
//
// Quem usa: Edge Functions olist-orders e olist-push-products. Tabela: products (vínculo olist_product_id).
// Chamadas à Olist passam por _shared/olist.ts (token, limite e novas tentativas).
// deno-lint-ignore-file no-explicit-any
import { olistErrorMessage, olistRequest } from "./olist.ts";
import { productBody, type TinyForma } from "./olist-map.ts";

// Ajudantes: pausa, número seguro e texto de erro (junta os detalhes que a Olist devolve, até 400 caracteres)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const errText = (r: { status: number; data: any }, what: string) => {
  const det = Array.isArray(r.data?.detalhes) ? r.data.detalhes.map((d: any) => d?.mensagem || d?.campo).filter(Boolean).join("; ") : "";
  const msg = olistErrorMessage(r.status, r.data, what);
  return (det ? `${msg} (${det})` : msg).slice(0, 400);
};

/**
 * Vincula ou cadastra no Tiny um produto (ou variação) do Cartzy. Ordem: vínculo salvo; produto com o mesmo código no
 * Tiny (só vincula); senão cadastra como produto simples, sem estoque inicial. Grava products.olist_product_id.
 */
export async function linkOrCreateOlistProduct(supabase: any, tenantId: string, productId: number, create: boolean): Promise<{ id?: number; created?: boolean; error?: string }> {
  // Busca o produto no Cartzy; se já tem vínculo, devolve o id vinculado
  const { data: p } = await supabase.from("products")
    .select("id, code, sku_erp, name, color, size, price, promotional_price, image_url, parent_product_id, olist_product_id")
    .eq("id", productId).eq("tenant_id", tenantId).maybeSingle();
  if (!p) return { error: "Produto não encontrado no Cartzy" };
  if (num(p.olist_product_id)) return { id: num(p.olist_product_id) };
  const code = String(p.sku_erp || p.code || "").trim();
  if (!code) return { error: `Produto ${p.name || p.id} sem código` };

  // Procura no Tiny um produto com o mesmo código; se achar, só grava o vínculo
  const f = await olistRequest(supabase, tenantId, "GET", `/produtos?codigo=${encodeURIComponent(code)}&limit=1`);
  const found = num((f.data?.itens || [])[0]?.id);
  if (found) {
    await supabase.from("products").update({ olist_product_id: found }).eq("id", p.id).eq("tenant_id", tenantId);
    return { id: found };
  }
  if (!create) return { error: `Produto ${code} não existe no Olist` };

  // Variação usa o nome do produto pai na descrição; depois cadastra no Tiny e grava o vínculo
  let parentName: string | null = null;
  if (p.parent_product_id) {
    const { data: parent } = await supabase.from("products").select("name").eq("id", p.parent_product_id).eq("tenant_id", tenantId).maybeSingle();
    parentName = parent?.name || null;
  }
  const body = productBody(p, parentName);
  if (!body) return { error: `Produto ${p.name || p.id} sem código` };
  const c = await olistRequest(supabase, tenantId, "POST", "/produtos", body);
  const id = num(c.data?.id);
  if (!c.ok || !id) return { error: errText(c, `o cadastro do produto ${code}`) };
  await supabase.from("products").update({ olist_product_id: id }).eq("id", p.id).eq("tenant_id", tenantId);
  return { id, created: true };
}

/** Atualiza no Tiny o preço (e o promocional) de um produto já vinculado. */
export async function pushOlistPrice(supabase: any, tenantId: string, p: { olist_product_id: unknown; price: unknown; promotional_price: unknown }): Promise<{ ok: boolean; error?: string }> {
  const preco = Math.round(num(p.price) * 100) / 100;
  if (!num(p.olist_product_id) || preco <= 0) return { ok: false, error: "Sem vínculo ou sem preço" };
  const promo = Math.round(num(p.promotional_price) * 100) / 100;
  const r = await olistRequest(supabase, tenantId, "PUT", `/produtos/${num(p.olist_product_id)}/preco`, {
    preco, precoPromocional: promo > 0 && promo < preco ? promo : null,
  });
  return r.ok ? { ok: true } : { ok: false, error: errText(r, "a atualização do preço") };
}

/** Formas de envio habilitadas no Tiny, cada uma com as formas de frete (1 leitura da lista + 1 por forma). */
export async function loadTinyShipping(supabase: any, tenantId: string): Promise<{ formas: TinyForma[]; error?: string }> {
  const list = await olistRequest(supabase, tenantId, "GET", "/formas-envio?limit=100");
  if (!list.ok) return { formas: [], error: errText(list, "a leitura das formas de envio") };
  const formas: TinyForma[] = [];
  // No máximo 25 formas; pula as desativadas (situação 2) e espera 250 ms entre leituras (limite da Olist)
  for (const f of (list.data?.itens || []).slice(0, 25)) {
    if (String(f?.situacao ?? "1") === "2") continue;
    const d = await olistRequest(supabase, tenantId, "GET", `/formas-envio/${num(f.id)}`);
    await sleep(250);
    formas.push({
      id: num(f.id),
      nome: String(f.nome || d.data?.nome || `Forma ${f.id}`),
      formasFrete: (d.ok && Array.isArray(d.data?.formasFrete) ? d.data.formasFrete : [])
        .map((x: any) => ({ id: num(x.id), nome: String(x.nome || ""), codigo: x.codigo ?? null, codigoExterno: x.codigoExterno ?? null }))
        .filter((x: any) => x.id > 0),
    });
  }
  return { formas };
}
