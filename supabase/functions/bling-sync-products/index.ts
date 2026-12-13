/**
 * Edge Function bling-sync-products — envia produtos do Cartzy para o Bling (cadastro, fotos e saldo inicial).
 * Quem chama: painel de sincronização de produtos do Bling (components/integrations/BlingProductsSyncPanel.tsx).
 * Ações (campo action): send_product (um produto), force_resync (reenvia um produto já ligado), sync_all (todos os
 * ativos ainda não ligados), update_photos (fotos dos já ligados, em lotes), fetch_products (lista do Bling),
 * count_pending (quantos faltam / já foram).
 * Usa: tabelas integration_bling (token, loja virtual, depósito, dados fiscais padrão) e products; API v3 do Bling.
 * Ritmo: pausas de ~350 ms entre chamadas (o Bling aceita cerca de 3 por segundo).
 * ATENÇÃO: não confere login nem permissão de quem chama; basta enviar o tenant_id.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { blingAppCreds } from "../_shared/bling-app.ts";

// ===== Seção: Configuração =====
/** Cabeçalhos CORS: liberam a chamada vinda do navegador. */
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

/** Endereço base da API v3 do Bling. */
const BLING_API_URL = 'https://api.bling.com.br/Api/v3';

// Helper to delay between requests (Bling limit: 3 req/second)
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// ===== Seção: Busca e atualização de produto que já existe no Bling =====
/**
 * Check if error is due to duplicate product code
 */
// Diz se a resposta de erro do Bling significa "código já cadastrado" (texto ou lista de campos com erro).
function isDuplicateCodigoError(payloadText: string): boolean {
  // Check plain text patterns
  const plainMatch = (
    payloadText.includes('codigo') &&
    (
      payloadText.includes('duplicado') ||
      payloadText.includes('já existe') ||
      payloadText.includes('already exists') ||
      payloadText.includes('já foi cadastrado') ||
      payloadText.includes('ja foi cadastrado')
    )
  );
  if (plainMatch) return true;

  // Check Bling API v3 structured error: fields[].msg contains duplicate info
  // Bling returns: {"error":{"fields":[{"code":4,"msg":"O código X já foi cadastrado...","element":"codigo"}]}}
  try {
    const parsed = JSON.parse(payloadText);
    const fields = parsed?.error?.fields;
    if (Array.isArray(fields)) {
      return fields.some((f: any) =>
        f.element === 'codigo' &&
        (
          f.code === 4 ||
          (typeof f.msg === 'string' && (
            f.msg.includes('já foi cadastrado') ||
            f.msg.includes('ja foi cadastrado') ||
            f.msg.includes('já existe') ||
            f.msg.includes('duplicado')
          ))
        )
      );
    }
  } catch {
    // ignore parse errors
  }

  return false;
}

/**
 * Update existing product in Bling via PUT /produtos/{id}
 */
