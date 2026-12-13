/**
 * Edge Function: bling-sync-orders
 * Envia os pedidos do Cartzy para o Bling (pedido de venda), com cliente/contato, itens, frete, transportadora e
 * forma de pagamento, e cuida das ações de apoio (buscar pedidos no Bling, reenviar, conferir, etc.).
 * Quem chama: o painel da loja (botões de enviar/sincronizar pedidos), outras funções e rotinas automáticas.
 * Banco: integration_bling (tokens e configurações), orders, cart_items, products, customers e bling_sync_logs.
 * API externa: Bling v3 (pedidos de venda, contatos, produtos, estoques, logística).
 * Regras importantes: pedido enviado com baixa de estoque é lançado no estoque e marcado "Atendido" (exceto nas lojas em que
 *   "Atendido" vale como postagem, onde fica "Em aberto"); respeita o limite de chamadas do Bling
 *   (pausas e novas tentativas no 429); usa uma marca "processing" no pedido para não enviar o mesmo pedido duas vezes.
 * ATENÇÃO: esta função não confere quem está chamando; qualquer chamada com um tenant_id age sobre os pedidos dessa empresa.
 */
// Bling Sync Orders - v2.2 (with sync logging)
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { erpCanConfirmPostage } from "../_shared/postage-confirmation.ts";
import { blingFetchWithRetry, chooseLogisticServiceAlias, delay, formatBlingPhone, getFrenetServiceCodeCandidate, inferFrenetCarrierName, isDuplicateNumeroError, isInsufficientStockError, isValidCPF, matchesLogisticService, normalizeFrenetServiceLabel, normalizeShippingText, normalizeUF, stripFrenetPrefix, validEmailOrEmpty, type BlingFetchResult } from "../_shared/bling-order-helpers.ts";
import { blingAppCreds } from "../_shared/bling-app.ts";

/** Cabeçalhos CORS para a função poder ser chamada pelo navegador. */
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

/** Endereço base da API v3 do Bling. */
const BLING_API_URL = 'https://api.bling.com.br/Api/v3';

/** Cria a marca temporária "processing:<id único>" que trava o pedido enquanto ele está sendo enviado. */
const createProcessingStatus = () => `processing:${crypto.randomUUID()}`;
/** Diz se o status do pedido é uma marca "processing" ativa (pedido em envio). */
const isActiveProcessingStatus = (status?: string | null) => Boolean(status?.startsWith('processing:'));

// ===== Seção: Registro de log e buscas no Bling =====
/** Grava um registro na tabela bling_sync_logs (sucesso, erro ou pulado); falha ao gravar o log não interrompe nada. */
/** Log a Bling sync operation to bling_sync_logs table */
async function logBlingSync(
  supabase: any,
  tenantId: string,
  action: string,
  entityType: string,
  entityId: string | number | null,
  blingId: string | number | null,
  status: 'success' | 'error' | 'skipped',
  details?: any
) {
  try {
    await supabase.from('bling_sync_logs').insert({
      tenant_id: tenantId,
      action,
      entity_type: entityType,
      entity_id: entityId != null ? String(entityId) : null,
      bling_id: blingId != null ? String(blingId) : null,
      status,
      details: details ? JSON.stringify(details) : null,
    });
  } catch (e: any) {
    console.log('[bling-sync-orders] Failed to write sync log:', e?.message || e);
  }
}

/** Procura no Bling um pedido de venda pelo número; tenta primeiro na loja configurada e depois em geral. Devolve o ID ou null. */
async function findExistingBlingSaleOrderIdByNumero(accessToken: string, numero: number | string, storeId?: number): Promise<number | null> {
  // Primeira busca: tentar com a loja específica se configurada
  if (storeId) {
    const { response: resWithStore, text: textWithStore } = await blingFetchWithRetry(
      `${BLING_API_URL}/pedidos/vendas?pagina=1&limite=1&numero=${encodeURIComponent(String(numero))}&idLoja=${storeId}`,
      {
        headers: {
          'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json',
        },
      },
      { label: 'search-order-by-numero(store)' }
    );

    if (resWithStore.ok) {
      try {
        const parsed = JSON.parse(textWithStore);
        const first = parsed?.data?.[0] || parsed?.data?.pedidos?.[0] || parsed?.[0];
        const id = first?.id;
        if (typeof id === 'number') return id;
        if (typeof id === 'string' && /^\d+$/.test(id)) return Number(id);
      } catch {
        // Continuar para busca geral
      }
    }
    console.log('[bling-sync-orders] Order not found in store, trying general search...');
  }

  // Busca geral (sem filtro de loja)
  const { response: res, text } = await blingFetchWithRetry(
    `${BLING_API_URL}/pedidos/vendas?pagina=1&limite=1&numero=${encodeURIComponent(String(numero))}`,
    {
      headers: {
        'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
        'Accept': 'application/json',
      },
    },
    { label: 'search-order-by-numero' }
  );
  if (!res.ok) {
    console.log('[bling-sync-orders] Could not search existing order in Bling:', res.status, text);
    return null;
  }

  try {
    const parsed = JSON.parse(text);
    const first = parsed?.data?.[0] || parsed?.data?.pedidos?.[0] || parsed?.[0];
    const id = first?.id;
    if (typeof id === 'number') return id;
    if (typeof id === 'string' && /^\d+$/.test(id)) return Number(id);
    return null;
  } catch {
    return null;
  }
}

// Buscar produto existente no Bling pelo código
/** Atualiza os dados fiscais (unidade e NCM) de um produto no Bling, mantendo nome e formato que ele já tinha. */
/**
 * Update a Bling product's fiscal data (unidade, NCM) via PUT /produtos/{id}
 */
async function updateBlingProductFiscalData(
  accessToken: string,
  blingProductId: number,
  fiscalData: { default_unit?: string | null; default_ncm?: string | null }
): Promise<void> {
  const unitValue = fiscalData.default_unit || 'UN';

  // Primeiro, buscar dados atuais do produto para fazer merge
  let currentProduct: any = null;
  try {
    const { response: getRes, text: getText } = await blingFetchWithRetry(
      `${BLING_API_URL}/produtos/${blingProductId}`,
      {
        method: 'GET',
        headers: {
          'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json',
        },
      },
      { label: `get-product-fiscal-${blingProductId}` }
    );
    if (getRes.ok) {
      const parsed = JSON.parse(getText);
      currentProduct = parsed?.data || parsed;
    }
  } catch (e: any) {
    console.log(`[bling-sync-orders] Could not GET product ${blingProductId} before update:`, String(e?.message || e));
  }

  // Construir payload de atualização com dados existentes + novos
  const payload: any = {
    formato: currentProduct?.formato || 'S', // S = Simples (obrigatório para unidade funcionar)
    unidade: unitValue,
  };

  // Preservar nome existente (campo obrigatório no PUT)
  if (currentProduct?.nome) {
    payload.nome = currentProduct.nome;
  }

  // NCM: enviar no campo tributacao E no campo raiz
  if (fiscalData.default_ncm) {
    // Campo raiz para compatibilidade
    payload.ncm = fiscalData.default_ncm;
    
    // Tributação estruturada (formato v3 do Bling)
    payload.tributacao = {
      ...(currentProduct?.tributacao || {}),
      ncm: fiscalData.default_ncm,
    };
  }

  try {
    const { response, text } = await blingFetchWithRetry(
      `${BLING_API_URL}/produtos/${blingProductId}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json',
        },
        body: JSON.stringify(payload),
      },
      { label: `update-product-fiscal-${blingProductId}` }
    );
    if (response.ok) {
      console.log(`[bling-sync-orders] Product ${blingProductId} fiscal data updated: formato=${payload.formato}, UN=${unitValue}, NCM=${fiscalData.default_ncm || 'N/A'}`);
    } else {
      console.log(`[bling-sync-orders] Failed to update product ${blingProductId} fiscal data: ${response.status} - ${text}`);
    }
  } catch (e: any) {
    console.log(`[bling-sync-orders] Error updating product ${blingProductId} fiscal data:`, String(e?.message || e));
  }
}

/** Procura um produto no Bling pelo código (SKU) e devolve o ID dele, ou null se não achar. */
async function findBlingProductByCode(accessToken: string, codigo: string): Promise<number | null> {
  try {
    const { response: res, text } = await blingFetchWithRetry(
      `${BLING_API_URL}/produtos?pagina=1&limite=1&codigo=${encodeURIComponent(codigo)}`,
      {
        headers: {
          'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
          'Accept': 'application/json',
        },
      },
      { label: 'search-product-by-code' }
    );
    if (!res.ok) {
      console.log(`[bling-sync-orders] Could not search product by code "${codigo}":`, res.status, text);
      return null;
    }

    const parsed = JSON.parse(text);
    const first = parsed?.data?.[0] || parsed?.data?.produtos?.[0] || parsed?.[0];
    const id = first?.id;
    if (typeof id === 'number') return id;
    if (typeof id === 'string' && /^\d+$/.test(id)) return Number(id);
    return null;
  } catch (e) {
    console.log(`[bling-sync-orders] Error searching product by code "${codigo}":`, e);
    return null;
  }
}

/** Garante que exista no Bling o produto-serviço técnico "sem baixa de estoque" (cria se não existir) e devolve o ID. */
async function ensureBlingNoStockServiceProduct(accessToken: string): Promise<number> {
  const serviceCode = 'ORDERZAP_SEM_ESTOQUE';
  const existingId = await findBlingProductByCode(accessToken, serviceCode);
  if (existingId) {
    console.log(`[bling-sync-orders] Produto-serviço sem estoque encontrado no Bling: ${existingId}`);
    return existingId;
  }

  const payload = {
    nome: 'Cartzy - item sem baixa de estoque',
    codigo: serviceCode,
    tipo: 'S',
    situacao: 'A',
    formato: 'S',
    preco: 0,
    unidade: 'UN',
    descricaoCurta: 'Item técnico usado pelo Cartzy para reenviar vendas sem movimentar estoque.',
  };

  const { response, text } = await blingFetchWithRetry(
    `${BLING_API_URL}/produtos`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
        'Accept': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    { label: 'create-no-stock-service-product' }
  );

  if (!response.ok) {
    const createdByRaceId = await findBlingProductByCode(accessToken, serviceCode);
    if (createdByRaceId) return createdByRaceId;
    throw new Error(`Não foi possível criar o produto-serviço sem estoque no Bling: ${response.status} - ${text}`);
  }

  const parsed = JSON.parse(text);
  const id = parsed?.data?.id ?? parsed?.id;
  if (typeof id === 'number') return id;
  if (typeof id === 'string' && /^\d+$/.test(id)) return Number(id);

  const foundAfterCreateId = await findBlingProductByCode(accessToken, serviceCode);
  if (foundAfterCreateId) return foundAfterCreateId;

  throw new Error('Produto-serviço sem estoque criado no Bling, mas não foi possível obter o ID retornado.');
}

// ===== Seção: Token de acesso do Bling =====
/** Renova o token do Bling com o refresh token e grava os novos tokens; devolve o novo token ou null se falhar. */
async function refreshBlingToken(supabase: any, integration: any): Promise<string | null> {
  if (!integration.refresh_token || !blingAppCreds(integration)) {
    console.error('[bling-sync-orders] Missing credentials for token refresh');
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
      console.error('[bling-sync-orders] Token refresh failed:', errorText);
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

    console.log('[bling-sync-orders] Token refreshed successfully');
    return tokenData.access_token;
  } catch (error) {
    console.error('[bling-sync-orders] Error refreshing token:', error);
    return null;
  }
}

/** Devolve um token utilizável: se faltar menos de 5 minutos para vencer, renova antes. */
async function getValidAccessToken(supabase: any, integration: any): Promise<string | null> {
  if (integration.token_expires_at) {
    const expiresAt = new Date(integration.token_expires_at);
    const now = new Date();
    const bufferMs = 5 * 60 * 1000;

    if (expiresAt.getTime() - now.getTime() < bufferMs) {
      console.log('[bling-sync-orders] Token expired or expiring soon, refreshing...');
      return await refreshBlingToken(supabase, integration);
    }
  }

  return integration.access_token;
}

// ===== Seção: Contato (cliente) no Bling =====
/** Atualiza nome, telefones, e-mail e endereço de um contato no Bling; no modo "forçado" espera mais e tenta mais vezes. */
async function updateBlingContactAddress(
  contactId: number,
  accessToken: string,
  addressData: {
    nome: string;
    telefone: string;
    celular: string;
    email?: string;
    endereco: string;
    numero: string;
    complemento: string;
    bairro: string;
    cep: string;
    municipio: string;
    uf: string;
  },
  opts: { force?: boolean } = {}
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const force = opts.force === true;
  try {
    // Bling API V3 requires "geral" wrapper for address data
    // Monta os dados do contato no formato do Bling (endereço dentro de "geral")
    const payload = {
      nome: addressData.nome,
      telefone: addressData.telefone || undefined,
      celular: addressData.celular || undefined,
      email: addressData.email || undefined,
      endereco: {
        geral: {
          endereco: addressData.endereco,
          numero: addressData.numero,
          complemento: addressData.complemento,
          bairro: addressData.bairro,
          cep: addressData.cep,
          municipio: addressData.municipio,
          uf: addressData.uf,
        },
      },
    };

    console.log(`[bling-sync-orders] Updating contact ${contactId} address (force=${force}):`, JSON.stringify(payload, null, 2));

    // Faz o PUT com limite de tempo (8 s normal, 15 s forçado)
    // Forced mode = larger timeout (15s) and more retry attempts at the HTTP layer
    const timeoutMs = force ? 15000 : 8000;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);

    let updateRes: Response;
    let updateText: string;
    try {
      const result = await blingFetchWithRetry(
        `${BLING_API_URL}/contatos/${contactId}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
            'Accept': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: ctrl.signal,
        },
        { label: `update-contact-address${force ? '-forced' : ''}`, maxAttempts: force ? 6 : 5 }
      );
      updateRes = result.response;
      updateText = result.text;
    } finally {
      clearTimeout(timer);
    }

    if (!updateRes.ok) {
      const errMsg = `HTTP ${updateRes.status} - ${updateText.slice(0, 300)}`;
      console.log(`[bling-sync-orders] Failed to update contact ${contactId} (force=${force}): ${errMsg}`);
      return { ok: false, status: updateRes.status, error: errMsg };
    }

    console.log(`[bling-sync-orders] Contact ${contactId} address updated successfully (force=${force})`);
    return { ok: true, status: updateRes.status };
  } catch (e: any) {
    const msg = String(e?.message || e);
    console.log(`[bling-sync-orders] Error updating contact ${contactId} (force=${force}):`, msg);
    return { ok: false, error: msg };
  }
}

