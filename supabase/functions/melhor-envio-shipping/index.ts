/**
 * melhor-envio-shipping: cota o frete no Melhor Envio (todas as transportadoras ligadas na conta da loja).
 *
 * Quem chama: o cálculo de frete do sistema (src/lib/shipping-utils.ts).
 * Recebe tenant_id, to_postal_code e a lista de produtos (peso, valor e quantidade).
 * Tabelas: shipping_integrations (token, refresh_token, validade, CEP de origem, serviços ligados), app_settings
 * (medidas padrão do pacote) e audit_logs (registra quando a renovação do token falha de vez).
 * API externa: melhorenvio.com.br/api/v2 (cotação e lista de serviços) e /oauth/token (renovação do token).
 * Regras: todos os produtos viram UM pacote; desiste da cotação após 8 s; renova o token se faltar menos de 5 min
 * ou se a API responder 401 (tenta de novo uma vez). Respostas passam pelo cache de cotação (withQuoteCache).
 */
import { withQuoteCache, getIntegrationCached, forgetIntegration } from "../_shared/shipping-quote-cache.ts";

// ===== Seção: Caches em memória e limites de tempo =====
// Medidas padrão do app (mudam raramente): 5 min na memória da instância.
let appSettingsMemo: { ts: number; p: Promise<any> } | null = null;
/** Lê as medidas padrão de app_settings, guardando o resultado por 5 minutos; em erro limpa o cache e devolve null. */
function appSettingsCached(supabase: any): Promise<any> {
  if (!appSettingsMemo || Date.now() - appSettingsMemo.ts > 5 * 60 * 1000) {
    appSettingsMemo = { ts: Date.now(), p: Promise.resolve(supabase.from("app_settings")
      .select("default_weight_kg, default_width_cm, default_height_cm, default_length_cm").limit(1).single())
      .then((r: any) => r.data || null).catch(() => { appSettingsMemo = null; return null; }) };
  }
  return appSettingsMemo.p;
}
// Melhor Envio às vezes trava por dezenas de segundos: depois de 8 s a cotação desiste (a loja mostra as outras opções).
const ME_TIMEOUT_MS = 8000;

// Lista de todos os serviços do Melhor Envio (é pública e muda raramente): guardada por 6 h.
// Pedir a cotação com todos os IDs evita que a conta devolva só um serviço (aconteceu com loja
// conectada pelo botão de um clique: só vinha Loggi Ponto, mesmo com as outras transportadoras ligadas).
let meServicesCache: { at: number; ids: string } | null = null;
/** Busca os ids de todos os serviços do Melhor Envio (cache de 6 h). Devolve "1,2,3..." ou null se falhar. */
async function allServiceIds(baseUrl: string, token: string): Promise<string | null> {
  if (meServicesCache && Date.now() - meServicesCache.at < 6 * 3600_000) return meServicesCache.ids;
  try {
    const r = await fetch(`${baseUrl}/me/shipment/services`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": "OrderZaps/1.0" },
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) return null;
    const list = await r.json();
    const ids = (Array.isArray(list) ? list : []).map((x: any) => Number(x?.id)).filter((n: number) => n > 0);
    if (!ids.length) return null;
    meServicesCache = { at: Date.now(), ids: ids.join(",") };
    return meServicesCache.ids;
  } catch {
    return null;
  }
}
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/** Cabeçalhos CORS da resposta. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// ===== Seção: Renovação do token do Melhor Envio =====
/**
 * Attempt to refresh the Melhor Envio access_token using the stored refresh_token.
 * Returns the new access_token on success, or null on failure.
 */