// Regrava no Bling um produto que já existia (mesmo cadastro enviado na criação). Só registra o resultado no log.
async function updateExistingBlingProduct(
  blingProductId: number,
  productData: any,
  accessToken: string
): Promise<void> {
  try {
    console.log(`[bling-sync-products] Updating existing product ${blingProductId} in Bling...`);
    const response = await fetch(`${BLING_API_URL}/produtos/${blingProductId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
        'Accept': 'application/json',
      },
      body: JSON.stringify(productData),
    });
    const responseText = await response.text();
    console.log(`[bling-sync-products] PUT /produtos/${blingProductId} -> ${response.status}: ${responseText}`);
  } catch (error) {
    console.error(`[bling-sync-products] Error updating product ${blingProductId}:`, error);
  }
}

/**
 * Coloca a foto do Cartzy num produto que JÁ existe no Bling, sem mexer no resto do cadastro de lá.
 * 1) tenta PATCH só com a mídia; 2) se o Bling não aceitar, lê o produto (GET) e devolve inteiro (PUT) com a foto.
 */
// Devolve se deu certo e como: PATCH, PUT ou "já tinha foto" (nesse caso não mexe).
async function setBlingProductPhoto(
  blingProductId: number,
  link: string,
  accessToken: string,
): Promise<{ ok: boolean; kind: 'patch' | 'put' | 'ja_tinha'; error?: string }> {
  const headers = {
    'Content-Type': 'application/json',
    'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
    'Accept': 'application/json',
  };
  const midia = { imagens: { imagensURL: [{ link }] } };

  // GET primeiro: evita duplicar a foto e serve de base para o PUT
  const getRes = await fetch(`${BLING_API_URL}/produtos/${blingProductId}`, { headers });
  const getText = await getRes.text();
  if (!getRes.ok) return { ok: false, kind: 'put', error: `GET ${getRes.status}: ${getText.slice(0, 300)}` };
  let atual: any;
  try { atual = JSON.parse(getText)?.data; } catch { atual = null; }
  if (!atual) return { ok: false, kind: 'put', error: 'Produto não encontrado no Bling' };

  const externas: any[] = atual?.midia?.imagens?.externas || atual?.midia?.imagens?.imagensURL || [];
  // Depois que o Bling baixa a foto do link, ela passa a aparecer em "internas": se já tem qualquer foto, não mexe.
  const internas: any[] = atual?.midia?.imagens?.internas || [];
  if (internas.length > 0 || externas.length > 0) return { ok: true, kind: 'ja_tinha' };

  await delay(350);
  const patchRes = await fetch(`${BLING_API_URL}/produtos/${blingProductId}`, {
    method: 'PATCH', headers, body: JSON.stringify({ midia }),
  });
  if (patchRes.ok) return { ok: true, kind: 'patch' };
  const patchText = await patchRes.text();
  console.log(`[bling-sync-products] PATCH ${blingProductId} -> ${patchRes.status}: ${patchText.slice(0, 300)}`);

  // Fallback: PUT com o cadastro do próprio Bling + a foto
  const corpo: any = { ...atual };
  delete corpo.id;
  corpo.midia = { ...(atual.midia || {}), imagens: { imagensURL: [...externas.map((i: any) => ({ link: i.link })).filter((i: any) => i.link), { link }] } };
  await delay(350);
  const putRes = await fetch(`${BLING_API_URL}/produtos/${blingProductId}`, {
    method: 'PUT', headers, body: JSON.stringify(corpo),
  });
  if (putRes.ok) return { ok: true, kind: 'put' };
  const putText = await putRes.text();
  return { ok: false, kind: 'put', error: `PUT ${putRes.status}: ${putText.slice(0, 300)}` };
}

/**
 * Find existing Bling product by code
 */
// Tenta 3 jeitos, um depois do outro: filtro por código, busca por texto e varredura das 5 primeiras páginas.
// Devolve o id do produto no Bling ou null.
async function findExistingBlingProductByCodigo(accessToken: string, codigo: string): Promise<number | null> {
  // Strategy 1: search by codigo param
  const trySearch = async (url: string): Promise<number | null> => {
    try {
      const res = await fetch(url, {
        headers: {
          'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json',
        },
      });
      const text = await res.text();
      console.log(`[bling-sync-products] Search ${url} -> ${res.status}, items: ${text.substring(0, 200)}`);
      if (!res.ok) return null;
      return extractBlingIdFromSearch(text, codigo);
    } catch (e) {
      console.error('[bling-sync-products] Search error:', e);
      return null;
    }
  };

  // Try exact code filter
  let id = await trySearch(`${BLING_API_URL}/produtos?pagina=1&limite=5&codigo=${encodeURIComponent(codigo)}`);
  if (id) return id;

  await delay(350);

  // Try criterio search (searches name and code)
  id = await trySearch(`${BLING_API_URL}/produtos?pagina=1&limite=10&criterio=${encodeURIComponent(codigo)}`);
  if (id) return id;

  await delay(350);

  // Try searching without any filter and paginating to find it
  // Some Bling accounts have issues with the codigo filter
  for (let page = 1; page <= 5; page++) {
    const res = await fetch(`${BLING_API_URL}/produtos?pagina=${page}&limite=100`, {
      headers: {
        'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
        'Accept': 'application/json',
      },
    });
    if (!res.ok) break;
    const text = await res.text();
    try {
      const parsed = JSON.parse(text);
      const items = parsed?.data || [];
      if (items.length === 0) break;
      const match = items.find((p: any) => String(p.codigo) === String(codigo));
      if (match?.id) {
        console.log(`[bling-sync-products] Found product by pagination scan on page ${page}: ${match.id}`);
        return typeof match.id === 'number' ? match.id : Number(match.id);
      }
    } catch { break; }
    await delay(350);
  }

  return null;
}

/** Lê a resposta de busca do Bling e devolve o id do produto com o código exato. */
// ATENÇÃO: se nenhum tiver o código exato, devolve o primeiro da lista (pode ligar ao produto errado).
function extractBlingIdFromSearch(text: string, codigo: string): number | null {
  try {
    const parsed = JSON.parse(text);
    const items = parsed?.data || [];
    // Try exact match first
    const exact = items.find((p: any) => String(p.codigo) === String(codigo));
    const first = exact || items[0];
    const id = first?.id;
    if (typeof id === 'number') return id;
    if (typeof id === 'string' && /^\d+$/.test(id)) return Number(id);
    return null;
  } catch {
    return null;
  }
}

// ===== Seção: Token de acesso do Bling =====
/**
 * Refresh Bling OAuth token
 */
// Renova o token no Bling com o refresh_token e salva em integration_bling. Devolve o token novo ou null.
async function refreshBlingToken(supabase: any, integration: any): Promise<string | null> {
  if (!integration.refresh_token || !blingAppCreds(integration)) {
    console.error('[bling-sync-products] Missing credentials for token refresh');
    return null;
  }

  try {
    const credentials = btoa(`${blingAppCreds(integration)!.client_id}:${blingAppCreds(integration)!.client_secret}`);

    const response = await fetch('https://api.bling.com.br/Api/v3/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'enable-jwt': '1', 'Authorization': `Basic ${credentials}`,
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: integration.refresh_token,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('[bling-sync-products] Token refresh failed:', errorText);
      return null;
    }

    const tokenData = await response.json();
    const expiresAt = new Date(Date.now() + tokenData.expires_in * 1000).toISOString();

    await supabase
      .from('integration_bling')
      .update({
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token,
        token_expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      })
      .eq('tenant_id', integration.tenant_id);

    console.log('[bling-sync-products] Token refreshed successfully');
    return tokenData.access_token;
  } catch (error) {
    console.error('[bling-sync-products] Error refreshing token:', error);
    return null;
  }
}

/**
 * Get valid access token, refreshing if needed
 */
// Devolve o token salvo; se vence em menos de 5 minutos, renova antes.
// ATENÇÃO: lógica de token parecida existe em _shared/bling-product-sync.ts e em bling-webhook (duplicada).
async function getValidAccessToken(supabase: any, integration: any): Promise<string | null> {
  if (integration.token_expires_at) {
    const expiresAt = new Date(integration.token_expires_at);
    const now = new Date();
    const bufferMs = 5 * 60 * 1000;

    if (expiresAt.getTime() - now.getTime() < bufferMs) {
      console.log('[bling-sync-products] Token expired or expiring soon, refreshing...');
      return await refreshBlingToken(supabase, integration);
    }
  }

  return integration.access_token;
}

// ===== Seção: Envio de produto, estoque e loja virtual =====
/** Resultado do envio de um produto: criado agora ou já existia, id no Bling, se ligou à loja virtual e o estoque. */
type SendProductResult =
  | { kind: 'created'; blingProductId: number; linkedToStore: boolean; stock: StockResult; raw: any }
  | { kind: 'already_exists'; blingProductId: number; linkedToStore: boolean; stock: StockResult; raw: any };

/** Resultado do envio do saldo inicial ao Bling (nunca derruba a exportação do produto). */
type StockResult = { sent: boolean; quantity?: number; reason?: string };

/**
 * Lança no Bling o estoque do Cartzy de um produto NOVO (balanço no depósito escolhido na integração).
 * Só roda para produto criado agora: produto que já existia no Bling mantém o saldo que ele tem.
 */
// Devolve se o saldo foi enviado e, se não, o motivo (sem depósito, sem estoque, recusa ou limite do Bling).
async function sendInitialStock(product: any, blingProductId: number, depositId: number | null | undefined, accessToken: string): Promise<StockResult> {
  const quantity = Math.max(0, Math.floor(Number(product.stock) || 0));
  if (!depositId) return { sent: false, reason: 'Escolha o depósito do estoque na integração do Bling para enviar o saldo.' };
  if (quantity <= 0) return { sent: false, reason: 'Produto sem estoque no Cartzy.' };
  // Até 3 tentativas; se o Bling responder 429 (muitas chamadas), espera mais a cada tentativa
  for (let attempt = 1; attempt <= 3; attempt++) {
    await delay(400);
    const res = await fetch(`${BLING_API_URL}/estoques`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'enable-jwt': '1', Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      body: JSON.stringify({
        deposito: { id: Number(depositId) },
        operacao: 'B', // B = balanço: define o saldo
        produto: { id: blingProductId },
        quantidade: quantity,
        custo: Number(product.cost) || 0,
        observacoes: 'Saldo inicial enviado pelo Cartzy',
      }),
    });
    if (res.ok) return { sent: true, quantity };
    const text = await res.text();
    if (res.status === 429 && attempt < 3) { await delay(1200 * attempt); continue; }
    console.error(`[bling-sync-products] Falha ao enviar estoque (${res.status}):`, text.slice(0, 300));
    return { sent: false, reason: `O Bling recusou o estoque (${res.status}).` };
  }
  return { sent: false, reason: 'O Bling limitou o ritmo; envie o estoque de novo depois.' };
}

/**
 * Link product to store via POST /produtos/lojas
 * This is required because Bling API v3 doesn't accept store in POST /produtos
 * Required fields: idProduto, loja.id, preco, codigo
 */
// Devolve true se ligou (ou já estava ligado) e false se falhou (ex.: falta a permissão de Lojas Virtuais).
async function linkProductToStore(
  blingProductId: number, 
  blingStoreId: number, 
  accessToken: string,
  productCode: string,
  productPrice: number
): Promise<boolean> {
  try {
    console.log(`[bling-sync-products] Linking product ${blingProductId} to store ${blingStoreId}...`);
    
    // Bling API v3 requires preco and codigo for /produtos/lojas
    const payload = {
      idProduto: blingProductId,
      loja: {
        id: blingStoreId
      },
      preco: productPrice,
      codigo: productCode
    };

    console.log(`[bling-sync-products] Link payload:`, JSON.stringify(payload, null, 2));

    const response = await fetch(`${BLING_API_URL}/produtos/lojas`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
        'Accept': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const responseText = await response.text();
    console.log(`[bling-sync-products] Link to store response: ${response.status} - ${responseText}`);

    if (!response.ok) {
      // Check if already linked (409 conflict or similar)
      if (response.status === 409 || responseText.includes('já existe') || responseText.includes('already exists') || responseText.includes('duplicado')) {
        console.log(`[bling-sync-products] Product already linked to store`);
        return true;
      }
      
      // Check for scope error
      if (responseText.includes('insufficient_scope')) {
        console.error(`[bling-sync-products] Missing scope for produtos/lojas - need Lojas Virtuais scope`);
        return false;
      }
      
      console.error(`[bling-sync-products] Failed to link product to store: ${responseText}`);
      return false;
    }

    console.log(`[bling-sync-products] Successfully linked product ${blingProductId} to store ${blingStoreId}`);
    return true;
  } catch (error) {
    console.error(`[bling-sync-products] Error linking product to store:`, error);
    return false;
  }
}

// ===== Seção: Envio do produto ao Bling =====
/**
 * Fiscal data interface
 */
// Dados fiscais padrão da loja (NCM, ICMS, IPI, PIS/COFINS e unidade) que vão em todo produto enviado.
interface FiscalData {
  default_ncm?: string | null;
  default_icms_situacao?: string | null;
  default_icms_origem?: string | null;
  default_ipi?: number | null;
  default_pis_cofins?: string | null;
  default_unit?: string | null;
}

/**
 * Send a single product to Bling API v3
 */
// Cria o produto no Bling; se o código já existe, acha o produto de lá e atualiza. Depois liga à loja virtual
// (se configurada) e manda o saldo inicial (só se foi criado agora). Devolve o resultado ou lança erro com mensagem amigável.
async function sendProductToBling(
  product: any, 
  accessToken: string, 
  blingStoreId?: number | null,
  fiscalData?: FiscalData | null,
  depositId?: number | null
): Promise<SendProductResult> {
  // Map local product to Bling API v3 format
  // Required fields: nome, tipo, situacao, formato
  // IMPORTANT: Always include unidade to prevent missing UN in Bling
  const blingProduct: any = {
    nome: product.name,
    codigo: product.sku_erp || product.code || product.sku || `PROD-${product.id}`,
    tipo: 'P', // P = Produto, S = Serviço
    situacao: product.is_active !== false ? 'A' : 'I', // A = Ativo, I = Inativo
    formato: 'S', // S = Simples, V = Com variação, E = Com composição
    preco: Number(product.price) || 0,
    unidade: fiscalData?.default_unit || 'UN', // Always send unit, default to 'UN'
  };

  // NOTE: Bling API v3 does NOT accept "loja" field in POST /produtos
  // We need to link product to store via separate POST /produtos/lojas endpoint

  // Add optional fields if available
  if (product.description) {
    blingProduct.descricaoCurta = product.description.substring(0, 255);
  }

  if (product.cost) {
    blingProduct.precoCusto = Number(product.cost);
  }

  if (product.stock !== undefined && product.stock !== null) {
    blingProduct.estoque = {
      minimo: 0,
      maximo: 0,
      crossdocking: 0,
      localizacao: '',
    };
  }

  if (product.barcode) {
    blingProduct.gtin = product.barcode;
  }

  // Foto do produto: vai como imagem externa (link público do Cartzy). O Bling baixa a partir do link.
  const foto = typeof product.image_url === 'string' ? product.image_url.trim() : '';
  if (/^https:\/\//i.test(foto)) {
    blingProduct.midia = { imagens: { imagensURL: [{ link: foto }] } };
  }

  if (product.weight_kg) {
    blingProduct.pesoBruto = Number(product.weight_kg);
    blingProduct.pesoLiquido = Number(product.weight_kg);
  }

  // Add fiscal data (tributos) if available
  if (fiscalData) {
    // NCM is added BOTH at root level and in tributacao for maximum compatibility
    if (fiscalData.default_ncm) {
      blingProduct.ncm = fiscalData.default_ncm; // Root level NCM (used by some Bling endpoints)
      blingProduct.tributacao = blingProduct.tributacao || {};
      blingProduct.tributacao.ncm = fiscalData.default_ncm; // Tributacao level NCM
    }

    // Build tributos object for ICMS, IPI, PIS/COFINS
    const tributos: any = {};

    if (fiscalData.default_icms_situacao || fiscalData.default_icms_origem) {
      tributos.icms = {};
      if (fiscalData.default_icms_situacao) {
        tributos.icms.situacao = fiscalData.default_icms_situacao;
      }
      if (fiscalData.default_icms_origem) {
        tributos.icms.origem = fiscalData.default_icms_origem;
      }
    }

    if (fiscalData.default_ipi !== null && fiscalData.default_ipi !== undefined) {
      // IPI for products uses situacao as string (like "99" = isento)
      tributos.ipi = {
        situacao: String(Math.round(fiscalData.default_ipi))
      };
    }

    if (fiscalData.default_pis_cofins) {
      tributos.pis = { situacao: fiscalData.default_pis_cofins };
      tributos.cofins = { situacao: fiscalData.default_pis_cofins };
    }

    if (Object.keys(tributos).length > 0) {
      blingProduct.tributacao = blingProduct.tributacao || {};
      blingProduct.tributacao.tributos = tributos;
      console.log('[bling-sync-products] Fiscal data added:', JSON.stringify(blingProduct.tributacao, null, 2));
    }
  }

  console.log('[bling-sync-products] Sending product to Bling:', JSON.stringify(blingProduct, null, 2));

  // Cria o produto no Bling
  const response = await fetch(`${BLING_API_URL}/produtos`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
      'Accept': 'application/json',
    },
    body: JSON.stringify(blingProduct),
  });

  const responseText = await response.text();
  console.log('[bling-sync-products] Bling API response status:', response.status);
  console.log('[bling-sync-products] Bling API response:', responseText);

  // Trata a resposta: erro de permissão, código duplicado (procura e atualiza o existente) ou outro erro
  let blingProductId: number;
  let kind: 'created' | 'already_exists';

  if (!response.ok) {
    if (responseText.includes('insufficient_scope')) {
      throw new Error(
        'Token do Bling sem permissão para PRODUTOS. No Bling, adicione os escopos de Produtos (leitura/escrita) ao seu aplicativo e autorize novamente.'
      );
    }

    // Check if product already exists by code (handle unicode escapes too)
    const decodedText = responseText.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    if (response.status === 400 && (isDuplicateCodigoError(responseText) || isDuplicateCodigoError(decodedText))) {
      console.log(`[bling-sync-products] Duplicate code detected for "${blingProduct.codigo}", searching existing...`);
      await delay(350);
      const existingId = await findExistingBlingProductByCodigo(accessToken, blingProduct.codigo);
      if (existingId) {
        blingProductId = existingId;
        kind = 'already_exists';
        // Update the existing product with current data (price, name, etc.)
        await delay(350);
        await updateExistingBlingProduct(existingId, blingProduct, accessToken);
      } else {
        // Product exists in Bling but we couldn't find it via search
        // Try to extract the ID from error message or just log and skip gracefully
        console.log(`[bling-sync-products] Could not find existing product by code "${blingProduct.codigo}" in Bling search. Marking as needs manual check.`);
        throw new Error(`Produto com código "${blingProduct.codigo}" já existe no Bling, mas não foi encontrado via busca. Verifique manualmente no Bling e remova o duplicado.`);
      }
    } else {
      // Extract a friendlier error message from Bling response
      let friendlyError = `Bling API error: ${response.status}`;
      try {
        const parsed = JSON.parse(responseText);
        const fields = parsed?.error?.fields;
        if (Array.isArray(fields) && fields.length > 0) {
          friendlyError = fields.map((f: any) => f.msg || f.message).filter(Boolean).join('; ') || friendlyError;
        } else if (parsed?.error?.description) {
          friendlyError = parsed.error.description;
        } else if (parsed?.error?.message) {
          friendlyError = parsed.error.message;
        }
      } catch (err) { console.warn("[bling-sync-products] erro ignorado:", (err as any)?.message ?? err); }
      throw new Error(friendlyError);
    }
  } else {
    const parsed = JSON.parse(responseText);
    const createdId = parsed?.data?.id ?? parsed?.id;
    const numericId = typeof createdId === 'number' 
      ? createdId 
      : (typeof createdId === 'string' && /^\d+$/.test(createdId) ? Number(createdId) : null);

    if (!numericId) {
      throw new Error('Produto criado no Bling, mas não foi possível obter o ID na resposta.');
    }
    
    blingProductId = numericId;
    kind = 'created';
  }

  // Liga o produto à loja virtual do Bling, se a integração tiver uma escolhida
  // Link product to store if configured
  let linkedToStore = false;
  if (blingStoreId) {
    await delay(350); // Rate limiting
    linkedToStore = await linkProductToStore(
      blingProductId, 
      blingStoreId, 
      accessToken,
      blingProduct.codigo,
      blingProduct.preco
    );
  }

  // Saldo inicial: só para produto criado agora (o que já existia mantém o saldo do Bling)
  let stock: StockResult = { sent: false, reason: 'Produto já existia no Bling: o saldo de lá foi mantido.' };
  if (kind === 'created') {
    try { stock = await sendInitialStock(product, blingProductId, depositId, accessToken); }
    catch (e) { stock = { sent: false, reason: `Erro ao enviar o estoque: ${(e as Error).message}` }; }
  }

  return { kind, blingProductId, linkedToStore, stock, raw: { responseText } };
}

/**
 * Fetch products from Bling (for reference/future use)
 */
// Lista uma página de produtos do Bling (usada pela ação fetch_products). Devolve a resposta da API.
async function fetchProductsFromBling(accessToken: string, page = 1, limit = 100): Promise<any> {
  const response = await fetch(
    `${BLING_API_URL}/produtos?pagina=${page}&limite=${limit}`,
    {
      headers: {
        'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
        'Accept': 'application/json',
      },
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Bling API error: ${response.status} - ${errorText}`);
  }

  return await response.json();
}