/**
 * Update Bling contact with automatic retry in "forced" mode if the first
 * attempt fails. Logs each attempt to bling_sync_logs.
 *
 * Even if both attempts fail, the order creation can proceed because the
 * order payload always includes `transporte.contato` with the correct address.
 */
async function updateBlingContactWithRetry(
  supabase: any,
  tenantId: string,
  contactId: number,
  accessToken: string,
  addressData: Parameters<typeof updateBlingContactAddress>[2],
  context: { trigger: 'order_sync' | 'manual'; orderId?: string | number }
): Promise<{ ok: boolean; attempts: number; forced: boolean }> {
  // Attempt 1 — normal
  const first = await updateBlingContactAddress(contactId, accessToken, addressData, { force: false });
  await logBlingSync(supabase, tenantId, 'update_contact_address', 'contact', context.orderId ?? null, contactId, first.ok ? 'success' : 'error', {
    attempt: 1,
    forced: false,
    trigger: context.trigger,
    status: first.status,
    error_reason: first.ok ? undefined : first.error,
  });

  if (first.ok) {
    return { ok: true, attempts: 1, forced: false };
  }

  // Wait 1s then retry in forced mode
  console.log(`[bling-sync-orders] Contact ${contactId} update failed — retrying in forced mode after 1s`);
  await delay(1000);

  const second = await updateBlingContactAddress(contactId, accessToken, addressData, { force: true });
  await logBlingSync(supabase, tenantId, 'update_contact_address', 'contact', context.orderId ?? null, contactId, second.ok ? 'success' : 'error', {
    attempt: 2,
    forced: true,
    trigger: context.trigger,
    status: second.status,
    error_reason: second.ok ? undefined : second.error,
    previous_error: first.error,
  });

  return { ok: second.ok, attempts: 2, forced: true };
}

