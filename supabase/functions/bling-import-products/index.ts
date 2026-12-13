// Edge Function: bling-import-products
// Importa produtos do Bling para o Cartzy (nunca escreve no Bling).
// Ações:
//   preview: lista uma página de produtos do Bling (filtros: busca, loja) e diz o que é novo, o que já existe e o que já está vinculado.
//   import:  cria no Cartzy os produtos escolhidos (até 8 por chamada, por causa do limite de 3 req/s da API do Bling).
// Regras: produto com variação (formato V) vira um produto pai + um produto filho por variação; o saldo vem do depósito
// escolhido na integração; o código do Bling vai para sku_erp; produto que já existe é só vinculado, nunca sobrescrito.
// Outras ações: statuses (reconfere no Cartzy o status das linhas guardadas na tela) e apply_stock (grava o estoque do Bling após confirmação).
// Quem chama: a tela de importação de produtos do Bling no painel da loja.
// Banco: integration_bling (token, depósito e loja) e products. API externa: Bling v3 (produtos, saldos, lojas do produto).
// deno-lint-ignore-file no-explicit-any
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { authorizeTenantCaller, guardResponse } from "../_shared/auth-guard.ts";
import { makeProductCodeAllocator, insertWithFreshCode } from "../_shared/next-product-code.ts";
import { resolveBlingImage } from "../_shared/bling-image.ts";
import { blingAppCreds } from "../_shared/bling-app.ts";

/** Cabeçalhos CORS para a função poder ser chamada pelo navegador. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
/** Endereço base da API v3 do Bling. */
const BLING = "https://api.bling.com.br/Api/v3";
/** Quantidade de produtos por página pedida ao Bling. */
const PAGE_SIZE = 50;
/** Máximo de produtos importados por chamada. */
const MAX_IMPORT = 8;
const MAX_SCAN_PAGES = 60; // busca por trecho do nome: até 60 páginas de 50 produtos

/** Monta uma resposta JSON já com os cabeçalhos CORS. */
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
/** Espera alguns milissegundos. */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- token ----------
/** Renova o token do Bling com o refresh token e grava os novos tokens; devolve o novo token ou null se falhar. */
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

/** Devolve um token utilizável: se faltar menos de 5 minutos para vencer, tenta renovar (se falhar, usa o atual). */
async function validToken(supabase: any, integ: any): Promise<string | null> {
  if (integ.token_expires_at && new Date(integ.token_expires_at).getTime() - Date.now() < 5 * 60 * 1000) {
    return (await refreshToken(supabase, integ)) || integ.access_token;
  }
  return integ.access_token;
}

// ---------- chamadas ao Bling (3 req/s: espaçamento + nova tentativa no 429) ----------
/** GET na API do Bling com pausa de 380 ms antes de cada chamada e até 4 tentativas quando o Bling responde 429. */
async function blingGet(token: string, path: string): Promise<{ ok: boolean; status: number; data: any }> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    await sleep(380);
    const res = await fetch(`${BLING}${path}`, { headers: { 'enable-jwt': '1', Authorization: `Bearer ${token}`, Accept: "application/json" } });
    if (res.status === 429 && attempt < 4) { await sleep(1200 * attempt); continue; }
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }
  return { ok: false, status: 429, data: {} };
}

// Preço promocional do produto no Bling: fica na aba de lojas do produto (GET /produtos/lojas, campo precoPromocional).
// Vale o da loja escolhida na integração; sem loja escolhida, o menor promocional que seja menor que o preço normal.
// Devolve null quando não há promoção (ou se a consulta falhar: a importação segue só com o preço normal).
async function promoPrice(token: string, productId: number, regular: number, storeId: number): Promise<number | null> {
  try {
    const r = await blingGet(token, `/produtos/lojas?idProduto=${productId}${storeId ? `&idLoja=${storeId}` : ""}&limite=100`);
    if (!r.ok) return null;
    const rows: any[] = Array.isArray(r.data?.data) ? r.data.data : [];
    const promos = rows
      .map((x) => ({ promo: Number(x?.precoPromocional) || 0, base: Number(x?.preco) || regular }))
      .filter((x) => x.promo > 0 && x.promo < (x.base || regular));
    if (!promos.length) return null;
    return Math.round(Math.min(...promos.map((x) => x.promo)) * 100) / 100;
  } catch {
    return null;
  }
}