// ===== Seção: Rota principal =====
serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const { action, tenant_id, product_id, offset: offsetIn, limit: limitIn } = await req.json();

    console.log(`[bling-sync-products] Action: ${action}, Tenant: ${tenant_id}, Product: ${product_id}`);

    if (!tenant_id) {
      return new Response(
        JSON.stringify({ error: 'tenant_id is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Carrega a integração da loja e exige que esteja ativa e com sincronização de produtos ligada
    // Get integration settings
    const { data: integration, error: integrationError } = await supabase
      .from('integration_bling')
      .select('*')
      .eq('tenant_id', tenant_id)
      .single();

    if (integrationError || !integration) {
      console.error('[bling-sync-products] Integration not found:', integrationError);
      return new Response(
        JSON.stringify({ error: 'Bling integration not configured' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (!integration.is_active) {
      return new Response(
        JSON.stringify({ error: 'Bling integration is not active' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (!integration.sync_products) {
      return new Response(
        JSON.stringify({ error: 'Product sync is not enabled for this tenant' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Get valid access token
    const accessToken = await getValidAccessToken(supabase, integration);
    if (!accessToken) {
      return new Response(
        JSON.stringify({ error: 'Failed to get valid access token. Please reconnect Bling.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Dados fiscais padrão cadastrados na integração
    // Extract fiscal data from integration
    const fiscalData: FiscalData = {
      default_ncm: integration.default_ncm,
      default_icms_situacao: integration.default_icms_situacao,
      default_icms_origem: integration.default_icms_origem,
      default_ipi: integration.default_ipi,
      default_pis_cofins: integration.default_pis_cofins,
      default_unit: integration.default_unit,
    };
    console.log('[bling-sync-products] Fiscal data from integration:', JSON.stringify(fiscalData, null, 2));

    // ===== Seção: Ações =====
    let result;

    switch (action) {
      // Envia um produto (se ainda não estiver ligado ao Bling) e grava o id do Bling no produto
      case 'send_product': {
        if (!product_id) {
          return new Response(
            JSON.stringify({ error: 'product_id is required for send_product action' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const { data: product, error: productError } = await supabase
          .from('products')
          .select('*')
          .eq('id', product_id)
          .eq('tenant_id', tenant_id)
          .single();

        if (productError || !product) {
          console.error('[bling-sync-products] Product not found:', productError);
          return new Response(
            JSON.stringify({ error: 'Product not found' }),
            { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Check if already synced
        if (product.bling_product_id) {
          result = {
            skipped: true,
            reason: 'product_already_synced',
            bling_product_id: product.bling_product_id,
          };
          break;
        }

        const sendResult = await sendProductToBling(product, accessToken, integration.bling_store_id, fiscalData, integration.bling_deposit_id);

        // Update product with Bling ID
        await supabase
          .from('products')
          .update({ 
            bling_product_id: sendResult.blingProductId,
            updated_at: new Date().toISOString(),
          })
          .eq('id', product_id);

        result = {
          success: true,
          kind: sendResult.kind,
          bling_product_id: sendResult.blingProductId,
          linked_to_store: sendResult.linkedToStore,
          stock_sent: sendResult.stock.sent,
          stock_quantity: sendResult.stock.quantity ?? null,
          stock_note: sendResult.stock.reason ?? null,
          product_name: product.name,
        };
        break;
      }

      // Reenvia um produto mesmo já ligado: limpa o id antigo, envia de novo e grava o novo id
      case 'force_resync': {
        // Force re-sync a single product even if already marked as synced
        // Clears bling_product_id and re-sends to Bling
        if (!product_id) {
          return new Response(
            JSON.stringify({ error: 'product_id is required for force_resync action' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const { data: product, error: productError } = await supabase
          .from('products')
          .select('*')
          .eq('id', product_id)
          .eq('tenant_id', tenant_id)
          .single();

        if (productError || !product) {
          return new Response(
            JSON.stringify({ error: 'Product not found' }),
            { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Clear existing bling_product_id first
        const oldBlingId = product.bling_product_id;
        await supabase
          .from('products')
          .update({ bling_product_id: null, updated_at: new Date().toISOString() })
          .eq('id', product_id);

        console.log(`[bling-sync-products] force_resync: cleared old bling_product_id ${oldBlingId} for product ${product_id}`);

        // Re-send to Bling
        const sendResult = await sendProductToBling(product, accessToken, integration.bling_store_id, fiscalData, integration.bling_deposit_id);

        // Update product with new Bling ID
        await supabase
          .from('products')
          .update({
            bling_product_id: sendResult.blingProductId,
            updated_at: new Date().toISOString(),
          })
          .eq('id', product_id);

        result = {
          success: true,
          kind: sendResult.kind,
          old_bling_product_id: oldBlingId,
          new_bling_product_id: sendResult.blingProductId,
          linked_to_store: sendResult.linkedToStore,
          product_name: product.name,
        };
        break;
      }

      // Envia todos os produtos ativos ainda sem id do Bling, um por vez, e registra a data da última sincronização
      case 'sync_all': {
        // Get ALL active products without bling_product_id (no limit - process everything)
        const { data: products, error: productsError } = await supabase
          .from('products')
          .select('*')
          .eq('tenant_id', tenant_id)
          .eq('is_active', true)
          .is('bling_product_id', null)
          .order('created_at', { ascending: true })
          .limit(9999); // Fetch up to 9999 products at once

        if (productsError) {
          console.error('[bling-sync-products] Error fetching products:', productsError);
          return new Response(
            JSON.stringify({ error: 'Failed to fetch products' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        if (!products || products.length === 0) {
          result = {
            success: true,
            message: 'No products pending sync',
            synced: 0,
            errors: 0,
          };
          break;
        }

        console.log(`[bling-sync-products] Syncing ${products.length} products...`);

        const results: any[] = [];
        let synced = 0;
        let errors = 0;

        for (const product of products) {
          try {
            await delay(350); // Rate limiting: 3 req/sec

            const sendResult = await sendProductToBling(product, accessToken, integration.bling_store_id, fiscalData, integration.bling_deposit_id);

            // Update product with Bling ID
            await supabase
              .from('products')
              .update({ 
                bling_product_id: sendResult.blingProductId,
                updated_at: new Date().toISOString(),
              })
              .eq('id', product.id);

            results.push({
              product_id: product.id,
              product_name: product.name,
              success: true,
              kind: sendResult.kind,
              bling_product_id: sendResult.blingProductId,
              linked_to_store: sendResult.linkedToStore,
            });
            synced++;
          } catch (error: any) {
            console.error(`[bling-sync-products] Error syncing product ${product.id}:`, error);
            results.push({
              product_id: product.id,
              product_name: product.name,
              success: false,
              error: error.message,
            });
            errors++;
          }
        }

        // Update last sync timestamp
        await supabase
          .from('integration_bling')
          .update({ 
            last_sync_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('tenant_id', tenant_id);

        result = {
          success: true,
          message: `Synced ${synced} products, ${errors} errors`,
          synced,
          errors,
          total: products.length,
          details: results,
        };
        break;
      }

      // Envia as fotos (link https) dos produtos já ligados, em lotes de até 60; devolve onde continuar (next_offset)
      case 'update_photos': {
        // Fotos do Cartzy para produtos JÁ vinculados ao Bling, em lotes (limite de tempo da função).
        const limit = Math.min(Math.max(Number(limitIn) || 40, 1), 60);
        const offset = Math.max(Number(offsetIn) || 0, 0);

        const { count: total } = await supabase
          .from('products')
          .select('id', { count: 'exact', head: true })
          .eq('tenant_id', tenant_id)
          .eq('is_active', true)
          .not('bling_product_id', 'is', null)
          .like('image_url', 'https://%');

        const { data: lote, error: loteError } = await supabase
          .from('products')
          .select('id, name, image_url, bling_product_id')
          .eq('tenant_id', tenant_id)
          .eq('is_active', true)
          .not('bling_product_id', 'is', null)
          .like('image_url', 'https://%')
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(offset, offset + limit - 1);

        if (loteError) {
          return new Response(
            JSON.stringify({ error: 'Failed to fetch products' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const details: any[] = [];
        let ok = 0, falhas = 0, jaTinha = 0;
        for (const p of lote || []) {
          await delay(350);
          try {
            const r = await setBlingProductPhoto(Number(p.bling_product_id), String(p.image_url).trim(), accessToken);
            if (r.ok) { r.kind === 'ja_tinha' ? jaTinha++ : ok++; }
            else falhas++;
            details.push({ product_id: p.id, product_name: p.name, success: r.ok, kind: r.kind, error: r.error, bling_product_id: p.bling_product_id });
          } catch (e: any) {
            falhas++;
            details.push({ product_id: p.id, product_name: p.name, success: false, error: e?.message || String(e) });
          }
        }

        const proximo = offset + (lote?.length || 0);
        result = {
          success: true,
          message: `Fotos: ${ok} enviadas, ${jaTinha} já tinham, ${falhas} falhas`,
          synced: ok,
          already: jaTinha,
          errors: falhas,
          total: total || 0,
          processed: proximo,
          next_offset: proximo < (total || 0) && (lote?.length || 0) > 0 ? proximo : null,
          details,
        };
        break;
      }

      // Lista a primeira página de produtos do Bling
      case 'fetch_products': {
        const blingProducts = await fetchProductsFromBling(accessToken);
        result = {
          success: true,
          products: blingProducts?.data || [],
        };
        break;
      }

      // Conta produtos ativos pendentes e produtos já ligados ao Bling
      case 'count_pending': {
        // Count products pending sync
        const { count: pending, error: countError1 } = await supabase
          .from('products')
          .select('*', { count: 'exact', head: true })
          .eq('tenant_id', tenant_id)
          .eq('is_active', true)
          .is('bling_product_id', null);

        const { count: synced, error: countError2 } = await supabase
          .from('products')
          .select('*', { count: 'exact', head: true })
          .eq('tenant_id', tenant_id)
          .not('bling_product_id', 'is', null);

        if (countError1 || countError2) {
          console.error('[bling-sync-products] Error counting products:', countError1 || countError2);
        }

        result = {
          success: true,
          pending: pending || 0,
          synced: synced || 0,
          total: (pending || 0) + (synced || 0),
        };
        break;
      }

      default:
        return new Response(
          JSON.stringify({ error: `Unknown action: ${action}` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }

    return new Response(
      JSON.stringify(result),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  // Erro geral: responde 500 com a mensagem
  } catch (error: any) {
    console.error('[bling-sync-products] Error:', error);
    return new Response(
      JSON.stringify({ error: error.message || 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