/** Descobre o contato do cliente no Bling (salvo, por CPF, por telefone/nome) ou cria um novo; devolve o ID e salva no cliente. */
async function getOrCreateBlingContactId(
  order: any, 
  customer: any, 
  accessToken: string,
  supabase: any,
  tenantId: string
): Promise<number> {
  const phone = formatBlingPhone(order.customer_phone || customer?.phone);

  
  // PRIORIDADE: dados do PEDIDO (order) sempre prevalecem sobre cadastro do customer.
  const customerName = order.customer_name || customer?.name || 'Cliente';
  const customerCpf = (customer?.cpf || '').replace(/\D/g, '');
  const customerCep = (order.customer_cep || customer?.cep || '').replace(/\D/g, '');
  const customerStreet = order.customer_street || customer?.street || '';
  const customerNumber = order.customer_number || customer?.number || 'S/N';
  const customerComplement = order.customer_complement || customer?.complement || '';
  const customerNeighborhood = order.customer_neighborhood || customer?.neighborhood || '';
  const customerCity = order.customer_city || customer?.city || '';
  const customerState = normalizeUF(order.customer_state || customer?.state || '');
  // E-mail inválido no cadastro (ex.: "ju07moreira.com", "U" ou um CPF digitado no campo) faz o Bling recusar o contato
  // inteiro e o pedido nunca sobe. Só mandamos o e-mail quando ele é válido; sem e-mail o contato é criado normalmente.
  const customerEmail = validEmailOrEmpty(customer?.email);

  // Dados de endereço usados nas atualizações do contato
  // Helper to build address data for updates
  const buildAddressData = () => ({
    nome: customerName,
    telefone: phone,
    celular: phone,
    email: customerEmail,
    endereco: customerStreet,
    numero: customerNumber,
    complemento: customerComplement,
    bairro: customerNeighborhood,
    cep: customerCep,
    municipio: customerCity,
    uf: customerState,
  });

  // 0) Se o customer já tem bling_contact_id salvo, usar E ATUALIZAR o endereço
  if (customer?.bling_contact_id) {
    console.log(`[bling-sync-orders] Using cached bling_contact_id: ${customer.bling_contact_id}`);
    
    // Atualizar endereço no Bling com retry automático em modo "forçado" se falhar
    await updateBlingContactWithRetry(supabase, tenantId, customer.bling_contact_id, accessToken, buildAddressData(), { trigger: 'order_sync', orderId: order.id });

    return customer.bling_contact_id;
  }

  // 1) Try to find an existing contact by CPF/CNPJ FIRST (most reliable)
  let foundContactId: number | null = null;
  
  // 1.1) Buscar por numeroDocumento (CPF/CNPJ) - mais confiável
  if (customerCpf && isValidCPF(customerCpf)) {
    try {
      console.log(`[bling-sync-orders] Searching contact by CPF: ${customerCpf}`);
      const { response: cpfSearchRes, text: cpfSearchText } = await blingFetchWithRetry(
        `${BLING_API_URL}/contatos?pagina=1&limite=5&numeroDocumento=${encodeURIComponent(customerCpf)}`,
        {
          headers: {
            'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
            'Accept': 'application/json',
          },
        },
        { label: 'search-contact-by-cpf' }
      );
      if (cpfSearchRes.ok) {
        const parsed = JSON.parse(cpfSearchText);
        const contacts = parsed?.data || [];
        console.log(`[bling-sync-orders] Found ${contacts.length} contacts by CPF`);
        
        if (contacts.length > 0) {
          const contact = contacts[0];
          foundContactId = typeof contact.id === 'number' ? contact.id : 
                          (typeof contact.id === 'string' && /^\d+$/.test(contact.id)) ? Number(contact.id) : null;
          console.log(`[bling-sync-orders] Found contact by CPF: ${foundContactId} - ${contact.nome}`);
        }
      } else {
        console.log(`[bling-sync-orders] CPF search failed: ${cpfSearchRes.status} - ${cpfSearchText}`);
      }
    } catch (e: any) {
      console.log('[bling-sync-orders] Error searching by CPF:', String(e?.message || e));
    }
  }
  
  // 1.2) Se não encontrou por CPF, buscar por telefone ou nome
  if (!foundContactId) {
    try {
      const { response: searchRes, text: searchText } = await blingFetchWithRetry(
        `${BLING_API_URL}/contatos?pagina=1&limite=1&pesquisa=${encodeURIComponent(phone || customerName)}`,
        {
          headers: {
            'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
            'Accept': 'application/json',
          },
        },
        { label: 'search-contact-by-pesquisa' }
      );
      if (searchRes.ok) {
        const parsed = JSON.parse(searchText);
        const first = parsed?.data?.[0] || parsed?.data?.contatos?.[0] || parsed?.[0];
        const id = first?.id;
        if (typeof id === 'number') foundContactId = id;
        else if (typeof id === 'string' && /^\d+$/.test(id)) foundContactId = Number(id);
      } else {
        // If scope is missing, Bling returns 403 with insufficient_scope
        if (searchText.includes('insufficient_scope')) {
          throw new Error(
            'Token do Bling sem permissão para CONTATOS. No Bling, adicione os escopos de Contatos (leitura/escrita) ao seu aplicativo e autorize novamente.'
          );
        }
      }
    } catch (e: any) {
      // Ignore parse/search errors and try to create the contact below.
      console.log('[bling-sync-orders] Contact search failed (will try create):', String(e?.message || e));
    }
  }

  // Se encontrou, ATUALIZAR endereço, salvar no customer e retornar
  if (foundContactId) {
    console.log(`[bling-sync-orders] Found existing Bling contact: ${foundContactId}`);
    
    // Atualizar endereço no Bling com retry automático em modo "forçado" se falhar
    await updateBlingContactWithRetry(supabase, tenantId, foundContactId, accessToken, buildAddressData(), { trigger: 'order_sync', orderId: order.id });

    if (customer?.id) {
      await supabase
        .from('customers')
        .update({ bling_contact_id: foundContactId })
        .eq('id', customer.id)
        .eq('tenant_id', tenantId);
      console.log(`[bling-sync-orders] Saved bling_contact_id to customer ${customer.id}`);
    }
    return foundContactId;
  }

  // ===== Criação do contato no Bling (quando não achou nenhum) =====
  // 2) Create the contact with full data
  // Bling API V3 requires "geral" wrapper for address data
  const payload: any = {
    nome: customerName,
    tipo: 'F', // Pessoa Física
    situacao: 'A', // Ativo
    telefone: phone || undefined,
    celular: phone || undefined,
    email: customerEmail || undefined,
    endereco: {
      geral: {
        endereco: customerStreet,
        numero: customerNumber,
        complemento: customerComplement,
        bairro: customerNeighborhood,
        cep: customerCep,
        municipio: customerCity,
        uf: customerState,
      },
    },
  };

  // Validar e adicionar CPF/CNPJ se disponível e válido
  if (customerCpf && isValidCPF(customerCpf)) {
    payload.numeroDocumento = customerCpf;
    console.log(`[bling-sync-orders] CPF válido: ${customerCpf}`);
  } else if (customerCpf) {
    console.log(`[bling-sync-orders] CPF inválido ignorado: ${customerCpf}`);
  }

  console.log('[bling-sync-orders] Creating contact with payload:', JSON.stringify(payload, null, 2));

  const { response: createRes, text: createText } = await blingFetchWithRetry(
    `${BLING_API_URL}/contatos`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
        'Accept': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    { label: 'create-contact' }
  );
  console.log('[bling-sync-orders] Bling create contact status:', createRes.status);
  console.log('[bling-sync-orders] Bling create contact response:', createText);

  if (!createRes.ok) {
    if (createText.includes('insufficient_scope')) {
      throw new Error(
        'Token do Bling sem permissão para criar CONTATOS. No Bling, adicione os escopos de Contatos (leitura/escrita) ao seu aplicativo e autorize novamente.'
      );
    }
    
    // CPF já cadastrado em outro contato: tenta achar esse contato pelo nome que vem na mensagem de erro
    // Se o erro é CPF já cadastrado, tentar buscar o contato existente pelo nome no erro
    if (createText.includes('já está cadastrado no contato')) {
      console.log('[bling-sync-orders] CPF already registered, trying to find existing contact...');
      
      // Extrair o nome do contato existente da mensagem de erro
      const nameMatch = createText.match(/cadastrado no contato ([^"]+)"/);
      const existingName = nameMatch ? nameMatch[1].trim() : null;
      
      if (existingName) {
        console.log(`[bling-sync-orders] Searching for existing contact: ${existingName}`);
        try {
            const { response: searchByNameRes, text: searchByNameText } = await blingFetchWithRetry(
              `${BLING_API_URL}/contatos?pagina=1&limite=5&pesquisa=${encodeURIComponent(existingName)}`,
              {
                headers: {
                  'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
                  'Accept': 'application/json',
                },
              },
              { label: 'search-contact-by-name-after-duplicate-cpf' }
            );
          
          if (searchByNameRes.ok) {
              const searchData = JSON.parse(searchByNameText);
            const contacts = searchData?.data || [];
            console.log(`[bling-sync-orders] Found ${contacts.length} contacts matching "${existingName}"`);
            
            // Procurar contato com nome exato ou muito similar
            for (const contact of contacts) {
              const contactName = (contact.nome || '').toUpperCase().trim();
              const searchName = existingName.toUpperCase().trim();
              
              // ATENÇÃO: a comparação de nomes é bem solta (um nome contido no outro); pode escolher um contato errado com nome parecido.
              if (contactName === searchName || contactName.includes(searchName) || searchName.includes(contactName)) {
                console.log(`[bling-sync-orders] Found matching contact: ${contact.id} - ${contact.nome}`);
                
                // Salvar o bling_contact_id no customer
                if (customer?.id) {
                  await supabase
                    .from('customers')
                    .update({ bling_contact_id: contact.id })
                    .eq('id', customer.id)
                    .eq('tenant_id', tenantId);
                  console.log(`[bling-sync-orders] Saved existing bling_contact_id ${contact.id} to customer ${customer.id}`);
                }
                
                return contact.id;
              }
            }
          }
        } catch (searchError) {
          console.log('[bling-sync-orders] Error searching for existing contact:', searchError);
        }
      }
      
      // Ainda não achou: tenta pesquisar pelo próprio CPF
      // Se não encontrou, tentar buscar pelo CPF diretamente
      if (customerCpf) {
        console.log(`[bling-sync-orders] Trying to search by CPF: ${customerCpf}`);
        try {
          const { response: searchByCpfRes, text: searchByCpfText } = await blingFetchWithRetry(
            `${BLING_API_URL}/contatos?pagina=1&limite=1&pesquisa=${encodeURIComponent(customerCpf)}`,
            {
              headers: {
                'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
                'Accept': 'application/json',
              },
            },
            { label: 'search-contact-by-cpf-after-duplicate' }
          );
          
          if (searchByCpfRes.ok) {
            const cpfData = JSON.parse(searchByCpfText);
            const contact = cpfData?.data?.[0];
            if (contact?.id) {
              console.log(`[bling-sync-orders] Found contact by CPF: ${contact.id} - ${contact.nome}`);
              
              if (customer?.id) {
                await supabase
                  .from('customers')
                  .update({ bling_contact_id: contact.id })
                  .eq('id', customer.id)
                  .eq('tenant_id', tenantId);
              }
              
              return contact.id;
            }
          }
        } catch (cpfSearchError) {
          console.log('[bling-sync-orders] Error searching by CPF:', cpfSearchError);
        }
      }
    }
    
    throw new Error(`Bling API error creating contact: ${createRes.status} - ${createText}`);
  }

  // Contato criado: lê o ID devolvido pelo Bling
  const created = JSON.parse(createText);
  const id = created?.data?.id ?? created?.id;
  let numericId: number | null = null;
  if (typeof id === 'number') numericId = id;
  else if (typeof id === 'string' && /^\d+$/.test(id)) numericId = Number(id);

  if (!numericId) {
    throw new Error('Contato criado no Bling, mas não foi possível obter o ID do contato na resposta.');
  }

  // Salvar o bling_contact_id no customer para uso futuro
  if (customer?.id) {
    await supabase
      .from('customers')
      .update({ bling_contact_id: numericId })
      .eq('id', customer.id)
      .eq('tenant_id', tenantId);
    console.log(`[bling-sync-orders] Created and saved bling_contact_id ${numericId} to customer ${customer.id}`);
  }

  return numericId;
}

// ===== Seção: Envio do pedido ao Bling =====
/** Resultado do envio: pedido criado agora ou que já existia no Bling (com o ID do pedido no Bling). */
type SendOrderResult =
  | { kind: 'created'; blingOrderId: number; raw: any }
  | { kind: 'already_exists'; blingOrderId: number; raw: any };

/** Opção de frete personalizada da loja, com a transportadora/serviço do Bling que ela representa. */
// Interface for custom shipping option with carrier mapping
interface CustomShippingOption {
  id: string;
  name: string;
  carrier_service_id: number | null;
  carrier_service_name: string | null;
  price: number;
  delivery_days: number;
}

/** Procura no Bling a logística Frenet e o serviço que corresponde ao frete escolhido; devolve apelido do serviço, transportadora e descrição (ou null). */
async function resolveBlingFrenetShippingDetails(
  accessToken: string,
  serviceName: string,
  shippingServiceId: unknown,
  freteNome: string,
): Promise<{ servicoAlias: string; transportadorNome: string; logisticaDescricao: string } | null> {
  // Junta os nomes/códigos possíveis do serviço para comparar com os cadastrados no Bling
  const normalizedService = normalizeFrenetServiceLabel(serviceName || freteNome);
  const serviceCode = getFrenetServiceCodeCandidate(shippingServiceId);
  const candidates = [
    serviceName,
    normalizedService,
    freteNome,
    stripFrenetPrefix(freteNome),
    serviceCode,
    serviceCode.replace(/^0+/, ''),
  ]
    .map((candidate) => String(candidate || '').trim())
    .filter(Boolean);
  const candidateKeys = new Set(candidates.map(normalizeShippingText).filter(Boolean));

  if (candidateKeys.size === 0) return null;

  // Lista as logísticas Frenet habilitadas no Bling e, se preciso, busca o detalhe de cada uma (com os serviços)
  try {
    const { response, text } = await blingFetchWithRetry(
      `${BLING_API_URL}/logisticas?tipoIntegracao=Frenet&situacao=H&limite=100`,
      {
        method: 'GET',
        headers: {
          'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
        },
      },
      { maxAttempts: 3, label: 'list-frenet-logistics' }
    );

    if (!response.ok) {
      console.log('[bling-sync-orders] Não foi possível consultar logísticas Frenet no Bling:', response.status, text.slice(0, 300));
      return null;
    }

    const parsed = JSON.parse(text || '{}');
    const logistics = Array.isArray(parsed?.data) ? parsed.data : [];

    for (const logistic of logistics) {
      let logisticDetail = logistic;
      const hasDetailedServices = Array.isArray(logistic?.servicos) && logistic.servicos.some((service: any) => service?.descricao || service?.aliases || service?.transportador);

      if (logistic?.id && !hasDetailedServices) {
        await delay(350);
        const { response: detailResponse, text: detailText } = await blingFetchWithRetry(
          `${BLING_API_URL}/logisticas/${logistic.id}?listarServicosInativos=true`,
          {
            method: 'GET',
            headers: {
              'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
            },
          },
          { maxAttempts: 3, label: `get-frenet-logistic-${logistic.id}` }
        );

        if (detailResponse.ok) {
          logisticDetail = JSON.parse(detailText || '{}')?.data || logistic;
        }
      }

      // Procura um serviço ativo que case com algum dos nomes/códigos do frete
      const services = Array.isArray(logisticDetail?.servicos) ? logisticDetail.servicos : [];
      for (const service of services) {
        if (service?.ativo === false) continue;
        if (!matchesLogisticService(service, candidateKeys)) continue;

        const servicoAlias = chooseLogisticServiceAlias(service, candidateKeys);
        const transportadorNome = String(
          service?.transportador?.nome ||
          service?.transportador?.contato?.nome ||
          service?.transportador?.descricao ||
          inferFrenetCarrierName(freteNome, normalizedService)
        ).trim();
        const logisticaDescricao = String(logisticDetail?.descricao || logistic?.descricao || 'Frenet').trim();

        if (servicoAlias) {
          console.log('[bling-sync-orders] Serviço Frenet localizado no Bling:', { logisticaDescricao, servicoAlias, transportadorNome });
          return { servicoAlias, transportadorNome, logisticaDescricao };
        }
      }
    }

    console.log('[bling-sync-orders] Nenhum serviço Frenet correspondente encontrado no Bling para:', candidates);
    return null;
  } catch (error) {
    console.log('[bling-sync-orders] Erro ao resolver logística Frenet no Bling:', error instanceof Error ? error.message : String(error));
    return null;
  }
}

/**
 * Monta e envia UM pedido do Cartzy para o Bling (pedido de venda). Recebe o pedido, os itens, o cliente, o token e as
 * configurações (fiscais, frete, formas de pagamento). resyncSuffix muda o número para reenvio; skipStock envia os itens como
 * produto-serviço técnico para não baixar estoque. Devolve o ID do pedido no Bling (criado agora ou que já existia).
 */
async function sendOrderToBling(
  order: any, 
  cartItems: any[], 
  customer: any, 
  accessToken: string, 
  supabase: any,
  tenantId: string,
  storeId?: number,
  fiscalData?: {
    store_state: string | null;
    default_ncm: string | null;
    default_cfop_same_state: string | null;
    default_cfop_other_state: string | null;
    default_ipi: number | null;
    default_icms_situacao: string | null;
    default_icms_origem: string | null;
    default_pis_cofins: string | null;
    default_unit: string | null;
  },
  activeShippingProvider?: string | null,
  customShippingOptions?: CustomShippingOption[],
  blingPaymentIds?: {
    pix?: number | null;
    credit_card?: number | null;
    boleto?: number | null;
    debit_card?: number | null;
    other?: number | null;
  },
  resyncSuffix?: string,
  skipStock?: boolean
): Promise<SendOrderResult> {
  // Com até 2 integrações de frete ativas, vale a transportadora escolhida no checkout (gravada no pedido).
  // Pedidos antigos não têm esse campo e seguem usando a integração ativa da empresa.
  if (order?.shipping_provider) activeShippingProvider = String(order.shipping_provider);

  // Pedido sem itens não pode ser enviado
  if (!cartItems || cartItems.length === 0) {
    throw new Error('O pedido não possui itens para enviar ao Bling');
  }

  // Garante o contato (cliente) no Bling
  const contactId = await getOrCreateBlingContactId(order, customer, accessToken, supabase, tenantId);

  // PRIORIDADE: dados do PEDIDO (order) sempre prevalecem sobre cadastro do customer.
  // O endereço do pedido representa o endereço de entrega atual informado pelo cliente,
  // enquanto o cadastro pode estar desatualizado.
  const customerCep = (order.customer_cep || customer?.cep || '').replace(/\D/g, '');
  const customerStreet = order.customer_street || customer?.street || '';
  const customerNumber = order.customer_number || customer?.number || 'S/N';
  const customerComplement = order.customer_complement || customer?.complement || '';
  const customerNeighborhood = order.customer_neighborhood || customer?.neighborhood || '';
  const customerCity = order.customer_city || customer?.city || '';
  const customerState = normalizeUF(order.customer_state || customer?.state || '');
  const customerName = order.customer_name || customer?.name || 'Cliente';

  // CFOP: um valor para cliente do mesmo estado da loja, outro para outro estado
  // Determinar CFOP com base no estado do cliente vs estado da loja
  let cfop: string | null = null;
  if (fiscalData?.store_state && customerState) {
    const isSameState = customerState.toUpperCase() === fiscalData.store_state.toUpperCase();
    cfop = isSameState ? fiscalData.default_cfop_same_state : fiscalData.default_cfop_other_state;
    console.log(`[bling-sync-orders] CFOP: cliente=${customerState}, loja=${fiscalData.store_state}, mesmo estado=${isSameState}, cfop=${cfop}`);
  }

  // ===== Montagem dos itens do pedido =====
  // Processar itens - buscar bling_product_id quando necessário
  // Cache local para evitar enviar códigos duplicados no mesmo pedido
  const productCodesSeen = new Map<string, { hasBlindId: boolean; blingProductId?: number }>();
  const processedItems: any[] = [];
  const noStockServiceProductId = skipStock ? await ensureBlingNoStockServiceProduct(accessToken) : null;
  const originalItemsSummary = cartItems
    .map((item: any) => `${item.qty || 1}x ${item.product_name || 'Produto'}${item.product_code ? ` (${item.product_code})` : ''}`)
    .join('; ');
  
  for (const [itemIndex, item] of cartItems.entries()) {
    const itemData: any = {
      quantidade: item.qty || 1,
      valor: Number(item.unit_price) || 0,
      unidade: fiscalData?.default_unit || 'UN',
    };

    let blingProductId = skipStock ? noStockServiceProductId : item.bling_product_id;
    const productCode = item.product_code || `PROD-${item.id}`;

    // Verificar se já processamos este código neste pedido
    const seenProduct = productCodesSeen.get(productCode);

    // Se não tem bling_product_id, tentar buscar no Bling pelo código
    if (!skipStock && !blingProductId) {
      // Se já vimos este código e encontramos um ID, usar o mesmo
      if (seenProduct?.blingProductId) {
        blingProductId = seenProduct.blingProductId;
        console.log(`[bling-sync-orders] Item "${item.product_name}" usando bling_product_id cacheado: ${blingProductId}`);
      } else if (!seenProduct) {
        // Primeira vez vendo este código - buscar no Bling
        console.log(`[bling-sync-orders] Item "${item.product_name}" sem bling_product_id, buscando no Bling pelo código: ${productCode}`);
        const foundId = await findBlingProductByCode(accessToken, productCode);
        if (foundId) {
          blingProductId = foundId;
          // Salvar no banco para uso futuro (só se product_id existir)
          if (item.product_id) {
            await supabase
              .from('products')
              .update({ bling_product_id: foundId })
              .eq('id', item.product_id)
              .eq('tenant_id', tenantId);
            console.log(`[bling-sync-orders] Encontrado e salvo bling_product_id ${foundId} para produto ${item.product_id}`);
          } else {
            console.log(`[bling-sync-orders] Encontrado bling_product_id ${foundId} para código ${productCode} (produto deletado, não salvo no DB)`);
          }
          productCodesSeen.set(productCode, { hasBlindId: true, blingProductId: foundId });
        } else {
          // Marcar que já vimos mas não encontramos - NÃO enviar duplicado
          productCodesSeen.set(productCode, { hasBlindId: false });
        }
      }
    }

    // Monta a referência do produto no item: por ID do Bling quando existe, senão por código e descrição
    // Se o produto tem bling_product_id (original ou encontrado), referenciar por ID
    if (blingProductId) {
      itemData.produto = { id: blingProductId };
      if (skipStock) {
        itemData.descricao = `Item sem baixa de estoque ${order.id}-${itemIndex + 1}`;
        console.log(`[bling-sync-orders] Item "${item.product_name}" usando produto-serviço sem estoque: ${blingProductId}`);
      } else {
        console.log(`[bling-sync-orders] Item "${item.product_name}" usando bling_product_id: ${blingProductId}`);
      }
      // SEMPRE atualizar dados fiscais (UN, NCM) no cadastro do produto no Bling
      // Mesmo sem fiscalData explícito, garantir que "UN" esteja definido
      if (!skipStock) {
        await updateBlingProductFiscalData(accessToken, blingProductId, {
          default_unit: fiscalData?.default_unit || 'UN',
          default_ncm: fiscalData?.default_ncm || null,
        });
      }
    } else {
      // Fallback: enviar código e descrição apenas se for a PRIMEIRA vez vendo este código
      if (!seenProduct) {
        // Em skipStock, NÃO enviar código (evita vínculo com produto no Bling e baixa de estoque)
        if (!skipStock) {
          itemData.codigo = productCode;
        }
        itemData.descricao = skipStock
          ? `Item Cartzy sem estoque ${order.id}-${itemIndex + 1}-${crypto.randomUUID().slice(0, 6)}`
          : (item.product_name || 'Produto');
        console.log(`[bling-sync-orders] Item "${item.product_name}" ${skipStock ? '(SEM ESTOQUE)' : 'não encontrado no Bling, criando com código'}: ${productCode}`);
        // Registrar no seen para evitar duplicatas
        if (!productCodesSeen.has(productCode)) {
          productCodesSeen.set(productCode, { hasBlindId: false });
        }
      } else {
        // Item duplicado sem ID no Bling - somar quantidade ao item anterior
        const existingIdx = processedItems.findIndex(
          (pi: any) => pi.codigo === productCode || pi.descricao?.includes(`[${productCode}]`) || (pi.produto?.id && seenProduct?.blingProductId && pi.produto.id === seenProduct.blingProductId)
        );
        if (existingIdx >= 0) {
          processedItems[existingIdx].quantidade += (item.qty || 1);
          processedItems[existingIdx].valor = Number(item.unit_price) || processedItems[existingIdx].valor;
          console.log(`[bling-sync-orders] Item duplicado "${item.product_name}" - somado ao item existente, nova qty: ${processedItems[existingIdx].quantidade}`);
          continue; // Skip adding this item separately
        } else {
          // Fallback: usar sufixo único
          const uniqueSuffix = `-${processedItems.length + 1}`;
          if (!skipStock) {
            itemData.codigo = `${productCode}${uniqueSuffix}`;
          }
          itemData.descricao = skipStock
            ? `Item Cartzy sem estoque ${order.id}-${itemIndex + 1}-${crypto.randomUUID().slice(0, 6)}`
            : (item.product_name || 'Produto');
          console.log(`[bling-sync-orders] Item duplicado "${item.product_name}" - usando ${skipStock ? 'descrição única' : 'código único'}: ${productCode}${uniqueSuffix}`);
        }
      }
    }

    // Dados fiscais do item (NCM, CFOP, origem, ICMS, PIS/COFINS)
    // Adicionar dados fiscais ao item se configurados (pular quando skipStock para minimizar validações)
    if (!skipStock) {
      if (fiscalData?.default_ncm) {
        itemData.ncm = fiscalData.default_ncm;
      }
      if (cfop) {
        itemData.cfop = cfop;
      }
      if (fiscalData?.default_icms_origem) {
        itemData.origem = fiscalData.default_icms_origem;
      }

      // Adicionar tributos diretamente no item (necessário para nota fiscal)
      if (fiscalData && (fiscalData.default_icms_situacao || fiscalData.default_pis_cofins)) {
        itemData.tributos = {};

        if (fiscalData.default_icms_situacao) {
          itemData.tributos.icms = {
            situacao: fiscalData.default_icms_situacao,
            origem: fiscalData.default_icms_origem || '0',
          };
        }

        if (fiscalData.default_pis_cofins) {
          itemData.tributos.pis = { situacao: fiscalData.default_pis_cofins };
          itemData.tributos.cofins = { situacao: fiscalData.default_pis_cofins };
        }
      }
    }

    processedItems.push(itemData);
  }

  // ATENÇÃO: ao juntar itens com o mesmo produto do Bling, fica o preço do primeiro; no modo sem estoque todos os itens usam o mesmo produto técnico e viram uma linha só.
  // CONSOLIDAR itens duplicados (mesmo produto.id no Bling) somando quantidades
  const consolidatedItems: any[] = [];
  const blingIdMap = new Map<number, number>(); // blingProductId -> index in consolidatedItems
  
  for (const item of processedItems) {
    const blingId = item.produto?.id;
    if (blingId && blingIdMap.has(blingId)) {
      const existingIdx = blingIdMap.get(blingId)!;
      consolidatedItems[existingIdx].quantidade += item.quantidade;
      console.log(`[bling-sync-orders] Consolidado item duplicado bling_product_id=${blingId}, nova qty=${consolidatedItems[existingIdx].quantidade}`);
    } else {
      if (blingId) blingIdMap.set(blingId, consolidatedItems.length);
      consolidatedItems.push(item);
    }
  }

  // ===== Montagem do pedido (cabeçalho, situação e tributos) =====
  // Bling v3: situacao do pedido (0=Em aberto, 6=Em andamento, 9=Atendido, 12=Cancelado)
  // numeroLoja é o número visível para busca no painel
  // loja vincula o pedido a um canal de venda específico
  // IMPORTANTE: Usamos prefixo "OZ-" para evitar conflito com pedidos de outros canais (Shopee, ML, etc)
  const orderNumber = resyncSuffix ? `OZ-${order.id}-${resyncSuffix}` : `OZ-${order.id}`;
  const blingOrder: any = {
    numero: orderNumber,
    numeroLoja: orderNumber,
    data: brDate(order.created_at),
    dataPrevista: order.event_date,
    contato: { id: contactId },
    itens: consolidatedItems,
    observacoes: order.observation || '',
    observacoesInternas: `Pedido ID: ${order.id} | Evento: ${order.event_type}${skipStock ? ` | SEM BAIXA DE ESTOQUE | Itens originais: ${originalItemsSummary}` : ''}`,
  };

  // Situação e tributos apenas quando NÃO está em modo skipStock
  if (!skipStock) {
    blingOrder.situacao = { id: 0 }; // 0 = Em aberto

    // Adicionar tributos do pedido se configurados
    if (fiscalData && (fiscalData.default_icms_situacao || fiscalData.default_pis_cofins || fiscalData.default_ipi !== null)) {
      blingOrder.tributos = {};

      if (fiscalData.default_icms_situacao) {
        blingOrder.tributos.icms = {
          situacao: fiscalData.default_icms_situacao,
          origem: fiscalData.default_icms_origem || '0',
        };
      }

      if (fiscalData.default_pis_cofins) {
        blingOrder.tributos.pis = { situacao: fiscalData.default_pis_cofins };
        blingOrder.tributos.cofins = { situacao: fiscalData.default_pis_cofins };
      }

      if (fiscalData.default_ipi !== null && fiscalData.default_ipi !== undefined) {
        blingOrder.tributos.ipi = { aliquota: fiscalData.default_ipi };
      }

      console.log('[bling-sync-orders] Tributos adicionados:', JSON.stringify(blingOrder.tributos, null, 2));
    }
  } else {
    console.log('[bling-sync-orders] skipStock: OMITINDO situação e tributos para evitar baixa de estoque');
  }

  // ===== Frete: valor e nome lidos do texto de observação do pedido =====
  // Extrair valor do frete da observação (formato: "Frete: R$ XX,XX" ou "frete de R$ XX,XX")
  let freteValor = 0;
  let freteNome = '';
  const observacao = order.observation || '';
  
  // Função para converter valor monetário brasileiro para número
  // Suporta formatos: "30,41" | "30.41" | "1.234,56" | "1234.56"
  const parseMonetaryValue = (value: string): number => {
    if (!value) return 0;
    const cleaned = value.trim();
    
    // Se tem vírgula como decimal (formato BR: "30,41" ou "1.234,56")
    if (cleaned.includes(',')) {
      // Remove pontos de milhar e troca vírgula por ponto
      return parseFloat(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
    }
    
    // Formato com ponto como decimal ("30.41")
    // Verificar se é milhar ou decimal baseado na posição
    const dotCount = (cleaned.match(/\./g) || []).length;
    if (dotCount === 1) {
      const parts = cleaned.split('.');
      // Se tem 2 casas decimais após o ponto, é decimal
      if (parts[1] && parts[1].length <= 2) {
        return parseFloat(cleaned) || 0;
      }
      // Senão, pode ser milhar (ex: "1.234" = 1234)
      return parseFloat(cleaned.replace('.', '')) || 0;
    }
    
    // Múltiplos pontos = formato milhar (ex: "1.234.567")
    return parseFloat(cleaned.replace(/\./g, '')) || 0;
  };
  
  // Padrões comuns de frete na observação:
  // "[FRETE] Melhor Envio - SEDEX | R$ 12.03 | Prazo: 2 dias úteis"
  // "[FRETE] Correios - PAC | R$ 30,41 | Prazo: 6 dias úteis"
  // "[FRETE] Mandae Econômico | R$ 22,50 | Prazo: 5 dias úteis"
  // "[FRETE] Retirada"
  // "Frete: PAC R$ 30,41 (6 dias úteis)"
  
  // Primeiro padrão: [FRETE] Nome - Serviço | R$ XX,XX | Prazo: X dias
  // Formato atual (linha que começa com a marca de frete entre colchetes)
  const freteNovoFormatoMatch = observacao.match(/\[FRETE\]\s*([^|]+?)\s*\|\s*R\$\s*([\d.,]+)/i);
  if (freteNovoFormatoMatch) {
    freteNome = freteNovoFormatoMatch[1].trim();
    freteValor = parseMonetaryValue(freteNovoFormatoMatch[2]);
  }
  
  // Segundo padrão: [FRETE] Retirada (sem valor)
  if (!freteNome && observacao.match(/\[FRETE\]\s*Retirada/i)) {
    freteNome = 'Retirada';
    freteValor = 0;
  }
  
  // Terceiro padrão: [FRETE] Frete Grátis (sem valor ou R$ 0,00)
  if (!freteNome && observacao.match(/\[FRETE\]\s*Frete\s*Gr[áa]tis/i)) {
    freteNome = 'Frete Grátis';
    freteValor = 0;
  }
  
  // Padrão legado: "Frete: XXX R$ YY,ZZ"
  if (!freteNome && !freteValor) {
    const freteLinhaMatch = observacao.match(/[Ff]rete[:\s]+([^R$\n]+?)(?:\s*[-–]?\s*R\$\s*([\d.,]+))/);
    if (freteLinhaMatch) {
      freteNome = freteLinhaMatch[1].trim().replace(/[-–]\s*$/, '').trim();
      freteValor = parseMonetaryValue(freteLinhaMatch[2]);
    }
  }
  
  // Padrão alternativo: "Transporte: XXX R$ YY,ZZ"
  if (!freteNome && !freteValor) {
    const altMatch = observacao.match(/(?:transporte|envio)[:\s]+([^R$\n]+?)(?:\s*[-–]?\s*R\$\s*([\d.,]+))/i);
    if (altMatch) {
      freteNome = altMatch[1].trim().replace(/[-–]\s*$/, '').trim();
      freteValor = parseMonetaryValue(altMatch[2]);
    }
  }
  
  // Fallback: buscar qualquer padrão "R$ XX,XX" se houver palavra "frete"
  if (freteValor === 0 && observacao.toLowerCase().includes('frete') && !observacao.toLowerCase().includes('grátis') && !observacao.toLowerCase().includes('retirada')) {
    const valorMatch = observacao.match(/R\$\s*([\d.,]+)/);
    if (valorMatch) {
      freteValor = parseMonetaryValue(valorMatch[1]);
    }
  }
  
  // Limpa o nome do frete para o Bling (sem prazo, sem separadores nas pontas, sem nome da integração, máx. 50 letras)
  // Limpar nome do frete - remover caracteres extras como "|", "-" no início/fim, prazos, etc.
  if (freteNome) {
    // Remover prazos entre parênteses
    freteNome = freteNome.replace(/\s*\([^)]*\)\s*/g, '').trim();
    // Remover | e - no início e fim
    freteNome = freteNome.replace(/^[\s|\-–]+|[\s|\-–]+$/g, '').trim();
    // Remover prefixos de integração do início para deixar só o serviço/transportadora
    freteNome = freteNome.replace(/^(Melhor\s*Envio|Correios|Frenet)\s*[-–]\s*/i, '').trim();
    // Limitar tamanho para o Bling aceitar
    if (freteNome.length > 50) {
      freteNome = freteNome.substring(0, 50);
    }
  }
  
  // ===== Frete: integração de logística e serviço no Bling =====
  // Identificar qual integração de logística usar
  // PRIORIDADE 1: Verificar se o frete é uma opção customizada com carrier_service_name mapeado
  // PRIORIDADE 2: Usar a integração de frete ativa do tenant
  let logisticaIntegracao = '';
  let servicoFrete = '';
  let transportadorFrete = '';
  let customShippingMatch: CustomShippingOption | undefined;
  
  // Buscar opção customizada pelo nome do frete (ex: "Frete Fixo - Envio" na observação)
  if (customShippingOptions && customShippingOptions.length > 0) {
    // Extrair nome da opção customizada da observação
    // Formato: "[FRETE] Envio - Frete Fixo - Envio | R$ 15.90 | Prazo: ..."
    // Queremos encontrar "Frete Fixo - Envio" 
    const observacaoLower = observacao.toLowerCase();
    
    for (const option of customShippingOptions) {
      const optionNameLower = option.name.toLowerCase();
      // Verificar se o nome da opção está na observação
      if (observacaoLower.includes(optionNameLower)) {
        customShippingMatch = option;
        console.log(`[bling-sync-orders] Custom shipping option matched: "${option.name}" -> carrier: ${option.carrier_service_name || 'none'}`);
        break;
      }
    }
    
    // Se encontrou opção customizada com carrier mapeado
    if (customShippingMatch?.carrier_service_name) {
      // Extrair provider e serviço do carrier_service_name (ex: "Mandae - Econômico")
      const carrierParts = customShippingMatch.carrier_service_name.split(' - ');
      if (carrierParts.length >= 2) {
        // Primeira parte é o provider (Mandae, Melhor Envio, Correios)
        logisticaIntegracao = carrierParts[0].trim();
        // Segunda parte é o serviço (Econômico, SEDEX, PAC, etc)
        servicoFrete = carrierParts.slice(1).join(' - ').trim();
        console.log(`[bling-sync-orders] Custom shipping carrier mapped: logistica="${logisticaIntegracao}", servico="${servicoFrete}"`);
      } else {
        // Se não tem separador, usar o nome completo como logística
        logisticaIntegracao = customShippingMatch.carrier_service_name.trim();
        console.log(`[bling-sync-orders] Custom shipping carrier (single part): logistica="${logisticaIntegracao}"`);
      }
    }
  }
  
  // FALLBACK: Se não encontrou opção customizada, usar provider ativo
  if (!logisticaIntegracao && activeShippingProvider) {
    // Mapear provider do banco para nome do Bling
    const providerMapping: Record<string, string> = {
      'melhor_envio': 'Melhor Envio',
      'mandae': 'Mandae',
      'correios': 'Correios',
      'frenet': 'Frenet',
      'superfrete': 'SuperFrete',
      'meuscorreios': 'Correios',
    };
    
    logisticaIntegracao = providerMapping[activeShippingProvider] || '';
    console.log(`[bling-sync-orders] Logística definida pela integração ativa: ${activeShippingProvider} -> ${logisticaIntegracao}`);
  }
  
  if (!logisticaIntegracao && !activeShippingProvider) {
    console.log('[bling-sync-orders] Nenhuma integração de frete ativa encontrada para o tenant');
  }
  
  // Se ainda não tem serviço definido, extrair do nome do frete
  if (!servicoFrete) {
    const servicoMatch = freteNome.match(/(?:[-–]\s*)?(SEDEX|PAC|Mini\s*Envios?|Pac\s*Mini|Econômico|Express|Standard|Rápido)/i);
    if (servicoMatch) {
      servicoFrete = servicoMatch[1].toUpperCase().replace('ECONOMICO', 'Econômico').replace('MINIENVIO', 'Mini Envios').replace('RAPIDO', 'Rápido');
    }
  }

  // Frete pela Frenet tem tratamento especial no Bling
  const isFrenetShipping = activeShippingProvider === 'frenet';

  // Ajuste específico da Frenet: no Bling, `transporte.contato.nome` é o transportador,
  // e o destinatário deve ir em `transporte.etiqueta`. Também tentamos usar o alias real
  // do serviço configurado no Bling para que o dropdown "Logística" seja preenchido.
  if (isFrenetShipping) {
    const freteNomeOriginal = freteNome;
    const frenetServiceLabel = normalizeFrenetServiceLabel(servicoFrete || freteNomeOriginal);

    if (frenetServiceLabel) {
      servicoFrete = frenetServiceLabel;
    }

    transportadorFrete = inferFrenetCarrierName(freteNomeOriginal, servicoFrete);
    freteNome = transportadorFrete;

    const resolvedFrenetDetails = await resolveBlingFrenetShippingDetails(
      accessToken,
      servicoFrete,
      order.shipping_service_id,
      freteNomeOriginal,
    );

    if (resolvedFrenetDetails) {
      servicoFrete = resolvedFrenetDetails.servicoAlias;
      transportadorFrete = resolvedFrenetDetails.transportadorNome || transportadorFrete;
      freteNome = transportadorFrete;
      logisticaIntegracao = resolvedFrenetDetails.logisticaDescricao || logisticaIntegracao;
    }
  }
  
  console.log('[bling-sync-orders] Frete extraído:', { freteNome, freteValor, logisticaIntegracao, servicoFrete, transportadorFrete, activeShippingProvider, customShippingMatch: customShippingMatch?.name || null });

  // ===== Frete: bloco de transporte do pedido =====
  // Adicionar dados de transporte/entrega se tiver endereço
  if (customerCep && customerStreet) {
    blingOrder.transporte = {
      frete: freteValor,
      fretePorConta: 0, // 0 = Remetente, 1 = Destinatário
      contato: isFrenetShipping ? {
        nome: transportadorFrete || freteNome || 'Transportadora Frenet',
      } : {
        nome: customerName,
        endereco: customerStreet,
        numero: customerNumber,
        complemento: customerComplement,
        bairro: customerNeighborhood,
        cep: customerCep,
        municipio: customerCity,
        uf: customerState,
      },
    };

    if (isFrenetShipping) {
      blingOrder.transporte.etiqueta = {
        nome: customerName,
        endereco: customerStreet,
        numero: customerNumber,
        complemento: customerComplement,
        bairro: customerNeighborhood,
        cep: customerCep,
        municipio: customerCity,
        uf: customerState,
      };
    }
    
    // Adicionar transportadora se identificada
    if (freteNome) {
      blingOrder.transporte.transportador = freteNome;
    }
    
    // Adicionar integração de logística se identificada
    // O Bling espera o nome da integração, não o ID
    if (logisticaIntegracao) {
      blingOrder.transporte.logistica = logisticaIntegracao;
      console.log(`[bling-sync-orders] Logística identificada: ${logisticaIntegracao}`);
    }
    
    // Adicionar serviço de frete nos volumes se identificado
    if (servicoFrete) {
      blingOrder.transporte.volumes = [{
        ...(isFrenetShipping ? { id: 0 } : {}),
        servico: servicoFrete,
      }];
      console.log(`[bling-sync-orders] Serviço de frete: ${servicoFrete}`);
    }
    
    console.log('[bling-sync-orders] Adicionando dados de transporte ao pedido:', JSON.stringify(blingOrder.transporte, null, 2));
  } else if (freteValor > 0) {
    // Se não tem endereço mas tem frete, adicionar só o valor
    blingOrder.transporte = {
      frete: freteValor,
      fretePorConta: 0,
    };
    if (freteNome) {
      blingOrder.transporte.transportador = freteNome;
    }
    if (logisticaIntegracao) {
      blingOrder.transporte.logistica = logisticaIntegracao;
    }
    if (servicoFrete) {
      blingOrder.transporte.volumes = [{
        ...(isFrenetShipping ? { id: 0 } : {}),
        servico: servicoFrete,
      }];
    }
    if (isFrenetShipping) {
      blingOrder.transporte.contato = {
        nome: transportadorFrete || freteNome || 'Transportadora Frenet',
      };
    }
    console.log('[bling-sync-orders] Adicionando apenas valor de frete:', freteValor);
  }

  // ===== Pagamento: parcelas com a forma de pagamento configurada no Bling =====
  // Adicionar parcelas/pagamento se o pedido tem info de pagamento e IDs configurados
  if (order.payment_method && blingPaymentIds) {
    const methodMap: Record<string, number | null | undefined> = {
      pix: blingPaymentIds.pix,
      credit_card: blingPaymentIds.credit_card,
      boleto: blingPaymentIds.boleto,
      debit_card: blingPaymentIds.debit_card,
      account_money: blingPaymentIds.pix, // MP account_money -> PIX
    };
    
    const blingPaymentId = methodMap[order.payment_method] || blingPaymentIds.other;
    
    if (blingPaymentId) {
      const installments = order.payment_installments || 1;
      const totalAmount = Number(order.total_amount) || 0;
      const parcelas: any[] = [];
      
      // ATENÇÃO: cada parcela é o total dividido e arredondado; a soma das parcelas pode diferir do total em alguns centavos.
      for (let i = 0; i < installments; i++) {
        parcelas.push({
          dataVencimento: brDate(order.created_at),
          valor: Math.round((totalAmount / installments) * 100) / 100,
          formaPagamento: { id: blingPaymentId },
        });
      }
      
      blingOrder.parcelas = parcelas;
      
      const methodNames: Record<string, string> = {
        pix: 'PIX',
        credit_card: 'Cartão de Crédito',
        boleto: 'Boleto',
        debit_card: 'Cartão de Débito',
        account_money: 'PIX (Conta MP)',
      };
      const methodName = methodNames[order.payment_method] || order.payment_method;
      console.log(`[bling-sync-orders] Pagamento: ${methodName} em ${installments}x, Bling forma ID: ${blingPaymentId}`);
    } else {
      console.log(`[bling-sync-orders] Método de pagamento "${order.payment_method}" sem ID configurado no Bling`);
    }
  }

  // Loja (canal de venda) do Bling à qual o pedido fica ligado
  // Vincular à loja Cartzy sempre que configurado.
  // Mesmo em skipStock (usa item "serviço" sem estoque), o pedido precisa aparecer na loja correta.
  if (storeId) {
    blingOrder.loja = { id: storeId };
    console.log(`[bling-sync-orders] Vinculando pedido à loja ID: ${storeId} (skipStock=${skipStock})`);
  }

  // ===== Envio do pedido ao Bling e tratamento da resposta =====
  console.log('[bling-sync-orders] Sending order to Bling:', JSON.stringify(blingOrder, null, 2));

  const { response, text: responseText } = await blingFetchWithRetry(
    `${BLING_API_URL}/pedidos/vendas`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify(blingOrder),
    },
    { label: 'create-sale-order' }
  );
  console.log('[bling-sync-orders] Bling API response status:', response.status);
  console.log('[bling-sync-orders] Bling API response:', responseText);

  // Bling às vezes responde 200 OK com texto puro (ex.: "excedeu o espaço" quando o plano estourou o limite).
  // Detectamos isso antes de tentar parsear como JSON.
  const trimmedText = (responseText || '').trim();
  const looksLikeJson = trimmedText.startsWith('{') || trimmedText.startsWith('[');

  // Resposta de erro (ou que não é JSON): tenta entender o motivo e dar uma mensagem clara
  if (!response.ok || !looksLikeJson) {
    if (responseText.includes('insufficient_scope')) {
      throw new Error(
        'Token do Bling sem permissão para VENDAS/PEDIDOS. No Bling, adicione os escopos de Vendas/Pedidos (leitura/escrita) ao seu aplicativo e autorize novamente.'
      );
    }

    // Limite de plano do Bling estourado — mensagem explícita para o usuário.
    if (/excedeu o espa[cç]o/i.test(responseText)) {
      throw new Error(
        'Bling recusou o envio: sua conta excedeu o limite do plano ("excedeu o espaço"). Faça upgrade do plano no Bling ou libere espaço (remova pedidos/produtos antigos) e tente novamente.'
      );
    }

    // ATENÇÃO: o pedido é enviado com número no formato OZ-id (às vezes com sufixo), mas a busca do pedido já existente usa só o id do pedido.
    // Se já existir no Bling, buscamos o ID e marcamos como sincronizado no nosso lado.
    if (response.status === 400 && isDuplicateNumeroError(responseText)) {
      const existingId = await findExistingBlingSaleOrderIdByNumero(accessToken, order.id, storeId);
      if (existingId) {
        return { kind: 'already_exists', blingOrderId: existingId, raw: { error: responseText } };
      }
    }

    // Alguns casos o Bling devolve erro de validação "A venda possui a mesma situação".
    if (
      response.status === 400 &&
      (responseText.includes('A venda possui a mesma situa') || responseText.includes('"code":50'))
    ) {
      const existingId = await findExistingBlingSaleOrderIdByNumero(accessToken, order.id, storeId);
      if (existingId) {
        return { kind: 'already_exists', blingOrderId: existingId, raw: { error: responseText } };
      }
    }

    // Recusado por falta de estoque: reenvia o mesmo pedido no modo sem baixa de estoque
    if (response.status === 400 && !skipStock && isInsufficientStockError(responseText)) {
      console.log('[bling-sync-orders] Bling recusou por estoque insuficiente. Reenviando automaticamente em modo SEM BAIXA DE ESTOQUE.');
      return await sendOrderToBling(
        order,
        cartItems,
        customer,
        accessToken,
        supabase,
        tenantId,
        storeId,
        fiscalData,
        activeShippingProvider,
        customShippingOptions,
        blingPaymentIds,
        resyncSuffix,
        true,
      );
    }

    throw new Error(`Bling API error: ${response.status} - ${responseText}`);
  }

  // Sucesso: lê o ID do pedido criado e, se houve baixa de estoque, lança o estoque e marca como Atendido
  let parsed: any;
  try {
    parsed = JSON.parse(responseText);
  } catch (_e) {
    throw new Error(`Bling retornou resposta inválida (não-JSON): ${responseText.slice(0, 200)}`);
  }
  const createdId = parsed?.data?.id ?? parsed?.id;
  const numericId = typeof createdId === 'number' ? createdId : (typeof createdId === 'string' && /^\d+$/.test(createdId) ? Number(createdId) : null);

  if (!numericId) {
    throw new Error('Pedido criado no Bling, mas não foi possível obter o ID na resposta.');
  }

  if (!skipStock) {
    await finalizeAsAttended(accessToken, supabase, tenantId, numericId);
  }

  return { kind: 'created', blingOrderId: numericId, raw: parsed };
}

/**
 * Todo pedido enviado ao Bling (com baixa de estoque): lança o estoque no depósito escolhido e,
 * nas lojas com transportadora com API, muda o pedido para "Atendido" (9).
 * Falha aqui nunca derruba o envio do pedido — só registra no log.
 */
async function finalizeAsAttended(accessToken: string, supabase: any, tenantId: string, blingOrderId: number) {
  try {
    const { data: cfg } = await supabase
      .from('integration_bling')
      .select('bling_deposit_id')
      .eq('tenant_id', tenantId)
      .maybeSingle();

    // Lança o estoque do pedido no depósito escolhido (ou no padrão do Bling se não houver)
    const headers = { 'Content-Type': 'application/json', 'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}` };
    // P-05: sem linha em integration_bling, usa o depósito padrão do Bling (mesmo caminho de "depósito não escolhido")
    const dep = Number(cfg?.bling_deposit_id) || 0;
    const stockUrl = `${BLING_API_URL}/pedidos/vendas/${blingOrderId}/lancar-estoque${dep ? `/${dep}` : ''}`;
    const stock = await blingFetchWithRetry(stockUrl, { method: 'POST', headers }, { label: `lancar-estoque-${blingOrderId}`, maxAttempts: 3 });
    console.log(`[bling-sync-orders] lancar-estoque ${blingOrderId}: ${stock.response.status} ${stock.text?.slice(0, 300)}`);

    // "Atendido" no Bling vale como POSTAGEM para lojas sem transportadora com API (erpCanConfirmPostage).
    // Nessas lojas, marcar Atendido na criação dispararia o "pedido enviado" antes da postagem real:
    // o estoque é baixado do mesmo jeito, mas o pedido fica "Em aberto" até a loja marcar Atendido ao postar.
    const atendidoEhPostagem = await erpCanConfirmPostage(supabase, tenantId);
    const sit = atendidoEhPostagem
      ? { response: { ok: true, status: 0 } as any, text: 'mantido Em aberto (Atendido = postagem nesta loja)' }
      : await blingFetchWithRetry(
          `${BLING_API_URL}/pedidos/vendas/${blingOrderId}/situacoes/9`,
          { method: 'PATCH', headers },
          { label: `situacao-atendido-${blingOrderId}`, maxAttempts: 3 }
        );
    console.log(`[bling-sync-orders] situacao ${blingOrderId}: ${sit.response.status} ${sit.text?.slice(0, 300)}`);

    // Registra o resultado (estoque e situação) no log de sincronização
    await supabase.from('bling_sync_logs').insert({
      tenant_id: tenantId,
      action: 'mark_attended',
      entity_type: 'order',
      bling_id: String(blingOrderId),
      status: stock.response.ok && sit.response.ok ? 'success' : 'error',
      details: JSON.stringify({ stock_status: stock.response.status, stock_body: stock.text?.slice(0, 500), situacao_status: sit.response.status, situacao_body: sit.text?.slice(0, 500), deposito: dep || null }),
    });
  } catch (e: any) {
    console.error(`[bling-sync-orders] Falha ao marcar pedido ${blingOrderId} como Atendido:`, e?.message || e);
    // P-05: a falha fica registrada para a loja/suporte enxergar, não só no console
    try {
      await supabase.from('bling_sync_logs').insert({
        tenant_id: tenantId,
        action: 'mark_attended',
        entity_type: 'order',
        bling_id: String(blingOrderId),
        status: 'error',
        details: JSON.stringify({ erro: String(e?.message || e).slice(0, 500) }),
      });
    } catch (_) { /* registro é melhor esforço */ }
  }
}

/** Lista pedidos de venda do Bling (uma página); lança erro se o Bling recusar. */
async function fetchOrdersFromBling(accessToken: string, page = 1, limit = 100): Promise<any> {
  const { response, text } = await blingFetchWithRetry(
    `${BLING_API_URL}/pedidos/vendas?pagina=${page}&limite=${limit}`,
    {
      headers: {
        'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
      },
    },
    { label: 'fetch-orders' }
  );

  if (!response.ok) {
    throw new Error(`Bling API error: ${response.status} - ${text}`);
  }

  return JSON.parse(text);
}

// Data (AAAA-MM-DD) no horário de Brasília: pedido feito à noite (após 21h) não pode cair no dia seguinte no Bling.
const brDate = (d: string | number | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(d));

// ===== Seção: Ponto de entrada HTTP =====
serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Cliente do banco com a chave de serviço
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Lê a ação e os parâmetros do corpo (pedido, lista de pedidos, período, pular estoque)
    const body = await req.json();
    const { action, tenant_id, order_id, order_ids, start_date, end_date, skip_stock } = body;

    console.log(`[bling-sync-orders] ========================================`);
    console.log(`[bling-sync-orders] Action: ${action}, Tenant: ${tenant_id}, Order: ${order_id}`);
    console.log(`[bling-sync-orders] Date range: ${start_date} to ${end_date}`);
    console.log(`[bling-sync-orders] skip_stock recebido: ${skip_stock}`);

    // ===== Seção: Ação sync_tracking sem empresa (modo cron, todas as empresas) =====
    // sync_tracking can run without tenant_id (iterates all tenants)
    if (action === 'sync_tracking' && !tenant_id) {
      console.log('[bling-sync-orders] SYNC_TRACKING for ALL tenants (cron mode)');
      
      // Busca todas as integrações Bling ativas com token
      // Fetch all active Bling integrations
      const { data: allIntegrations, error: allIntError } = await supabase
        .from('integration_bling')
        .select('tenant_id, access_token, refresh_token, client_id, client_secret, token_expires_at, sync_orders, app_mode')
        .eq('is_active', true)
        .not('access_token', 'is', null);
      
      if (allIntError || !allIntegrations || allIntegrations.length === 0) {
        console.log('[bling-sync-orders] No active Bling integrations found');
        return new Response(
          JSON.stringify({ success: true, message: 'No active Bling integrations', tenants_processed: 0 }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      console.log(`[bling-sync-orders] Found ${allIntegrations.length} active Bling integrations`);
      
      const allResults: any[] = [];
      
      for (const integration of allIntegrations) {
        try {
          const validToken = await getValidAccessToken(supabase, integration);
          if (!validToken) {
            console.log(`[bling-sync-orders] Could not get valid token for tenant ${integration.tenant_id}`);
            allResults.push({ tenant_id: integration.tenant_id, success: false, error: 'Invalid token' });
            continue;
          }
          
          // Pedidos pagos já enviados ao Bling que ainda não têm código de rastreio (até 100, mais recentes primeiro)
          // Buscar pedidos com bling_order_id mas sem tracking
          const { data: ordersToSync, error: ordersErr } = await supabase
            .from('orders')
            .select('id, bling_order_id, customer_phone, customer_name, tenant_id, melhor_envio_tracking_code, melhor_envio_shipment_id')
            .eq('tenant_id', integration.tenant_id)
            .eq('is_paid', true)
            .not('bling_order_id', 'is', null)
            .or('melhor_envio_tracking_code.is.null,melhor_envio_tracking_code.eq.')
            .order('created_at', { ascending: false })
            .limit(100);
          
          if (ordersErr || !ordersToSync || ordersToSync.length === 0) {
            console.log(`[bling-sync-orders] No orders to sync for tenant ${integration.tenant_id}`);
            allResults.push({ tenant_id: integration.tenant_id, success: true, synced: 0, checked: 0 });
            continue;
          }
          
          console.log(`[bling-sync-orders] Tenant ${integration.tenant_id}: ${ordersToSync.length} orders to check`);
          
          let syncedCount = 0;
          
          for (const order of ordersToSync) {
            try {
              await delay(350);
              
              // Lê o pedido no Bling (pausa de 350 ms antes) e procura o código de rastreio nos volumes
              const { response: detailRes, text: detailText } = await blingFetchWithRetry(
                `${BLING_API_URL}/pedidos/vendas/${order.bling_order_id}`,
                {
                  headers: {
                    'enable-jwt': '1', 'Authorization': `Bearer ${validToken}`,
                    'Accept': 'application/json',
                  },
                },
                { label: `get-order-${order.bling_order_id}` }
              );
              
              if (!detailRes.ok) {
                console.log(`[bling-sync-orders] Could not fetch Bling order ${order.bling_order_id}: ${detailRes.status}`);
                continue;
              }
              
              const blingOrder = JSON.parse(detailText);
              const volumes = blingOrder?.data?.transporte?.volumes || [];
              
              let trackingCode: string | null = null;
              for (const volume of volumes) {
                if (volume?.codigoRastreamento) {
                  trackingCode = volume.codigoRastreamento;
                  break;
                }
              }
              
              // Achou rastreio novo: grava no pedido (e marca postado quando o Atendido do Bling vale como postagem)
              if (trackingCode && trackingCode !== order.melhor_envio_tracking_code) {
                console.log(`[bling-sync-orders] Found tracking for order ${order.id}: ${trackingCode}`);
                
                // "Atendido" (9) só confirma postagem se o tenant não tiver transportadora com API
                const situacaoId = Number(blingOrder?.data?.situacao?.id ?? 0);
                const erpConfirms = situacaoId === 9 && await erpCanConfirmPostage(supabase, integration.tenant_id);
                const { error: updateError } = await supabase
                  .from('orders')
                  .update({
                    melhor_envio_tracking_code: trackingCode,
                    ...(erpConfirms ? { tracking_posted: true } : {}),
                  })
                  .eq('id', order.id);
                
                if (!updateError) {
                  syncedCount++;
                  // WhatsApp é enviado automaticamente pelo trigger trg_send_tracking_whatsapp
                  // somente quando o pedido estiver postado (tracking_posted = true)
                  console.log(`[bling-sync-orders] Tracking salvo para pedido ${order.id} (WhatsApp via trigger quando postado)`);
                }
              }
            } catch (orderError: any) {
              console.error(`[bling-sync-orders] Error processing order ${order.id}:`, orderError);
            }
          }
          
          allResults.push({ 
            tenant_id: integration.tenant_id, 
            success: true, 
            synced: syncedCount, 
            checked: ordersToSync.length 
          });
          
        } catch (tenantError: any) {
          console.error(`[bling-sync-orders] Error for tenant ${integration.tenant_id}:`, tenantError);
          allResults.push({ tenant_id: integration.tenant_id, success: false, error: tenantError.message });
        }
      }
      
      console.log(`[bling-sync-orders] SYNC_TRACKING completed for ${allResults.length} tenants`);
      
      // Devolve o resumo de todas as empresas processadas
      return new Response(
        JSON.stringify({ 
          success: true, 
          tenants_processed: allResults.length,
          total_synced: allResults.reduce((sum, r) => sum + (r.synced || 0), 0),
          details: allResults 
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Daqui para baixo todas as ações precisam de tenant_id
    if (!tenant_id) {
      return new Response(
        JSON.stringify({ error: 'tenant_id is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Carrega a integração Bling da empresa e confere: existe, está ativa e com envio de pedidos ligado
    const { data: integration, error: integrationError } = await supabase
      .from('integration_bling')
      .select('*')
      .eq('tenant_id', tenant_id)
      .single();

    if (integrationError || !integration) {
      console.error('[bling-sync-orders] Integration not found:', integrationError);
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

    if (!integration.sync_orders) {
      return new Response(
        JSON.stringify({ error: 'Order sync is not enabled for this tenant' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Garante um token válido (renova se estiver para vencer)
    const accessToken = await getValidAccessToken(supabase, integration);
    if (!accessToken) {
      return new Response(
        JSON.stringify({ error: 'Failed to get valid access token. Please reconnect Bling.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    let result;

    // ===== Seção: Ações por empresa =====
    switch (action) {
      // ----- Ação send_order: envia UM pedido ao Bling -----
      case 'send_order': {
        if (!order_id) {
          return new Response(
            JSON.stringify({ error: 'order_id is required for send_order action' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Busca o pedido da empresa
        const { data: order, error: orderError } = await supabase
          .from('orders')
          .select('*')
          .eq('id', order_id)
          .eq('tenant_id', tenant_id)
          .single();

        if (orderError || !order) {
          console.error('[bling-sync-orders] Order not found:', orderError);
          return new Response(
            JSON.stringify({ error: 'Order not found' }),
            { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Se já temos o ID do Bling salvo, consideramos sincronizado.
        if (order.bling_order_id) {
          result = {
            skipped: true,
            reason: 'order_already_synced',
            order_id: order.id,
            bling_order_id: order.bling_order_id,
          };
          break;
        }

        // TRAVA DE CONCORRÊNCIA: Verificar se outro processo já está sincronizando este pedido
        if (isActiveProcessingStatus(order.bling_sync_status)) {
          console.log(`[bling-sync-orders] Order ${order.id} is already being processed by another request`);
          result = {
            skipped: true,
            reason: 'order_already_processing',
            order_id: order.id,
          };
          break;
        }

        // Trava: grava a marca "processing" só se ninguém mudou o status desde a leitura (evita envio em dobro)
        // Marcar como "processing" IMEDIATAMENTE para evitar envios paralelos
        const processingStatus = createProcessingStatus();
        let lockQuery = supabase
          .from('orders')
          .update({ bling_sync_status: processingStatus })
          .eq('id', order.id)
          .eq('tenant_id', tenant_id)
          .is('bling_order_id', null);

        lockQuery = order.bling_sync_status
          ? lockQuery.eq('bling_sync_status', order.bling_sync_status)
          : lockQuery.is('bling_sync_status', null);

        const { data: lockedOrder, error: lockError } = await lockQuery
          .select('id')
          .maybeSingle();

        if (lockError || !lockedOrder) {
          console.error(`[bling-sync-orders] Failed to acquire lock for order ${order.id}:`, lockError);
          result = {
            skipped: true,
            reason: 'order_already_processing',
            order_id: order.id,
          };
          break;
        }

        // Itens do carrinho com código, nome e vínculo do Bling atualizados a partir do produto
        let cartItems: any[] = [];
        if (order.cart_id) {
          // Buscar cart_items com JOIN em products para pegar código atualizado e bling_product_id
          const { data: items, error: itemsError } = await supabase
            .from('cart_items')
            .select('*, products:product_id(code, sku_erp, name, bling_product_id)')
            .eq('cart_id', order.cart_id);

          if (!itemsError && items) {
            // Mapear para usar código/nome atualizado do produto e bling_product_id quando disponível
            cartItems = items.map((item: any) => ({
              ...item,
              product_code: item.products?.sku_erp || item.products?.code || item.product_code,
              product_name: item.products?.name || item.product_name,
              bling_product_id: item.products?.bling_product_id || null,
            }));
          }
        }

        // Cliente achado pelo telefone (igual ou terminando com os mesmos 9 dígitos)
        // Buscar dados do cliente pelo telefone
        const normalizedPhone = (order.customer_phone || '').replace(/\D/g, '');
        let customer = null;
        if (normalizedPhone) {
          const { data: customerData } = await supabase
            .from('customers')
            .select('*')
            .eq('tenant_id', tenant_id)
            .or(`phone.eq.${normalizedPhone},phone.like.%${normalizedPhone.slice(-9)}%`)
            .limit(1)
            .single();
          customer = customerData;
        }

        console.log('[bling-sync-orders] Customer found:', customer ? customer.name : 'NOT FOUND');

        // Configurações de frete e loja usadas para montar o transporte do pedido
        // Buscar integração de frete ativa do tenant para definir a logística
        const { data: shippingIntegration } = await supabase
          .from('shipping_integrations')
          .select('provider')
          .eq('tenant_id', tenant_id)
          .eq('is_active', true)
          .limit(1)
          .maybeSingle();
        
        const activeShippingProvider = shippingIntegration?.provider || null;
        console.log('[bling-sync-orders] Active shipping provider:', activeShippingProvider);

        // Buscar opções de frete customizadas do tenant para mapeamento de carrier
        const { data: customShippingOptionsData } = await supabase
          .from('custom_shipping_options')
          .select('id, name, carrier_service_id, carrier_service_name, price, delivery_days')
          .eq('tenant_id', tenant_id)
          .eq('is_active', true);
        
        const customShippingOptions: CustomShippingOption[] = customShippingOptionsData || [];
        console.log('[bling-sync-orders] Custom shipping options loaded:', customShippingOptions.length);

        // Usar loja configurada no banco (se houver)
        const blingStoreId = integration.bling_store_id || null;
        
        // Dados fiscais e formas de pagamento configurados na integração
        // Extrair dados fiscais da integração
        const fiscalData = {
          store_state: integration.store_state || null,
          default_ncm: integration.default_ncm || null,
          default_cfop_same_state: integration.default_cfop_same_state || null,
          default_cfop_other_state: integration.default_cfop_other_state || null,
          default_ipi: integration.default_ipi || null,
          default_icms_situacao: integration.default_icms_situacao || null,
          default_icms_origem: integration.default_icms_origem || null,
          default_pis_cofins: integration.default_pis_cofins || null,
          default_unit: integration.default_unit || null,
        };
        
        console.log(`[bling-sync-orders] FISCAL DATA FOR TENANT ${tenant_id}:`, JSON.stringify(fiscalData, null, 2));
        
        const blingPaymentIds = {
          pix: integration.bling_payment_id_pix || null,
          credit_card: integration.bling_payment_id_credit_card || null,
          boleto: integration.bling_payment_id_boleto || null,
          debit_card: integration.bling_payment_id_debit_card || null,
          other: integration.bling_payment_id_other || null,
        };
        
        // Envia ao Bling e grava o ID do pedido no Bling como sincronizado
        const blingResult = await sendOrderToBling(order, cartItems, customer, accessToken, supabase, tenant_id, blingStoreId, fiscalData, activeShippingProvider, customShippingOptions, blingPaymentIds, undefined, skip_stock === true);

        // Persistir o ID do pedido no Bling e marcar como synced
        await supabase
          .from('orders')
          .update({ bling_order_id: blingResult.blingOrderId, bling_sync_status: 'synced' })
          .eq('id', order.id)
          .eq('tenant_id', tenant_id);

        // Log sync operation
        await logBlingSync(supabase, tenant_id, 'send_order', 'order', order.id, blingResult.blingOrderId, 'success', { status: blingResult.kind });

        await supabase
          .from('integration_bling')
          .update({ last_sync_at: new Date().toISOString() })
          .eq('tenant_id', tenant_id);

        result = {
          order_id: order.id,
          bling_order_id: blingResult.blingOrderId,
          status: blingResult.kind,
        };

        break;
      }

      // ----- Ação force_resync_order: reenvia o pedido criando um NOVO pedido no Bling -----
      case 'force_resync_order': {
        // Limpa bling_order_id e força reenvio — cria novo pedido no Bling
        if (!order_id) {
          return new Response(
            JSON.stringify({ error: 'order_id is required for force_resync_order action' }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const { data: forceOrder, error: forceOrderError } = await supabase
          .from('orders')
          .select('*')
          .eq('id', order_id)
          .eq('tenant_id', tenant_id)
          .single();

        if (forceOrderError || !forceOrder) {
          return new Response(
            JSON.stringify({ error: 'Order not found' }),
            { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        const oldBlingOrderId = forceOrder.bling_order_id;
        console.log(`[bling-sync-orders] force_resync_order: clearing old bling_order_id ${oldBlingOrderId} for order ${order_id}`);

        // Apaga o vínculo antigo para permitir o reenvio
        // Limpar ID antigo do Bling para permitir reenvio
        await supabase
          .from('orders')
          .update({ bling_order_id: null, bling_sync_status: null })
          .eq('id', order_id)
          .eq('tenant_id', tenant_id);

        // Carrega itens, cliente, frete, dados fiscais e formas de pagamento (mesma lógica do send_order)
        // Buscar cart_items
        let forceCartItems: any[] = [];
        if (forceOrder.cart_id) {
          const { data: items } = await supabase
            .from('cart_items')
            .select('*, products:product_id(code, sku_erp, name, bling_product_id)')
            .eq('cart_id', forceOrder.cart_id);
          if (items) {
            forceCartItems = items.map((item: any) => ({
              ...item,
              product_code: item.products?.sku_erp || item.products?.code || item.product_code,
              product_name: item.products?.name || item.product_name,
              bling_product_id: item.products?.bling_product_id || null,
            }));
          }
        }

        // Buscar cliente
        const forcePhone = (forceOrder.customer_phone || '').replace(/\D/g, '');
        let forceCustomer = null;
        if (forcePhone) {
          const { data: cd } = await supabase
            .from('customers')
            .select('*')
            .eq('tenant_id', tenant_id)
            .or(`phone.eq.${forcePhone},phone.like.%${forcePhone.slice(-9)}%`)
            .limit(1)
            .single();
          forceCustomer = cd;
        }

        const { data: forceShipping } = await supabase
          .from('shipping_integrations')
          .select('provider')
          .eq('tenant_id', tenant_id)
          .eq('is_active', true)
          .limit(1)
          .maybeSingle();

        const { data: forceCustomShipping } = await supabase
          .from('custom_shipping_options')
          .select('id, name, carrier_service_id, carrier_service_name, price, delivery_days')
          .eq('tenant_id', tenant_id)
          .eq('is_active', true);

        const forceFiscalData = {
          store_state: integration.store_state || null,
          default_ncm: integration.default_ncm || null,
          default_cfop_same_state: integration.default_cfop_same_state || null,
          default_cfop_other_state: integration.default_cfop_other_state || null,
          default_ipi: integration.default_ipi || null,
          default_icms_situacao: integration.default_icms_situacao || null,
          default_icms_origem: integration.default_icms_origem || null,
          default_pis_cofins: integration.default_pis_cofins || null,
          default_unit: integration.default_unit || null,
        };

        const forceBlingPaymentIds = {
          pix: integration.bling_payment_id_pix || null,
          credit_card: integration.bling_payment_id_credit_card || null,
          boleto: integration.bling_payment_id_boleto || null,
          debit_card: integration.bling_payment_id_debit_card || null,
          other: integration.bling_payment_id_other || null,
        };

        // Número com sufixo único e, por padrão, sem baixa de estoque (só baixa se skip_stock vier explicitamente falso)
        // Gerar sufixo único para evitar erro "idêntica à última venda" do Bling
        const resyncSuffix = `R${Date.now().toString(36).slice(-4).toUpperCase()}`;
        // No reenvio forçado, o padrão é NÃO vincular produto/estoque.
        // Isso protege contra cache de frontend ou chamadas antigas que ainda não enviem skip_stock=true.
        const forceSkipStock = skip_stock !== false;
        console.log(`[bling-sync-orders] force_resync_order: skipStock efetivo=${forceSkipStock}`);

        const forceResult = await sendOrderToBling(
          forceOrder, forceCartItems, forceCustomer, accessToken, supabase, tenant_id,
          integration.bling_store_id || null, forceFiscalData,
          forceShipping?.provider || null, forceCustomShipping || [], forceBlingPaymentIds,
          resyncSuffix, forceSkipStock
        );

        // Grava o novo ID do Bling e registra no log
        // Salvar novo bling_order_id
        await supabase
          .from('orders')
          .update({ bling_order_id: forceResult.blingOrderId, bling_sync_status: 'synced' })
          .eq('id', order_id)
          .eq('tenant_id', tenant_id);

        result = {
          order_id: order_id,
          old_bling_order_id: oldBlingOrderId,
          new_bling_order_id: forceResult.blingOrderId,
          status: forceResult.kind,
        };

        // Log force resync operation
        await logBlingSync(supabase, tenant_id, 'force_resync_order', 'order', order_id, forceResult.blingOrderId, 'success', { old_bling_order_id: oldBlingOrderId, status: forceResult.kind });
        break;
      }

      // ----- Ação fetch_orders: lista a primeira página de pedidos do Bling -----
      case 'fetch_orders': {
        result = await fetchOrdersFromBling(accessToken);
        break;
      }

      // ----- Ação sync_all: envia em lote os pedidos pagos ainda não enviados (até 50) -----
      case 'sync_all': {
        // Recuperar locks antigos do formato legado que podiam ficar presos em "processing" após timeout/interrupção.
        await supabase
          .from('orders')
          .update({ bling_sync_status: 'error' })
          .eq('tenant_id', tenant_id)
          .is('bling_order_id', null)
          .eq('bling_sync_status', 'processing');

        // Pedidos pagos sem vínculo com o Bling, com status vazio ou de erro, filtrados pelo período (se informado)
        // Buscar pedidos pagos que ainda não foram sincronizados e não estão sendo processados
        let ordersQuery = supabase
          .from('orders')
          .select('*')
          .eq('tenant_id', tenant_id)
          .eq('is_paid', true)
          .is('bling_order_id', null)
          .or('bling_sync_status.is.null,bling_sync_status.eq.error'); // Ignorar pedidos em processamento ativo
        
        // Aplicar filtro de data se fornecido
        if (start_date) {
          ordersQuery = ordersQuery.gte('created_at', start_date);
          console.log(`[bling-sync-orders] Filtering orders from: ${start_date}`);
        }
        if (end_date) {
          // Adicionar 1 dia para incluir o dia final completo
          const endDateObj = new Date(end_date);
          endDateObj.setDate(endDateObj.getDate() + 1);
          ordersQuery = ordersQuery.lt('created_at', endDateObj.toISOString().split('T')[0]);
          console.log(`[bling-sync-orders] Filtering orders until: ${end_date}`);
        }
        
        const { data: orders, error: ordersError } = await ordersQuery
          .order('created_at', { ascending: false })
          .limit(50);

        if (ordersError) {
          throw new Error(`Failed to fetch orders: ${ordersError.message}`);
        }

        // Frete ativo e opções de frete personalizadas são lidos uma vez só, antes do laço
        // Buscar integração de frete ativa do tenant UMA VEZ antes do loop
        const { data: shippingIntegrationBulk } = await supabase
          .from('shipping_integrations')
          .select('provider')
          .eq('tenant_id', tenant_id)
          .eq('is_active', true)
          .limit(1)
          .maybeSingle();
        
        const activeShippingProviderBulk = shippingIntegrationBulk?.provider || null;
        console.log('[bling-sync-orders] Bulk sync - Active shipping provider:', activeShippingProviderBulk);

        // Buscar opções de frete customizadas do tenant UMA VEZ antes do loop
        const { data: customShippingOptionsDataBulk } = await supabase
          .from('custom_shipping_options')
          .select('id, name, carrier_service_id, carrier_service_name, price, delivery_days')
          .eq('tenant_id', tenant_id)
          .eq('is_active', true);
        
        const customShippingOptionsBulk: CustomShippingOption[] = customShippingOptionsDataBulk || [];
        console.log('[bling-sync-orders] Bulk sync - Custom shipping options loaded:', customShippingOptionsBulk.length);

        // Envia um pedido por vez, com pausa de 400 ms entre eles (limite de chamadas do Bling)
        const results: any[] = [];
        for (let i = 0; i < (orders || []).length; i++) {
          const order = orders![i];

          // Add delay between requests to respect Bling rate limit (3 req/sec)
          if (i > 0) {
            await delay(400); // 400ms delay = ~2.5 req/sec (safe margin)
          }

          try {
            // Trava o pedido com a marca "processing" antes de enviar
            // TRAVA DE CONCORRÊNCIA: Marcar como processing antes de enviar
            const processingStatus = createProcessingStatus();
            let lockQuery = supabase
              .from('orders')
              .update({ bling_sync_status: processingStatus })
              .eq('id', order.id)
              .eq('tenant_id', tenant_id)
              .is('bling_order_id', null);

            lockQuery = order.bling_sync_status
              ? lockQuery.eq('bling_sync_status', order.bling_sync_status)
              : lockQuery.is('bling_sync_status', null);

            const { data: lockedOrder, error: lockErr } = await lockQuery
              .select('id')
              .maybeSingle();

            if (lockErr || !lockedOrder) {
              console.log(`[bling-sync-orders] Could not lock order ${order.id}, skipping`);
              results.push({ order_id: order.id, success: false, error: 'Lock failed' });
              continue;
            }

            // Itens do carrinho com código, nome e vínculo do Bling atualizados
            let cartItems: any[] = [];
            if (order.cart_id) {
              // Buscar cart_items com JOIN em products para pegar código atualizado e bling_product_id
              const { data: items } = await supabase
                .from('cart_items')
                .select('*, products:product_id(code, sku_erp, name, bling_product_id)')
                .eq('cart_id', order.cart_id);
              
              // Mapear para usar código/nome atualizado do produto e bling_product_id quando disponível
              cartItems = (items || []).map((item: any) => ({
                ...item,
                product_code: item.products?.sku_erp || item.products?.code || item.product_code,
                product_name: item.products?.name || item.product_name,
                bling_product_id: item.products?.bling_product_id || null,
              }));
            }

            // Pedido sem itens: marca como pulado e segue
            // Skip orders without items
            if (cartItems.length === 0) {
              console.log(`[bling-sync-orders] Skipping order ${order.id}: no items`);
              await supabase.from('orders').update({ bling_sync_status: 'skipped_no_items' }).eq('id', order.id).eq('tenant_id', tenant_id);
              results.push({ order_id: order.id, success: true, skipped: true, error: 'Pedido sem itens' });
              continue;
            }

            // Cliente achado pelo telefone
            // Buscar dados do cliente pelo telefone
            const normalizedPhone = (order.customer_phone || '').replace(/\D/g, '');
            let customer = null;
            if (normalizedPhone) {
              const { data: customerData } = await supabase
                .from('customers')
                .select('*')
                .eq('tenant_id', tenant_id)
                .or(`phone.eq.${normalizedPhone},phone.like.%${normalizedPhone.slice(-9)}%`)
                .limit(1)
                .single();
              customer = customerData;
            }

            console.log(`[bling-sync-orders] Order ${order.id} - Customer found:`, customer ? customer.name : 'NOT FOUND');

            // Loja, dados fiscais e formas de pagamento da integração
            // Usar loja configurada no banco (se houver)
            const blingStoreId = integration.bling_store_id || null;
            
            // Extrair dados fiscais da integração
            const fiscalData = {
              store_state: integration.store_state || null,
              default_ncm: integration.default_ncm || null,
              default_cfop_same_state: integration.default_cfop_same_state || null,
              default_cfop_other_state: integration.default_cfop_other_state || null,
              default_ipi: integration.default_ipi || null,
              default_icms_situacao: integration.default_icms_situacao || null,
              default_icms_origem: integration.default_icms_origem || null,
              default_pis_cofins: integration.default_pis_cofins || null,
              default_unit: integration.default_unit || null,
            };
            
            console.log(`[bling-sync-orders] SYNC_ALL - FISCAL DATA FOR ORDER ${order.id}:`, JSON.stringify(fiscalData, null, 2));
            
            const blingPaymentIdsBulk = {
              pix: integration.bling_payment_id_pix || null,
              credit_card: integration.bling_payment_id_credit_card || null,
              boleto: integration.bling_payment_id_boleto || null,
              debit_card: integration.bling_payment_id_debit_card || null,
              other: integration.bling_payment_id_other || null,
            };
            
            // Envia ao Bling e grava como sincronizado
            const blingResult = await sendOrderToBling(order, cartItems, customer, accessToken, supabase, tenant_id, blingStoreId, fiscalData, activeShippingProviderBulk, customShippingOptionsBulk, blingPaymentIdsBulk, undefined, skip_stock === true);

            await supabase
              .from('orders')
              .update({ bling_order_id: blingResult.blingOrderId, bling_sync_status: 'synced' })
              .eq('id', order.id)
              .eq('tenant_id', tenant_id);

            // Log sync_all individual order
            await logBlingSync(supabase, tenant_id, 'sync_all', 'order', order.id, blingResult.blingOrderId, 'success', { status: blingResult.kind });

            results.push({
              order_id: order.id,
              success: true,
              bling_order_id: blingResult.blingOrderId,
              status: blingResult.kind,
            });
          // Erro: troca a trava por "error" (o pedido volta a ser elegível) e registra no log
          } catch (error: any) {
            console.error(`[bling-sync-orders] Error syncing order ${order.id}:`, error);
            // Liberar o lock em caso de erro
            await supabase.from('orders').update({ bling_sync_status: 'error' }).eq('id', order.id).eq('tenant_id', tenant_id);
            await logBlingSync(supabase, tenant_id, 'sync_all', 'order', order.id, null, 'error', { error: error.message });
            results.push({ order_id: order.id, success: false, error: error.message });
          }
        }

        await supabase
          .from('integration_bling')
          .update({ last_sync_at: new Date().toISOString() })
          .eq('tenant_id', tenant_id);

        // Resumo do lote: enviados, com falha e pulados
        result = {
          synced: results.filter(r => r.success && !r.skipped).length,
          failed: results.filter(r => !r.success).length,
          skipped: results.filter(r => r.error === 'Pedido sem itens').length,
          details: results,
        };
        break;
      }

      // ----- Ação test_payload: não faz nada (devolve resultado vazio) -----
      case 'test_payload': {
        break;
      }

      // ----- Ação sync_tracking para uma empresa: traz o código de rastreio do Bling para os pedidos -----
      case 'sync_tracking': {
        // Buscar códigos de rastreio do Bling e atualizar pedidos locais
        // Este fluxo é usado quando a integração de frete é via Correios (direto no Bling)
        // O código de rastreio é inserido no Bling e sincronizado para o sistema local
        console.log(`[bling-sync-orders] SYNC_TRACKING for tenant: ${tenant_id}`);
        
        // Verificar qual integração de frete está ativa
        // Até 2 integrações podem estar ativas: se uma delas for Correios (rastreio vem do Bling), usa o fluxo dos Correios
        const { data: shippingIntegrations } = await supabase
          .from('shipping_integrations')
          .select('provider, is_active')
          .eq('tenant_id', tenant_id)
          .eq('is_active', true);
        
        const activeProviders: string[] = (shippingIntegrations || []).map((r: any) => String(r.provider));
        const activeShippingProvider = activeProviders.includes('correios')
          ? 'correios'
          : (activeProviders[0] || 'correios');
        console.log(`[bling-sync-orders] Active shipping provider: ${activeShippingProvider}`);
        
        // Se for Correios, buscar TODOS os pedidos com bling_order_id sem rastreio local
        // (mesmo que melhor_envio_tracking_code tenha sido preenchido manualmente incorretamente)
        // Se for Melhor Envio, só busca os que não têm tracking ainda
        // Pedidos pagos já enviados ao Bling (até 100, mais recentes primeiro), filtrados conforme o frete ativo
        let ordersQuery = supabase
          .from('orders')
          .select('id, bling_order_id, customer_phone, customer_name, tenant_id, melhor_envio_tracking_code, melhor_envio_shipment_id')
          .eq('tenant_id', tenant_id)
          .eq('is_paid', true)
          .not('bling_order_id', 'is', null)
          .order('created_at', { ascending: false })
          .limit(100);
        
        // Para Correios: buscar pedidos sem shipment_id do Melhor Envio (ou seja, não usaram ME)
        // Isso permite atualizar códigos de rastreio vindos do Bling
        if (activeShippingProvider === 'correios') {
          // Buscar pedidos que podem ter rastreio no Bling mas não vieram do Melhor Envio
          ordersQuery = ordersQuery.or('melhor_envio_shipment_id.is.null');
        } else {
          // Para outras integrações, só buscar os que não têm tracking
          ordersQuery = ordersQuery.or('melhor_envio_tracking_code.is.null,melhor_envio_tracking_code.eq.');
        }
        
        const { data: ordersToSync, error: ordersError } = await ordersQuery;
        
        if (ordersError) {
          throw new Error(`Erro ao buscar pedidos: ${ordersError.message}`);
        }
        
        if (!ordersToSync || ordersToSync.length === 0) {
          result = { 
            message: 'Nenhum pedido pendente de rastreio encontrado',
            synced: 0,
            total_checked: 0
          };
          break;
        }
        
        console.log(`[bling-sync-orders] Found ${ordersToSync.length} orders to check for tracking`);
        
        const trackingResults: any[] = [];
        let syncedCount = 0;
        
        // Para cada pedido: lê o pedido no Bling (pausa de 350 ms) e pega o primeiro código de rastreio dos volumes
        for (const order of ordersToSync) {
          try {
            // Rate limiting
            await delay(350);
            
            // Buscar detalhes do pedido no Bling
            const { response: detailRes, text: detailText } = await blingFetchWithRetry(
              `${BLING_API_URL}/pedidos/vendas/${order.bling_order_id}`,
              {
                headers: {
                  'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
                  'Accept': 'application/json',
                },
              },
              { label: `get-order-${order.bling_order_id}` }
            );
            
            if (!detailRes.ok) {
              console.log(`[bling-sync-orders] Could not fetch Bling order ${order.bling_order_id}: ${detailRes.status}`);
              trackingResults.push({ 
                order_id: order.id, 
                bling_order_id: order.bling_order_id,
                success: false, 
                error: `HTTP ${detailRes.status}` 
              });
              continue;
            }
            
            const blingOrder = JSON.parse(detailText);
            const volumes = blingOrder?.data?.transporte?.volumes || [];
            
            // Pegar o primeiro código de rastreamento disponível
            let trackingCode: string | null = null;
            for (const volume of volumes) {
              if (volume?.codigoRastreamento) {
                trackingCode = volume.codigoRastreamento;
                break;
              }
            }
            
            // Achou rastreio: se igual ao salvo, só registra; se novo ou diferente, grava no pedido
            if (trackingCode) {
              // Verificar se o código é diferente do que já está no banco
              const existingTracking = order.melhor_envio_tracking_code;
              
              if (existingTracking === trackingCode) {
                console.log(`[bling-sync-orders] Order ${order.id} already has same tracking: ${trackingCode}`);
                trackingResults.push({ 
                  order_id: order.id, 
                  bling_order_id: order.bling_order_id,
                  tracking_code: trackingCode,
                  success: true,
                  status: 'already_synced'
                });
                continue;
              }
              
              console.log(`[bling-sync-orders] Found tracking code for order ${order.id}: ${trackingCode} (previous: ${existingTracking || 'none'})`);
              
              // Atualizar pedido local com código do Bling (fonte verdadeira para Correios)
              // "Atendido" (9) só confirma postagem se o tenant não tiver transportadora com API
              const situacaoId = Number(blingOrder?.data?.situacao?.id ?? 0);
              const erpConfirms = situacaoId === 9 && await erpCanConfirmPostage(supabase, tenant_id);
              const { error: updateError } = await supabase
                .from('orders')
                .update({
                  melhor_envio_tracking_code: trackingCode,
                  ...(erpConfirms ? { tracking_posted: true } : {}),
                })
                .eq('id', order.id);
              
              if (updateError) {
                console.error(`[bling-sync-orders] Error updating tracking for order ${order.id}:`, updateError);
                trackingResults.push({ 
                  order_id: order.id, 
                  bling_order_id: order.bling_order_id,
                  success: false, 
                  error: updateError.message 
                });
              } else {
                syncedCount++;
                trackingResults.push({ 
                  order_id: order.id, 
                  bling_order_id: order.bling_order_id,
                  tracking_code: trackingCode,
                  previous_tracking: existingTracking || null,
                  success: true,
                  status: existingTracking ? 'updated' : 'new'
                });
                
                // WhatsApp é enviado automaticamente pelo trigger trg_send_tracking_whatsapp
                // somente quando o pedido estiver postado (tracking_posted = true)
                console.log(`[bling-sync-orders] Tracking salvo para pedido ${order.id} (WhatsApp via trigger quando postado)`);
              }
            } else {
              trackingResults.push({ 
                order_id: order.id, 
                bling_order_id: order.bling_order_id,
                success: false, 
                error: 'Sem código de rastreio no Bling' 
              });
            }
          } catch (orderError: any) {
            console.error(`[bling-sync-orders] Error processing order ${order.id}:`, orderError);
            trackingResults.push({ 
              order_id: order.id, 
              bling_order_id: order.bling_order_id,
              success: false, 
              error: orderError.message 
            });
          }
        }
        
        // Resumo da sincronização de rastreios
        result = {
          message: `Sincronização de rastreios concluída`,
          synced: syncedCount,
          total_checked: ordersToSync.length,
          details: trackingResults,
        };
        break;
      }

      // ATENÇÃO: este segundo bloco de test_payload nunca roda, porque a mesma ação já aparece antes (código morto).
      case 'test_payload': {
        // Ação de teste: gera o payload que seria enviado ao Bling sem criar o pedido
        // Útil para verificar se os dados do cliente estão sendo carregados corretamente
        const { customer_phone } = await req.json().catch(() => ({}));
        
        // Buscar um cliente com dados completos
        const { data: testCustomer, error: customerError } = await supabase
          .from('customers')
          .select('*')
          .eq('tenant_id', tenant_id)
          .not('cpf', 'is', null)
          .not('cep', 'is', null)
          .not('neighborhood', 'is', null)
          .order('updated_at', { ascending: false })
          .limit(1)
          .single();

        if (customerError || !testCustomer) {
          return new Response(
            JSON.stringify({ 
              error: 'Nenhum cliente com dados completos encontrado',
              hint: 'Cadastre um cliente com CPF, CEP, bairro, rua, número, cidade e estado'
            }),
            { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Simular um pedido de teste
        const testOrder = {
          id: 99999,
          customer_phone: testCustomer.phone,
          customer_name: testCustomer.name,
          customer_cep: testCustomer.cep,
          customer_street: testCustomer.street,
          customer_number: testCustomer.number,
          customer_complement: testCustomer.complement,
          customer_city: testCustomer.city,
          customer_state: testCustomer.state,
          created_at: new Date().toISOString(),
          event_date: new Date().toISOString().split('T')[0],
          event_type: 'TESTE',
          observation: 'Pedido de teste para validação da integração Bling',
        };

        const testCartItems = [
          {
            id: 1,
            product_code: 'TESTE-001',
            product_name: 'Produto de Teste',
            qty: 1,
            unit_price: 99.90,
          }
        ];

        // Montar o payload exatamente como seria enviado
        const customerCpf = (testCustomer.cpf || '').replace(/\D/g, '');
        const customerCep = (testCustomer.cep || '').replace(/\D/g, '');

        const contactPayload = {
          nome: testCustomer.name,
          tipo: 'F',
          situacao: 'A',
          telefone: testCustomer.phone?.replace(/\D/g, ''),
          celular: testCustomer.phone?.replace(/\D/g, ''),
          email: testCustomer.email || undefined,
          numeroDocumento: customerCpf || undefined,
          endereco: {
            endereco: testCustomer.street || '',
            numero: testCustomer.number || 'S/N',
            complemento: testCustomer.complement || '',
            bairro: testCustomer.neighborhood || '',
            cep: customerCep,
            municipio: testCustomer.city || '',
            uf: normalizeUF(testCustomer.state),
          },
        };

        const orderPayload: any = {
          numero: testOrder.id,
          numeroLoja: String(testOrder.id),
          data: new Date().toISOString().split('T')[0],
          dataPrevista: testOrder.event_date,
          situacao: { id: 6 },
          contato: { id: '<<SERIA_CRIADO_OU_BUSCADO>>' },
          itens: testCartItems.map((item) => ({
            codigo: item.product_code,
            descricao: item.product_name,
            quantidade: item.qty,
            valor: item.unit_price,
            unidade: 'UN',
          })),
          observacoes: testOrder.observation,
          observacoesInternas: `Pedido ID: ${testOrder.id} | Evento: ${testOrder.event_type}`,
        };

        // Adicionar transporte
        if (customerCep && testCustomer.street) {
          orderPayload.transporte = {
            contato: {
              nome: testCustomer.name,
              endereco: testCustomer.street,
              numero: testCustomer.number || 'S/N',
              complemento: testCustomer.complement || '',
              bairro: testCustomer.neighborhood || '',
              cep: customerCep,
              municipio: testCustomer.city || '',
              uf: normalizeUF(testCustomer.state),
            },
          };
        }

        // Adicionar loja se configurada
        const blingStoreId = integration.bling_store_id;
        if (blingStoreId) {
          orderPayload.loja = { id: blingStoreId };
        }

        result = {
          message: 'Payload de teste gerado com sucesso (NÃO foi enviado ao Bling)',
          customer: {
            id: testCustomer.id,
            name: testCustomer.name,
            phone: testCustomer.phone,
            cpf: testCustomer.cpf,
            email: testCustomer.email,
            address: {
              cep: testCustomer.cep,
              street: testCustomer.street,
              number: testCustomer.number,
              complement: testCustomer.complement,
              neighborhood: testCustomer.neighborhood,
              city: testCustomer.city,
              state: testCustomer.state,
            }
          },
          bling_payloads: {
            contato: contactPayload,
            pedido: orderPayload,
          },
          validation: {
            has_cpf: !!customerCpf,
            has_cep: !!customerCep,
            has_neighborhood: !!testCustomer.neighborhood,
            has_street: !!testCustomer.street,
            has_city: !!testCustomer.city,
            has_state: !!testCustomer.state,
            has_transport_data: !!(customerCep && testCustomer.street),
            has_store_linked: !!blingStoreId,
          }
        };
        break;
      }

      // Ação desconhecida
      default:
        return new Response(
          JSON.stringify({ error: `Unknown action: ${action}` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }

    // ===== Seção: Resposta de sucesso e tratamento de erro geral =====
    console.log('[bling-sync-orders] Success:', JSON.stringify(result));

    return new Response(
      JSON.stringify({ success: true, data: result }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error: any) {
    console.error('[bling-sync-orders] Error:', error);

    // ATENÇÃO: o corpo da requisição já foi lido no início; ler de novo uma cópia costuma falhar, e aí a trava do pedido não é liberada.
    // Tentar liberar o lock do pedido em caso de erro no send_order
    try {
      const body = await req.clone().json().catch(() => ({}));
      if (body?.order_id && body?.tenant_id) {
        const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
        const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
        const sb = createClient(supabaseUrl, supabaseServiceKey);
        await sb.from('orders').update({ bling_sync_status: 'error' }).eq('id', body.order_id).eq('tenant_id', body.tenant_id);
        console.log(`[bling-sync-orders] Released lock for order ${body.order_id} after error`);
      }
    } catch (_) { /* ignore cleanup errors */ }

    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
