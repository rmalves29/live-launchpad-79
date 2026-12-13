import { makeProductCodeAllocator } from "./next-product-code.ts";
import { blingAppCreds, cartzyBlingApp } from "./bling-app.ts";
// Sincronização Bling → Cartzy disparada pelos avisos (webhooks) de produto e de estoque.
// Regras:
//  - Só mexe em produto que já está vinculado (products.bling_product_id). Nunca cria produto solto nem apaga nada.
//  - Estoque: sempre lê o saldo ATUAL do depósito escolhido na API (não confia no corpo do aviso, que pode chegar repetido/fora de ordem).
//  - Produto: atualiza nome, ativo/inativo e SKU ERP. NÃO mexe em código "C", preço, preço promocional, foto nem tipo de venda.
//  - Variações: nova variação no Bling vira filho no Cartzy; variação removida no Bling é só desativada no Cartzy.
// Quem usa: bling-webhook (avisos), erp-stock-reconcile (cron de estoque), bling-sweep-deleted (cron) e next-product-code.ts.
// Tabelas: integration_bling, products, erp_stock_sync_state; função do banco erp_pending_qty.
// deno-lint-ignore-file no-explicit-any

// Endereço da API v3 do Bling e pausa simples.
const BLING = "https://api.bling.com.br/Api/v3";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- assinatura ----------
// Calcula a assinatura HMAC-SHA256 (em hexadecimal) do corpo recebido.
async function hmacHex(secret: string, raw: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Compara dois textos sem vazar tempo (evita adivinhar a assinatura pela demora da resposta).
function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// O Bling assina o corpo com o client secret do aplicativo (header X-Bling-Signature-256: sha256=<hmac>).
// Duas lojas podem usar o MESMO aplicativo (mesmo secret): aí a assinatura bate nas duas e quem decide é o
// companyId do aviso (integration_bling.bling_company_id). Sem como decidir, recusa — nunca entrega o aviso
// de uma loja para outra (foi o que aconteceu com Mania de Mulher × Ela Up em 16/11/2026).
export async function findIntegrationBySignature(supabase: any, raw: string, header: string | null, companyId?: string | null): Promise<any | null> {
  const sig = String(header || "").replace(/^sha256=/i, "").trim().toLowerCase();
  if (!sig) return null;
  // Aplicativo único do Cartzy (conexão com um clique): a assinatura é a mesma para todas as lojas que o usam,
  // então quem decide é SEMPRE o companyId do aviso. Nunca entrega sem ter certeza da loja.
  const app = cartzyBlingApp();
  if (app && sameString(await hmacHex(app.client_secret, raw), sig)) {
    return await findCartzyAppIntegration(supabase, String(companyId || "").trim());
  }
  const { data: list } = await supabase.from("integration_bling").select("*").eq("is_active", true).not("client_secret", "is", null);
  const matches: any[] = [];
  for (const integ of list || []) {
    if (sameString(await hmacHex(String(integ.client_secret), raw), sig)) matches.push(integ);
  }
  const company = String(companyId || "").trim();
  if (company) {
    const exact = matches.find((i) => i.bling_company_id && String(i.bling_company_id) === company);
    if (exact) return exact;
    // empresa já cadastrada em outra integração: não é nenhuma destas
    const others = matches.filter((i) => !i.bling_company_id || String(i.bling_company_id) === company);
    return others.length === 1 ? others[0] : null;
  }
  return matches.length === 1 ? matches[0] : null;
}

// Loja do aviso assinado pelo aplicativo do Cartzy.
// 1) companyId já gravado numa integração 'cartzy' ativa → é ela.
// 2) Empresa ainda não gravada em nenhuma integração e só UMA loja 'cartzy' ativa sem empresa → aprende e grava.
// 3) Qualquer outro caso → recusa (null).
async function findCartzyAppIntegration(supabase: any, company: string): Promise<any | null> {
  if (!company) return null;
  const { data: exact } = await supabase.from("integration_bling").select("*")
    .eq("is_active", true).eq("app_mode", "cartzy").eq("bling_company_id", company).limit(2);
  if (exact && exact.length === 1) return exact[0];
  if (exact && exact.length > 1) return null;
  const { data: claimed } = await supabase.from("integration_bling").select("tenant_id").eq("bling_company_id", company).limit(1);
  if (claimed && claimed.length) return null; // empresa de outra loja (ou de integração desativada)
  const { data: pending } = await supabase.from("integration_bling").select("*")
    .eq("is_active", true).eq("app_mode", "cartzy").is("bling_company_id", null).limit(2);
  if (!pending || pending.length !== 1) return null;
  const integ = pending[0];
  const { error } = await supabase.from("integration_bling").update({ bling_company_id: company })
    .eq("id", integ.id).is("bling_company_id", null);
  if (error) return null;
  console.log(`[bling] empresa ${company} aprendida pelo primeiro aviso: tenant=${integ.tenant_id}`);
  return { ...integ, bling_company_id: company };
}

// Diagnóstico de assinatura inválida (só para o registro, nunca autoriza nada):
// diz se o aviso veio sem assinatura ou se ela bate com o secret de uma integração DESATIVADA
// — o caso típico é a loja ter reconectado o Bling com outro aplicativo e os avisos seguirem no app antigo.
export async function diagnoseSignature(supabase: any, raw: string, header: string | null): Promise<Record<string, unknown>> {
  const sig = String(header || "").replace(/^sha256=/i, "").trim().toLowerCase();
  if (!sig) return { motivo: "sem_assinatura" };
  const app = cartzyBlingApp();
  if (app && sameString(await hmacHex(app.client_secret, raw), sig)) return { motivo: "app_cartzy_empresa_nao_identificada" };
  const { data: ativas } = await supabase.from("integration_bling").select("tenant_id, client_secret").eq("is_active", true).not("client_secret", "is", null);
  const iguais: string[] = [];
  for (const integ of ativas || []) {
    if (sameString(await hmacHex(String(integ.client_secret), raw), sig)) iguais.push(integ.tenant_id);
  }
  if (iguais.length > 1) return { motivo: "app_compartilhado_sem_empresa_cadastrada", tenants: iguais };
  const { data: list } = await supabase.from("integration_bling").select("tenant_id, client_secret").eq("is_active", false).not("client_secret", "is", null);
  for (const integ of list || []) {
    if (sameString(await hmacHex(String(integ.client_secret), raw), sig)) return { motivo: "app_de_integracao_desativada", tenant_id: integ.tenant_id };
  }
  return { motivo: "app_desconhecido" };
}

// ---------- token + chamadas ----------
// Renova o token de acesso com o refresh token (aplicativo do Cartzy ou da loja) e grava o novo token; null se falhar.
async function refreshToken(supabase: any, integ: any): Promise<string | null> {
  if (!integ.refresh_token || !blingAppCreds(integ)) return null;
  try {
    const res = await fetch(`${BLING}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", 'enable-jwt': '1', Authorization: `Basic ${btoa(`${blingAppCreds(integ)!.client_id}:${blingAppCreds(integ)!.client_secret}`)}` },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: integ.refresh_token }),
    });
    if (!res.ok) return null;
    const t = await res.json();
    await supabase.from("integration_bling").update({
      access_token: t.access_token,
      refresh_token: t.refresh_token,
      token_expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("tenant_id", integ.tenant_id);
    return t.access_token;
  } catch {
    return null;
  }
}
/** Devolve um token válido: se faltam menos de 5 min para vencer, tenta renovar (se falhar, usa o atual). */
export async function validToken(supabase: any, integ: any): Promise<string | null> {
  if (integ.token_expires_at && new Date(integ.token_expires_at).getTime() - Date.now() < 5 * 60 * 1000) {
    return (await refreshToken(supabase, integ)) || integ.access_token;
  }
  return integ.access_token;
}

/** GET na API do Bling com pausa de 380ms antes de cada chamada e até 4 tentativas quando vem 429 (limite de chamadas). */
export async function blingGet(token: string, path: string): Promise<{ ok: boolean; status: number; data: any }> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    await sleep(380);
    const res = await fetch(`${BLING}${path}`, { headers: { 'enable-jwt': '1', Authorization: `Bearer ${token}`, Accept: "application/json" } });
    if (res.status === 429 && attempt < 4) { await sleep(1200 * attempt); continue; }
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }
  return { ok: false, status: 429, data: {} };
}

/** Saldo virtual de cada produto no depósito informado (mapa id do produto no Bling -> saldo); vazio se a chamada falhar. */
export async function depositBalances(token: string, depositId: number, ids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!ids.length) return out;
  const r = await blingGet(token, `/estoques/saldos?${ids.map((i) => `idsProdutos[]=${i}`).join("&")}`);
  if (!r.ok) return out;
  for (const s of r.data?.data || []) {
    const dep = (s.depositos || []).find((d: any) => String(d.id) === String(depositId));
    out.set(Number(s.produto?.id), Number(dep ? dep.saldoVirtual : 0) || 0);
  }
  return out;
}

// Lê o texto da variação do Bling (ex.: "Cor:Azul;Tamanho:M") e separa cor, tamanho e um rótulo para o nome.
function parseVariation(raw: string) {
  const attrs: Record<string, string> = {};
  for (const part of String(raw || "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) attrs[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  const color = attrs["cor"] || attrs["color"] || null;
  const size = attrs["tamanho"] || attrs["size"] || attrs["numero"] || attrs["número"] || null;
  const values = Object.values(attrs).filter(Boolean);
  return { color, size, label: values.length ? values.join(" / ") : String(raw || "").trim() };
}

// Produto excluído no Bling: no Cartzy fica desativado (pedidos antigos continuam mostrando) e com estoque zerado.
// Se for o produto pai, as variações (filhos) também são desativadas e zeradas.
async function retireLinkedProducts(supabase: any, tenantId: string, blingIds: number[]): Promise<number> {
  const now = new Date().toISOString();
  const patch = { is_active: false, stock: 0, updated_at: now };
  const { data: rows } = await supabase.from("products").update(patch).eq("tenant_id", tenantId).in("bling_product_id", blingIds).select("id");
  const ids = (rows || []).map((r: any) => r.id);
  if (ids.length) await supabase.from("products").update(patch).eq("tenant_id", tenantId).in("parent_product_id", ids);
  return ids.length;
}

// Varredura: pede ao Bling a lista de produtos EXCLUÍDOS (criterio=4) e desativa/zera no Cartzy os que estão ligados.
// Cobre exclusões cujo aviso (product.deleted) não chegou. Percorre a lista inteira, não só uma amostra.
export async function sweepDeletedProducts(supabase: any, integ: any, token: string, maxPages = 40): Promise<{ excluidos_no_bling: number; retired: number }> {
  const tenantId = integ.tenant_id;
  const deleted: number[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await blingGet(token, `/produtos?limite=100&pagina=${page}&criterio=4&tipo=T`);
    if (!r.ok) break;
    const rows: any[] = r.data?.data || [];
    for (const p of rows) deleted.push(Number(p.id));
    if (!rows.length) break; // o Bling pode devolver menos de 100 por página: só para quando vier vazia
  }
  let retired = 0;
  for (let i = 0; i < deleted.length; i += 200) {
    const chunk = deleted.slice(i, i + 200);
    // só mexe no que ainda está ativo ou com estoque (evita regravar tudo a cada hora)
    const { data: pend } = await supabase.from("products").select("bling_product_id").eq("tenant_id", tenantId).in("bling_product_id", chunk).or("is_active.eq.true,stock.gt.0");
    const ids = [...new Set<number>((pend || []).map((p: any) => Number(p.bling_product_id)))];
    if (ids.length) retired += await retireLinkedProducts(supabase, tenantId, ids);
  }
  return { excluidos_no_bling: deleted.length, retired };
}

// ---------- depósito: o escolhido na integração ou, se a loja não escolheu, o padrão do Bling ----------
const defaultDepositCache = new Map<string, { id: number; at: number }>();
export async function effectiveDepositId(integ: any, token: string): Promise<{ id: number; source: "escolhido" | "padrao_bling" | "nenhum" }> {
  const chosen = Number(integ.bling_deposit_id) || 0;
  if (chosen) return { id: chosen, source: "escolhido" };
  const hit = defaultDepositCache.get(integ.tenant_id);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return { id: hit.id, source: hit.id ? "padrao_bling" : "nenhum" };
  const r = await blingGet(token, `/depositos?limite=100`);
  const list: any[] = r.ok ? r.data?.data || [] : [];
  const ativos = list.filter((d) => d?.situacao === undefined || Number(d.situacao) === 1);
  const dep = ativos.find((d) => d?.padrao === true) || (ativos.length === 1 ? ativos[0] : null);
  const id = Number(dep?.id) || 0;
  if (r.ok) defaultDepositCache.set(integ.tenant_id, { id, at: Date.now() });
  return { id, source: id ? "padrao_bling" : "nenhum" };
}

// ---------- ligação automática: produto do Cartzy sem bling_product_id, achado pelo código ----------
// Procura no Cartzy um único produto (que não seja pai de variações) com sku_erp ou code igual ao código do Bling.
// Se achar exatamente um, grava o bling_product_id. Código repetido em mais de um produto: não adivinha.
export async function linkByCode(supabase: any, tenantId: string, blingId: number, codigo: string): Promise<any | null> {
  const code = String(codigo || "").trim();
  if (!code || !blingId) return null;
  const { data: cands } = await supabase
    .from("products")
    .select("id, stock, bling_product_id")
    .eq("tenant_id", tenantId)
    .or(`sku_erp.eq.${JSON.stringify(code)},code.eq.${JSON.stringify(code)}`)
    .limit(3);
  const livres = (cands || []).filter((c: any) => !c.bling_product_id || Number(c.bling_product_id) === blingId);
  if (livres.length !== 1 || (cands || []).length !== 1) return null;
  const p = livres[0];
  const { count } = await supabase.from("products").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("parent_product_id", p.id);
  if (count) return null; // produto pai de variações não recebe estoque próprio
  if (!p.bling_product_id) {
    await supabase.from("products").update({ bling_product_id: blingId, updated_at: new Date().toISOString() }).eq("id", p.id).eq("tenant_id", tenantId).is("bling_product_id", null);
  }
  return { id: p.id, stock: p.stock };
}

// Saldo que o Cartzy deve mostrar = saldo do ERP menos o que já está reservado no Cartzy e o ERP ainda não sabe.
export async function pendingQty(supabase: any, tenantId: string, erp: string, productIds: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!productIds.length) return out;
  const { data } = await supabase.rpc("erp_pending_qty", { p_tenant: tenantId, p_erp: erp, p_product_ids: productIds });
  for (const r of data || []) out.set(Number(r.product_id), Number(r.qty) || 0);
  return out;
}

/** Grava/atualiza o estado da sincronização de estoque do ERP da loja (ex.: quando houve a última mudança). */
export async function touchErpState(supabase: any, tenantId: string, erp: string, patch: Record<string, any>) {
  await supabase.from("erp_stock_sync_state").upsert({ tenant_id: tenantId, erp, ...patch, updated_at: new Date().toISOString() }, { onConflict: "tenant_id,erp" });
}

// ---------- aviso de ESTOQUE ----------
// Atualiza o estoque de um produto ligado: confere o depósito, liga pelo código se ainda não estiver ligado,
// lê o saldo atual na API, desconta o que está reservado no Cartzy e grava. Devolve um texto curto do que aconteceu.
export async function syncStockEvent(supabase: any, integ: any, token: string, data: any): Promise<string> {
  const blingId = Number(data?.produto?.id ?? data?.idProduto ?? data?.id);
  if (!blingId) return "sem_id_do_produto";
  const dep = await effectiveDepositId(integ, token);
  if (!dep.id) return "sem_deposito_escolhido";
  const evDep = Number(data?.deposito?.id) || 0;
  if (evDep && evDep !== dep.id) return "outro_deposito";

  let { data: p } = await supabase.from("products").select("id, stock").eq("tenant_id", integ.tenant_id).eq("bling_product_id", blingId).maybeSingle();
  let linked = false;
  if (!p) {
    // não ligado: lê o código no Bling e tenta ligar pelo SKU/código do Cartzy
    const det = await blingGet(token, `/produtos/${blingId}`);
    if (!det.ok) return `produto_nao_vinculado (erro_ao_ler_${det.status})`;
    p = await linkByCode(supabase, integ.tenant_id, blingId, det.data?.data?.codigo);
    if (!p) return "produto_nao_vinculado";
    linked = true;
  }

  const bal = await depositBalances(token, dep.id, [blingId]);
  if (!bal.has(blingId)) return "saldo_nao_encontrado";
  const pend = (await pendingQty(supabase, integ.tenant_id, "bling", [Number(p.id)])).get(Number(p.id)) || 0;
  const novo = Math.max(0, Math.floor(bal.get(blingId) as number) - pend);
  if (novo === Number(p.stock)) return linked ? "ligado_estoque_ja_igual" : "estoque_ja_igual";
  const { error } = await supabase.from("products").update({ stock: novo, updated_at: new Date().toISOString() }).eq("id", p.id);
  if (!error) await touchErpState(supabase, integ.tenant_id, "bling", { last_change_at: new Date().toISOString() });
  return error ? `erro:${error.message}` : `${linked ? "ligado; " : ""}estoque ${p.stock} -> ${novo}${pend ? ` (reservado ${pend})` : ""}`;
}

// ---------- aviso de PRODUTO ----------
// Aplica a mudança de um produto do Bling: excluído vira desativado e zerado; senão atualiza nome, ativo e SKU ERP
// do produto pai e cria/atualiza/desativa as variações. Devolve um resumo das mudanças.
export async function syncProductEvent(supabase: any, integ: any, token: string, eventName: string, data: any): Promise<string> {
  const tenantId = integ.tenant_id;
  const evId = Number(data?.id ?? data?.produto?.id);
  if (!evId) return "sem_id_do_produto";
  const now = new Date().toISOString();

  if (eventName.endsWith(".deleted")) {
    const n = await retireLinkedProducts(supabase, tenantId, [evId]);
    return n ? `produto_desativado_estoque_zerado (${n})` : "produto_nao_vinculado";
  }

  const det = await blingGet(token, `/produtos/${evId}`);
  if (!det.ok) return `erro_ao_ler_produto_${det.status}`;
  let root = det.data?.data || {};
  // aviso de uma variação: trabalha a partir do produto pai
  const parentBlingId = Number(root?.variacao?.produtoPai?.id) || 0;
  if (parentBlingId) {
    const pr = await blingGet(token, `/produtos/${parentBlingId}`);
    if (!pr.ok) return `erro_ao_ler_pai_${pr.status}`;
    root = pr.data?.data || {};
  }
  const rootId = Number(root?.id) || evId;
  // situacao "E" = excluído no Bling (o produto continua legível na API): desativa e zera, como no aviso .deleted
  if (root.situacao === "E") {
    const n = await retireLinkedProducts(supabase, tenantId, [rootId]);
    return n ? `produto_excluido_no_bling: desativado e estoque zerado (${n})` : "produto_nao_vinculado";
  }

  const { data: localRoot } = await supabase.from("products").select("id, name, is_active, sku_erp, sale_type, image_url").eq("tenant_id", tenantId).eq("bling_product_id", rootId).maybeSingle();
  if (!localRoot) return "produto_nao_vinculado";

  // Compara nome, ativo/inativo e código do pai e só grava o que mudou.
  const changes: string[] = [];
  const nome = String(root.nome || "").trim();
  const codigo = String(root.codigo || "").trim();
  const active = root.situacao !== "I";
  const patch: Record<string, any> = {};
  if (nome && nome !== localRoot.name) { patch.name = nome.slice(0, 200); changes.push("nome"); }
  if (active !== localRoot.is_active) { patch.is_active = active; changes.push(active ? "ativado" : "desativado"); }
  if (codigo && codigo !== localRoot.sku_erp) { patch.sku_erp = codigo; changes.push("sku_erp"); }
  if (Object.keys(patch).length) await supabase.from("products").update({ ...patch, updated_at: now }).eq("id", localRoot.id);

  // variações: nova entra, mudança de nome/atributo atualiza, removida é desativada
  const blingKids: any[] = root.formato === "V" && Array.isArray(root.variacoes) ? root.variacoes : [];
  if (blingKids.length) {
    const { data: kids } = await supabase.from("products").select("id, bling_product_id, name, size, color, is_active, sku_erp").eq("tenant_id", tenantId).eq("parent_product_id", localRoot.id);
    const byBling = new Map<number, any>((kids || []).filter((k: any) => k.bling_product_id).map((k: any) => [Number(k.bling_product_id), k]));
    // ATENÇÃO: aqui usa só o depósito escolhido na integração; sem escolha, a variação nova nasce com estoque 0
    // (o aviso de estoque usa também o depósito padrão do Bling).
    const depositId = Number(integ.bling_deposit_id) || 0;
    const baseName = nome || localRoot.name;

    const missing = blingKids.filter((k) => !byBling.has(Number(k.id)));
    const balances = missing.length && depositId ? await depositBalances(token, depositId, missing.map((k) => Number(k.id))) : new Map<number, number>();

    // Para cada variação do Bling: atualiza a que já existe no Cartzy ou cria uma nova.
    for (const k of blingKids) {
      const kid = Number(k.id);
      const v = parseVariation(k.variacao?.nome || "");
      const kname = `${baseName} - ${v.label || k.codigo}`.slice(0, 200);
      const kcode = String(k.codigo || "").trim();
      const local = byBling.get(kid);
      if (local) {
        const kpatch: Record<string, any> = {};
        if (kname !== local.name) kpatch.name = kname;
        if ((v.size || null) !== (local.size || null)) kpatch.size = v.size;
        if ((v.color || null) !== (local.color || null)) kpatch.color = v.color;
        const kActive = k.situacao !== "I";
        if (kActive && !local.is_active) kpatch.is_active = true;
        if (!kActive && local.is_active) kpatch.is_active = false;
        if (kcode && kcode !== local.sku_erp) kpatch.sku_erp = kcode;
        if (Object.keys(kpatch).length) {
          await supabase.from("products").update({ ...kpatch, updated_at: now }).eq("id", local.id);
          changes.push(`variacao ${kcode || kid} atualizada`);
        }
      } else {
        // variação nova no Bling: cria o filho com o próximo SKU do sistema (C###); o código do Bling vai em sku_erp
        const code = (await makeProductCodeAllocator(supabase, tenantId))();
        const { error } = await supabase.from("products").insert({
          tenant_id: tenantId,
          code,
          name: kname,
          price: Number(k.preco) || Number(root.preco) || 0,
          stock: Math.max(0, Math.floor(balances.get(kid) ?? 0)),
          is_active: k.situacao !== "I",
          image_url: k.midia?.imagens?.externas?.[0]?.link || localRoot.image_url || null,
          sale_type: localRoot.sale_type,
          color: v.color,
          size: v.size,
          parent_product_id: localRoot.id,
          bling_product_id: kid,
          sku_erp: kcode || null,
        });
        if (!error) changes.push(`variacao ${kcode || kid} criada`);
      }
    }
    // variação que saiu do Bling: só desativa (pedidos antigos podem usar o produto)
    const blingIds = new Set(blingKids.map((k) => Number(k.id)));
    for (const [bid, local] of byBling) {
      if (!blingIds.has(bid) && local.is_active) {
        await supabase.from("products").update({ is_active: false, stock: 0, updated_at: now }).eq("id", local.id);
        changes.push(`variacao ${local.sku_erp || bid} desativada`);
      }
    }
  }
  return changes.length ? changes.join("; ") : "sem_mudancas";
}