// Saldo disponível (virtual) de cada produto no depósito escolhido
// Recebe o depósito e a lista de IDs de produtos; devolve um mapa ID do produto -> saldo virtual naquele depósito.
async function depositBalances(token: string, depositId: number, ids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!ids.length) return out;
  const qs = ids.map((i) => `idsProdutos[]=${i}`).join("&");
  const r = await blingGet(token, `/estoques/saldos?${qs}`);
  if (!r.ok) return out;
  for (const s of r.data?.data || []) {
    const dep = (s.depositos || []).find((d: any) => String(d.id) === String(depositId));
    out.set(Number(s.produto?.id), Number(dep ? dep.saldoVirtual : 0) || 0);
  }
  return out;
}

// Lê o texto da variação do Bling e separa cor, tamanho e um rótulo legível.
// "Cor:Dourado;Tamanho:P" -> { color, size, label }
function parseVariation(raw: string) {
  const attrs: Record<string, string> = {};
  for (const part of String(raw || "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) attrs[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  const COLOR_KEYS = ["cor", "cores", "color", "colour"];
  const color = COLOR_KEYS.map((k) => attrs[k]).find(Boolean) || null;
  // Tamanho: chaves conhecidas; qualquer outro atributo que não seja cor (ex.: "Aros:15", "Medida:2m") também vira o tamanho,
  // senão a variação nasce sem tamanho e o cliente não consegue escolher.
  const SIZE_KEYS = ["tamanho", "tam", "size", "numero", "número", "aro", "aros", "medida", "medidas"];
  let size = SIZE_KEYS.map((k) => attrs[k]).find(Boolean) || null;
  if (!size) {
    const resto = Object.entries(attrs).filter(([k, v]) => v && !COLOR_KEYS.includes(k)).map(([, v]) => v);
    if (resto.length) size = resto.join(" / ");
  }
  // Nome sem "chave:valor" (ex.: só "P" ou "15"): é o próprio tamanho
  const bare = String(raw || "").trim();
  if (!size && !color && bare && !bare.includes(":")) size = bare;
  const values = Object.values(attrs).filter(Boolean);
  return { color, size, label: values.length ? values.join(" / ") : bare };
}

// ===== Seção: Ponto de entrada HTTP =====
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const tenantId = String(body.tenant_id || "");
    const action = String(body.action || "preview");
    if (!tenantId) return json({ error: "tenant_id obrigatório" }, 400);

    // Segurança: só o usuário da própria empresa (ou super admin) pode seguir
    const guard = await authorizeTenantCaller(req, supabase, tenantId);
    if (!guard.ok) return guardResponse(guard, corsHeaders);

    // ======================= STATUS NO CARTZY =======================
    // A lista da prévia fica guardada no navegador: aqui a tela confere de novo, só no Cartzy, o que já existe (produto apagado volta a ser "novo").
    if (action === "statuses") {
      const items: Array<{ bling_id: number; codigo: string }> = (Array.isArray(body.items) ? body.items : [])
        .slice(0, 400)
        .map((i: any) => ({ bling_id: Number(i?.bling_id), codigo: String(i?.codigo ?? "").trim() }))
        .filter((i: any) => Number.isFinite(i.bling_id) && i.bling_id > 0);
      if (!items.length) return json({ ok: true, statuses: [] });
      const ids = items.map((i) => i.bling_id);
      const quoted = items.filter((i) => i.codigo).map((i) => `"${i.codigo.replace(/"/g, "")}"`).join(",") || '"__sem_codigo__"';
      const byId = new Map<number, any>(), byCode = new Map<string, any>();
      const { data: linked } = await supabase.from("products").select("id, code, sku_erp, bling_product_id").eq("tenant_id", tenantId).in("bling_product_id", ids);
      for (const p of linked || []) byId.set(Number(p.bling_product_id), p);
      const { data: sameCode } = await supabase.from("products").select("id, code, sku_erp, bling_product_id").eq("tenant_id", tenantId).or(`code.in.(${quoted}),sku_erp.in.(${quoted})`);
      for (const p of sameCode || []) { if (p.code) byCode.set(String(p.code).toLowerCase(), p); if (p.sku_erp) byCode.set(String(p.sku_erp).toLowerCase(), p); }
      return json({
        ok: true,
        statuses: items.map((i) => {
          const l = byId.get(i.bling_id);
          const s = byCode.get(i.codigo.toLowerCase());
          return { bling_id: i.bling_id, status: l ? "vinculado" : s ? "existe" : "novo", cartzy_id: l?.id ?? s?.id ?? null };
        }),
      });
    }

    // ===== Seção: Integração, depósito e token (necessários para prévia, estoque e importação) =====
    const { data: integ } = await supabase.from("integration_bling").select("*").eq("tenant_id", tenantId).maybeSingle();
    if (!integ?.access_token || !integ.is_active) return json({ error: "Bling não autorizado ou inativo para esta empresa." }, 400);
    const depositId = Number(integ.bling_deposit_id) || 0;
    if (!depositId) return json({ error: "Escolha o depósito do estoque na integração do Bling antes de importar." }, 400);
    const token = await validToken(supabase, integ);
    if (!token) return json({ error: "Token do Bling expirado. Autorize o Bling novamente." }, 401);

    // ======================= PRÉVIA =======================
    if (action === "preview") {
      const page = Math.max(1, Math.floor(Number(body.page) || 1));
      const search = String(body.search || "").trim().slice(0, 80);
      const storeId = Number(body.store_id) || 0;
      // só_estoque (padrão): lista apenas o que tem saldo no depósito escolhido. Desligado: todos os produtos ativos do Bling.
      const onlyStock = body.only_stock !== false;
      // Bling v3 "criterio": 2 = só ativos (padrão), 5 = todos (ativos + inativos), com a caixinha "Incluir produtos inativos".
      const criterio = body.include_inactive === true ? 5 : 2;
      // Monta o filtro base da lista de produtos (quantidade por página, ativos/inativos, estoque e loja)
      let base = `/produtos?limite=${PAGE_SIZE}&criterio=${criterio}`;
      if (onlyStock) base += `&filtroSaldoEstoque=1&filtroSaldoEstoqueDeposito=${depositId}`;
      if (storeId) base += `&idLoja=${storeId}`;
      const path = `${base}&pagina=${page}`;
      let raw: any[] = [];
      let hasMore = false;
      // Sem busca: lê só a página pedida
      if (!search) {
        const list = await blingGet(token, path);
        if (!list.ok) {
          const msg = list.status === 401 ? "Token do Bling expirado. Autorize o Bling novamente." : list.data?.error?.description || `Erro ${list.status} ao listar produtos do Bling`;
          return json({ error: msg }, list.status === 401 ? 401 : 400);
        }
        raw = [...(list.data?.data || [])];
        hasMore = raw.length >= PAGE_SIZE;
      } else {
        // O filtro "nome" do Bling só casa o INÍCIO do nome ("kit" acha "Kit Londres"; "londres" não acha). Para buscar em qualquer parte
        // do nome ou do código, percorremos a lista (até MAX_SCAN_PAGES páginas) e filtramos aqui. Resultado único, sem paginação.
        const norm = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
        const words = norm(search).split(/\s+/).filter(Boolean);
        const matches = (p: any) => { const t = `${norm(p.nome)} ${norm(p.codigo)}`; return words.every((w) => t.includes(w)); };
        const seen = new Set<number>();
        const add = (items: any[]) => { for (const p of items) if (!seen.has(Number(p.id))) { seen.add(Number(p.id)); raw.push(p); } };
        const started = Date.now();
        for (let pg = 1; pg <= MAX_SCAN_PAGES && Date.now() - started < 100_000; pg++) {
          const l = await blingGet(token, `${base}&pagina=${pg}`);
          if (!l.ok) {
            if (pg === 1) {
              const msg = l.status === 401 ? "Token do Bling expirado. Autorize o Bling novamente." : l.data?.error?.description || `Erro ${l.status} ao listar produtos do Bling`;
              return json({ error: msg }, l.status === 401 ? 401 : 400);
            }
            break;
          }
          const items: any[] = l.data?.data || [];
          add(items.filter(matches));
          if (items.length < PAGE_SIZE) break;
        }
        // SKU exato fora do trecho percorrido
        const bySku = await blingGet(token, `${base}&pagina=1&codigos[]=${encodeURIComponent(search)}`);
        if (bySku.ok) add(bySku.data?.data || []);
        // Começo do nome direto no Bling (ex.: "Scrub Feminino Áurea"): acha mesmo quando o produto está além das
        // 60 páginas percorridas (lojas com milhares de variações). Com e sem o filtro de estoque, até 3 páginas cada.
        const plain = `/produtos?limite=${PAGE_SIZE}&criterio=${criterio}${storeId ? `&idLoja=${storeId}` : ""}`;
        for (const b of onlyStock ? [base, plain] : [base]) {
          for (let pg = 1; pg <= 3; pg++) {
            const byName = await blingGet(token, `${b}&pagina=${pg}&nome=${encodeURIComponent(search)}`);
            if (!byName.ok) break;
            const items: any[] = byName.data?.data || [];
            // sem filtro de estoque só entra o que tiver saldo (o kit é conferido abaixo pelo saldo virtual)
            add(b === plain ? items.filter((p: any) => p.formato === "E" || p.formato === "V") : items);
            if (items.length < PAGE_SIZE) break;
          }
        }
      }
      // KITS (produto com composição, formato "E"): não têm estoque próprio no Bling (o saldo vem das peças),
      // então o filtro "só com estoque" do Bling deixa todos de fora. Buscamos os kits à parte e, no modo
      // "só com estoque", mantemos os que dá para montar (saldo virtual > 0 no depósito).
      if (onlyStock) {
        try {
          let kitBase = `/produtos?limite=${PAGE_SIZE}&criterio=${criterio}&tipo=E`;
          if (storeId) kitBase += `&idLoja=${storeId}`;
          const kitPages = search ? Math.min(MAX_SCAN_PAGES, 10) : 1;
          const kits: any[] = [];
          for (let pg = search ? 1 : page; pg <= (search ? kitPages : page); pg++) {
            const kl = await blingGet(token, `${kitBase}&pagina=${pg}`);
            if (!kl.ok) break;
            const items: any[] = (kl.data?.data || []).filter((p: any) => p.formato === "E");
            kits.push(...items);
            if (!search && (kl.data?.data || []).length >= PAGE_SIZE) hasMore = true;
            if ((kl.data?.data || []).length < PAGE_SIZE) break;
          }
          let candidates = kits;
          if (search) {
            const norm = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
            const words = norm(search).split(/\s+/).filter(Boolean);
            candidates = kits.filter((p) => { const t = `${norm(p.nome)} ${norm(p.codigo)}`; return words.every((w) => t.includes(w)); });
          }
          if (candidates.length) {
            const kb = await depositBalances(token, depositId, candidates.map((p) => Number(p.id)));
            const seenIds = new Set(raw.map((p) => Number(p.id)));
            for (const k of candidates) if ((kb.get(Number(k.id)) ?? 0) > 0 && !seenIds.has(Number(k.id))) raw.push(k);
          }
        } catch (e) {
          console.warn("[bling-import-products] busca de kits falhou:", (e as any)?.message || e);
        }
      }

      // ===== Seção: Montagem das linhas da prévia =====
      // Produto sem código (SKU) no Bling também entra: o Cartzy gera o código C### e liga pelo ID do Bling.
      const named = (p: any) => String(p.nome || "").trim();
      let rows: any[] = raw.filter((p) => !p.idProdutoPai && named(p)).map((p) => ({ ...p, children_count: null as number | null }));

      // Com filtro de saldo (ou busca pelo SKU de uma variação), o Bling devolve as variações (filhos) e não o pai: montamos a linha do pai a partir dos filhos.
      {
        const kids = raw.filter((p) => p.idProdutoPai);
        const perParent = new Map<number, number>();
        for (const k of kids) perParent.set(Number(k.idProdutoPai), (perParent.get(Number(k.idProdutoPai)) || 0) + 1);
        const parentIds = [...perParent.keys()].filter((pid) => !rows.some((r) => Number(r.id) === pid));
        if (parentIds.length) {
          const pr = await blingGet(token, `/produtos?limite=${PAGE_SIZE}&criterio=5&${parentIds.map((i) => `idsProdutos[]=${i}`).join("&")}`);
          for (const p of pr.data?.data || []) {
            if (named(p)) rows.push({ ...p, children_count: perParent.get(Number(p.id)) || 0 });
          }
        }
      }
      const ignored = raw.length - rows.length;

      // ===== Seção: O que já existe no Cartzy (por ID do Bling ou por código) =====
      // o que já existe no Cartzy
      const ids = rows.map((p) => Number(p.id));
      const codes = rows.map((p) => String(p.codigo ?? "").trim()).filter(Boolean);
      const byId = new Map<number, any>(), byCode = new Map<string, any>();
      if (rows.length) {
        const quoted = codes.map((c) => `"${c.replace(/"/g, "")}"`).join(",");
        const { data: linked } = await supabase.from("products").select("id, code, sku_erp, bling_product_id").eq("tenant_id", tenantId).in("bling_product_id", ids);
        for (const p of linked || []) byId.set(Number(p.bling_product_id), p);
        const { data: sameCode } = codes.length
          ? await supabase.from("products").select("id, code, sku_erp, bling_product_id").eq("tenant_id", tenantId).or(`code.in.(${quoted}),sku_erp.in.(${quoted})`)
          : { data: [] as any[] };
        for (const p of sameCode || []) { if (p.code) byCode.set(String(p.code).toLowerCase(), p); if (p.sku_erp) byCode.set(String(p.sku_erp).toLowerCase(), p); }
      }

      // Saldo no depósito só para produtos simples (os com variação mostram o saldo nos filhos)
      const simpleIds = rows.filter((p) => p.formato !== "V").map((p) => Number(p.id));
      const balances = await depositBalances(token, depositId, simpleIds);

      // Linha final de cada produto mostrada na tela
      const out = rows.map((p) => {
        const id = Number(p.id);
        const linkedRow = byId.get(id);
        const sameRow = String(p.codigo ?? "").trim() ? byCode.get(String(p.codigo).trim().toLowerCase()) : undefined;
        return {
          bling_id: id,
          codigo: String(p.codigo ?? "").trim(),
          nome: String(p.nome).trim(),
          preco: Number(p.preco) || 0,
          formato: p.formato || "S",
          saldo: p.formato === "V" ? null : balances.get(id) ?? 0,
          children_count: p.children_count,
          imagem: p.imagemURL || null,
          status: linkedRow ? "vinculado" : sameRow ? "existe" : "novo",
          cartzy_id: linkedRow?.id ?? sameRow?.id ?? null,
        };
      });
      // 09/12/2026: a PRÉVIA NÃO GRAVA MAIS ESTOQUE. Antes, só abrir/paginar esta tela copiava o saldo do depósito do Bling para o
      // Cartzy (zerou 687 produtos da FL Semi Joias em 19/11). Agora a prévia só calcula as diferenças (stock_pending) e quem
      // grava é a ação "apply_stock", chamada pelo botão "Atualizar estoque com o Bling" depois da confirmação da loja.
      // Chave: produto já vinculado ao Bling (bling_product_id) ou com o mesmo código ERP (sku_erp = código do Bling).
      // Só considera produto cujo saldo o Bling devolveu (se a consulta de saldos falhar, nada entra) e nunca produto com variações.
      // ATENÇÃO: os campos stock_updated e stock_changed continuam na resposta, mas agora vêm sempre zerados/vazios.
      let stockUpdated = 0;
      const stockChanged: Array<{ bling_id: number; cartzy_id: number; de: number; para: number }> = [];
      const stockPending: Array<{ bling_id: number; cartzy_id: number; de: number; para: number; nome: string }> = [];
      const alvos = out.filter((r) => r.formato !== "V" && balances.has(r.bling_id) && (r.status === "vinculado" || r.status === "existe") && r.cartzy_id);
      if (alvos.length) {
        const { data: atuais } = await supabase.from("products").select("id, stock, sku_erp, bling_product_id").eq("tenant_id", tenantId).in("id", alvos.map((r) => r.cartzy_id));
        const atual = new Map<number, any>((atuais || []).map((p: any) => [Number(p.id), p]));
        for (const r of alvos) {
          const p = atual.get(Number(r.cartzy_id));
          if (!p) continue;
          const mesmaChave = Number(p.bling_product_id) === r.bling_id || (!!r.codigo && String(p.sku_erp || "").trim().toLowerCase() === r.codigo.toLowerCase());
          if (!mesmaChave) continue;
          const novo = Math.max(0, Math.floor(Number(r.saldo) || 0));
          if (Number(p.stock) === novo) continue;
          stockPending.push({ bling_id: r.bling_id, cartzy_id: Number(p.id), de: Number(p.stock) || 0, para: novo, nome: r.nome });
        }
      }
      return json({ ok: true, page, has_more: hasMore, ignored, deposit_id: depositId, only_stock: onlyStock, include_inactive: criterio === 5, rows: out, stock_updated: stockUpdated, stock_changed: stockChanged.slice(0, 50), stock_pending: stockPending });
    }

    // ======================= ATUALIZAR ESTOQUE (com confirmação da loja) =======================
    // Recebe as diferenças que a prévia mostrou e grava só as que continuam válidas: mesmo produto da loja, mesma chave do Bling
    // e estoque do Cartzy igual ao "de" da prévia (se mudou desde então, por venda por exemplo, aquele produto é pulado).
    if (action === "apply_stock") {
      const itens = (Array.isArray(body.changes) ? body.changes : []).slice(0, 500)
        .map((c: any) => ({ cartzy_id: Number(c.cartzy_id), bling_id: Number(c.bling_id), de: Number(c.de), para: Math.max(0, Math.floor(Number(c.para))) }))
        .filter((c: any) => c.cartzy_id > 0 && c.bling_id > 0 && Number.isFinite(c.de) && Number.isFinite(c.para));
      if (!itens.length) return json({ error: "Nenhuma alteração de estoque enviada." }, 400);
      const { data: atuais } = await supabase.from("products").select("id, stock, bling_product_id, sku_erp").eq("tenant_id", tenantId).in("id", itens.map((c: any) => c.cartzy_id));
      const atual = new Map<number, any>((atuais || []).map((p: any) => [Number(p.id), p]));
      let updated = 0, skipped = 0;
      for (const c of itens) {
        const p = atual.get(c.cartzy_id);
        // ATENÇÃO: quando o ID do Bling não confere, basta o produto ter algum código ERP para passar; o código não é comparado com o do Bling.
        if (!p || Number(p.stock) !== c.de || (Number(p.bling_product_id) !== c.bling_id && !p.sku_erp)) { skipped++; continue; }
        const { error: upErr } = await supabase.from("products").update({ stock: c.para }).eq("id", c.cartzy_id).eq("tenant_id", tenantId).eq("stock", c.de);
        if (upErr) skipped++; else updated++;
      }
      return json({ ok: true, stock_updated: updated, skipped });
    }

    // ======================= IMPORTAÇÃO =======================
    if (action === "import") {
      // Lê os IDs escolhidos (no máximo 8) e o tipo de venda (BAZAR, LIVE ou AMBOS; padrão AMBOS)
      const ids: number[] = (Array.isArray(body.bling_ids) ? body.bling_ids : []).map(Number).filter((n: number) => Number.isFinite(n) && n > 0).slice(0, MAX_IMPORT);
      if (!ids.length) return json({ error: "Nenhum produto selecionado." }, 400);
      const saleType = ["BAZAR", "LIVE", "AMBOS"].includes(String(body.sale_type)) ? String(body.sale_type) : "AMBOS";

      // SKU do sistema (code) = próxima sequência C001, C002...; o código do Bling fica só em sku_erp
      const nextCode = await makeProductCodeAllocator(supabase, tenantId);
      // mesmo código/SKU de um produto do Cartzy que ainda não tem ID do Bling: só vincula
      const findLinkable = async (codigo: string) => {
        const c = codigo.replace(/"/g, "");
        const { data } = await supabase.from("products").select("id, bling_product_id").eq("tenant_id", tenantId).is("bling_product_id", null).or(`code.eq."${c}",sku_erp.eq."${c}"`).limit(1);
        return data?.[0] || null;
      };

      const results: any[] = [];
      for (const id of ids) {
        try {
          // Já vinculado a este produto do Bling: não faz nada
          const { data: already } = await supabase.from("products").select("id").eq("tenant_id", tenantId).eq("bling_product_id", id).maybeSingle();
          if (already) { results.push({ bling_id: id, status: "ja_vinculado", cartzy_id: already.id }); continue; }

          // Lê o detalhe do produto no Bling e valida que tem nome
          const det = await blingGet(token, `/produtos/${id}`);
          if (!det.ok) { results.push({ bling_id: id, status: "erro", error: det.data?.error?.description || `Erro ${det.status} ao ler o produto no Bling` }); continue; }
          const d = det.data?.data || {};
          const codigo = String(d.codigo || "").trim();
          const nome = String(d.nome || "").trim();
          if (!nome) { results.push({ bling_id: id, status: "erro", error: "Produto sem nome no Bling." }); continue; }

          // Produto com variações vira pai + filhos; busca saldos, foto e situação (ativo/inativo)
          const isParent = d.formato === "V" && Array.isArray(d.variacoes) && d.variacoes.length > 0;
          const nodes: any[] = isParent ? d.variacoes : [d];
          const balances = await depositBalances(token, depositId, nodes.map((n) => Number(n.id)));
          const image = await resolveBlingImage(supabase, tenantId, id, d);
          const active = d.situacao !== "I";

          // vínculo com produto que já existe no Cartzy
          const link = codigo ? await findLinkable(codigo) : null;
          if (link) {
            await supabase.from("products").update({ bling_product_id: id, sku_erp: codigo, updated_at: new Date().toISOString() }).eq("id", link.id);
            results.push({ bling_id: id, status: "vinculado", cartzy_id: link.id, note: isParent ? "Variações não importadas: o produto já existia no Cartzy." : undefined });
            continue;
          }

          // Preços: o pai usa o menor preço das variações; o preço promocional vem do produto ou da aba de lojas do Bling
          const prices = nodes.map((n) => Number(n.preco) || 0).filter((n) => n > 0);
          const parentPrice = isParent ? (prices.length ? Math.min(...prices) : 0) : Number(d.preco) || 0;
          const stockOf = (nid: number) => Math.max(0, Math.floor(balances.get(nid) ?? 0));
          const storeForPromo = Number(integ.bling_store_id) || 0;
          const promoOf = (n: any, regular: number) => (Number(n?.precoPromocional) > 0 && Number(n.precoPromocional) < regular ? Number(n.precoPromocional) : null);
          const parentPromo = isParent ? null : (promoOf(d, parentPrice) ?? (await promoPrice(token, id, parentPrice, storeForPromo)));

          // Cria o produto principal com o próximo código livre do sistema
          const { data: parentRow, error: pErr } = await insertWithFreshCode(supabase, nextCode, {
            tenant_id: tenantId,
            name: nome.slice(0, 200),
            price: parentPrice,
            promotional_price: parentPromo,
            stock: isParent ? 0 : stockOf(id), // pai de variações fica sem estoque: ele fica oculto para venda
            is_active: active,
            image_url: image,
            sale_type: saleType,
            bling_product_id: id,
            sku_erp: codigo || null,
          });
          if (pErr || !parentRow) { results.push({ bling_id: id, status: "erro", error: pErr?.message || "Falha ao criar o produto" }); continue; }

          // Cria um produto filho para cada variação (cor/tamanho, preço, estoque e foto próprios)
          let children = 0;
          if (isParent) {
            for (const n of nodes) {
              const nid = Number(n.id);
              const ncode = String(n.codigo || "").trim(); // pode vir vazio: a variação fica ligada pelo ID do Bling
              const v = parseVariation(n.variacao?.nome || "");
              const childImg = (n.midia ? await resolveBlingImage(supabase, tenantId, nid, n) : null) || image;
              const { error: cErr } = await insertWithFreshCode(supabase, nextCode, {
                tenant_id: tenantId,
                name: `${nome} - ${v.label || ncode || nid}`.slice(0, 200),
                price: Number(n.preco) || parentPrice,
                promotional_price: promoOf(n, Number(n.preco) || parentPrice) ?? (await promoPrice(token, nid, Number(n.preco) || parentPrice, storeForPromo)),
                stock: stockOf(nid),
                is_active: n.situacao !== "I" && active,
                image_url: childImg,
                sale_type: saleType,
                color: v.color,
                size: v.size,
                parent_product_id: parentRow.id,
                bling_product_id: nid,
                sku_erp: ncode || null,
              });
              if (!cErr) children++;
              else console.error("[bling-import-products] variação não criada:", ncode || nid, cErr?.message);
            }
          }
          results.push({ bling_id: id, status: "criado", cartzy_id: parentRow.id, children });
        } catch (e) {
          results.push({ bling_id: id, status: "erro", error: String((e as any)?.message || e) });
        }
      }
      return json({ ok: true, results });
    }

    // Nenhuma ação conhecida foi pedida
    return json({ error: "Ação inválida" }, 400);
  } catch (e) {
    console.error("[bling-import-products]", e);
    return json({ error: String((e as any)?.message || e) }, 500);
  }
});