async function refreshMelhorEnvioToken(
  supabase: any,
  integration: any
): Promise<string | null> {
  const globalClientId = Deno.env.get("ME_CLIENT_ID") || Deno.env.get("MELHOR_ENVIO_CLIENT_ID");
  const globalClientSecret = Deno.env.get("ME_CLIENT_SECRET") || Deno.env.get("MELHOR_ENVIO_CLIENT_SECRET");

  const clientId = integration.client_id || globalClientId;
  const clientSecret = integration.client_secret || globalClientSecret;

  if (!clientId || !clientSecret || !integration.refresh_token) {
    console.error("[melhor-envio-shipping] Missing credentials for token refresh");
    return null;
  }

  const baseUrl = integration.sandbox
    ? "https://sandbox.melhorenvio.com.br"
    : "https://melhorenvio.com.br";

  try {
    const res = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "OrderZaps/1.0",
      },
      body: JSON.stringify({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: integration.refresh_token,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error("[melhor-envio-shipping] Token refresh failed:", errText);

      // If refresh_token itself is invalid, deactivate and log
      if (res.status === 401 || errText.includes("invalid_grant")) {
        await supabase
          .from("shipping_integrations")
          .update({ is_active: false, updated_at: new Date().toISOString() })
          .eq("id", integration.id);

        await supabase.from("audit_logs").insert({
          tenant_id: integration.tenant_id,
          entity: "integration",
          entity_id: "melhor_envio",
          action: "token_refresh_failed",
          meta: { error: "Refresh token expirado", requires_manual_reauth: true },
        });
      }
      return null;
    }

    const tokenData = await res.json();
    const expiresAt = new Date(Date.now() + (tokenData.expires_in || 2592000) * 1000);

    await supabase
      .from("shipping_integrations")
      .update({
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token,
        expires_at: expiresAt.toISOString(),
        token_type: tokenData.token_type || "Bearer",
        updated_at: new Date().toISOString(),
      })
      .eq("id", integration.id);

    console.log("[melhor-envio-shipping] Token refreshed successfully");
    return tokenData.access_token;
  } catch (e) {
    console.error("[melhor-envio-shipping] Error refreshing token:", e);
    return null;
  }
}

// ===== Seção: Entrada principal (com cache de cotação) =====
serve(withQuoteCache("melhor_envio", async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
        // Validações: loja e CEP de destino obrigatórios.
    const { tenant_id, to_postal_code, products } = await req.json();
    
    console.log("[melhor-envio-shipping] Request received:", { tenant_id, to_postal_code, products_count: products?.length });

    if (!tenant_id) {
      return new Response(
        JSON.stringify({ success: false, error: "tenant_id é obrigatório" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!to_postal_code) {
      return new Response(
        JSON.stringify({ success: false, error: "CEP de destino é obrigatório" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Buscar integração de frete do tenant
    // Integração e medidas padrão ao mesmo tempo (e da memória, quando a instância já está quente)
    const [integration, appSettings] = await Promise.all([
      getIntegrationCached(tenant_id, "melhor_envio"),
      appSettingsCached(supabase),
    ]);
    const integrationError = integration ? null : { message: "não encontrada" };

    console.log("[melhor-envio-shipping] Integration found:", !!integration, integrationError?.message);

    if (integrationError || !integration) {
      return new Response(
        JSON.stringify({ success: false, error: "Configuração de frete não encontrada" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!integration.access_token) {
      return new Response(
        JSON.stringify({ success: false, error: "Token do Melhor Envio não configurado" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!integration.from_cep) {
      return new Response(
        JSON.stringify({ success: false, error: "CEP de origem não configurado" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Check if token is expiring soon (5 min buffer) and refresh proactively
    let accessToken = integration.access_token;
    if (integration.expires_at) {
      const expiresAt = new Date(integration.expires_at).getTime();
      const bufferMs = 5 * 60 * 1000;
      if (expiresAt - Date.now() < bufferMs) {
        console.log("[melhor-envio-shipping] Token expiring soon, refreshing proactively...");
        const newToken = await refreshMelhorEnvioToken(supabase, integration);
        forgetIntegration(tenant_id, "melhor_envio");
        if (newToken) {
          accessToken = newToken;
        }
      }
    }

        // Valores padrão quando app_settings não tem medidas: 0,01 kg e 13 x 6 x 16 cm.
    // Dimensões/peso padrão do app_settings (já buscados acima, junto com a integração)

    const defWeight = appSettings?.default_weight_kg ?? 0.01;
    const defWidth = appSettings?.default_width_cm ?? 13;
    const defHeight = appSettings?.default_height_cm ?? 6;
    const defLength = appSettings?.default_length_cm ?? 16;

    // Consolidar todos os produtos em um único pacote
    const rawProducts = products || [];
    let totalWeight = 0;
    let totalInsuranceValue = 0;

    for (const p of rawProducts) {
      const qty = Number(p.quantity) || 1;
      const w = Number(p.weight) || defWeight;
      totalWeight += w * qty;
      totalInsuranceValue += (Number(p.insurance_value) || 1) * qty;
    }

    if (totalWeight < 0.01) totalWeight = 0.01;
    if (totalInsuranceValue < 1) totalInsuranceValue = 1;

    // Enviar como pacote único para evitar cálculo por volume individual
    const productsList = [{
      id: "consolidated",
      width: defWidth,
      height: defHeight,
      length: defLength,
      weight: totalWeight,
      insurance_value: totalInsuranceValue,
      quantity: 1
    }];

        // Ambiente e corpo da cotação (com a lista de todos os serviços, quando disponível).
    const baseUrl = integration.sandbox 
      ? "https://sandbox.melhorenvio.com.br/api/v2" 
      : "https://melhorenvio.com.br/api/v2";

    const serviceIds = await allServiceIds(baseUrl, accessToken);
    const requestBody: Record<string, unknown> = {
      from: { postal_code: integration.from_cep.replace(/[^0-9]/g, '') },
      to: { postal_code: to_postal_code.replace(/[^0-9]/g, '') },
      products: productsList,
      options: { insurance_value: totalInsuranceValue, receipt: false, own_hand: false },
      ...(serviceIds ? { services: serviceIds } : {}),
    };

    console.log("[melhor-envio-shipping] API request:", JSON.stringify(requestBody));

    // Make the API call with auto-retry on 401
    let response = await fetch(`${baseUrl}/me/shipment/calculate`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "Accept": "application/json",
        "Content-Type": "application/json",
        "User-Agent": "OrderZaps/1.0"
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(ME_TIMEOUT_MS),
    });

    // If 401 Unauthorized, try refreshing the token and retry once
    if (response.status === 401) {
      console.log("[melhor-envio-shipping] Got 401, attempting token refresh and retry...");
      await response.text(); // consume body
      const newToken = await refreshMelhorEnvioToken(supabase, integration);
      forgetIntegration(tenant_id, "melhor_envio");
      if (newToken) {
        accessToken = newToken;
        response = await fetch(`${baseUrl}/me/shipment/calculate`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${accessToken}`,
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "OrderZaps/1.0"
          },
          body: JSON.stringify(requestBody),
          signal: AbortSignal.timeout(ME_TIMEOUT_MS),
        });
      }
    }

    const responseText = await response.text();
    console.log("[melhor-envio-shipping] API response status:", response.status);
    console.log("[melhor-envio-shipping] API response:", responseText.substring(0, 500));

    if (!response.ok) {
      console.error("[melhor-envio-shipping] API error:", responseText);
      return new Response(
        JSON.stringify({ success: false, error: "Erro ao calcular frete com Melhor Envio", details: responseText }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const shippingData = JSON.parse(responseText);

    // Parse enabled_services filter
    let enabledServices: Record<string, boolean> | null = null;
    try {
      const raw = integration.enabled_services;
      if (raw) {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (typeof parsed === 'object' && !Array.isArray(parsed)) enabledServices = parsed;
      }
    } catch (err) { console.warn("[melhor-envio-shipping] erro ignorado:", (err as any)?.message ?? err); }

        // Mantém só as opções sem erro, com preço e com o serviço ligado pela loja; converte para o formato padrão.
    // Com um só serviço disponível o Melhor Envio devolve um objeto em vez de lista.
    const quoteList = Array.isArray(shippingData) ? shippingData : (shippingData && typeof shippingData === 'object' && (shippingData as any).id ? [shippingData] : []);
    const validOptions = quoteList
      .filter((option: any) => {
        if (option.error || !option.price) return false;
        // Filter by enabled services if configured
        if (enabledServices && Object.keys(enabledServices).length > 0) {
          const serviceName = option.name || '';
          if (enabledServices[serviceName] === false) return false;
        }
        return true;
      })
      .map((option: any) => ({
        id: option.id,
        service_id: option.id,
        name: option.name,
        service_name: option.name,
        company: option.company,
        price: option.price,
        custom_price: option.custom_price || option.price,
        delivery_time: option.delivery_time ? `${option.delivery_time} dias úteis` : 'Consulte',
        custom_delivery_time: option.custom_delivery_time || option.delivery_time
      }));

    console.log("[melhor-envio-shipping] Valid options found:", validOptions.length);

    return new Response(
      JSON.stringify({ success: true, shipping_options: validOptions }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  } catch (error) {
    console.error("[melhor-envio-shipping] Error:", error);
    return new Response(
      JSON.stringify({ success: false, error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}));
