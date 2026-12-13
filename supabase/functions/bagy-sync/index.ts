/**
 * Edge Function: bagy-sync
 * Integração de pedidos e estoque entre o Cartzy e a Bagy (API Dooca). O corpo traz tenant_id e action.
 * Ações: test_connection (testa o token), restore_stock (devolve estoque de pedido cancelado/excluído),
 *        export_order (envia um pedido para a Bagy), export_pending_orders (envia em lote os pagos ainda não enviados),
 *        sync_stock (manda o estoque do Cartzy para a Bagy) e sync_products (desativada).
 * Quem chama: a tela de integração Bagy e o fluxo de pedidos (cancelamento/exclusão chamam restore_stock).
 * Banco: integration_bagy, orders, cart_items, products. Sempre responde com status 200; o resultado vem em success.
 * ATENÇÃO: só a ação restore_stock confere quem está chamando; as demais aceitam qualquer tenant_id.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { authorizeTenantCaller, guardResponse } from "../_shared/auth-guard.ts";

/** Cabeçalhos CORS para a função poder ser chamada pelo navegador. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

/** Endereço da API da Bagy (Dooca). */
const BAGY_API = "https://api.dooca.store";

/** Chama a API da Bagy com o token da loja; devolve o corpo em JSON ou lança erro se a resposta não for de sucesso. */
async function bagyFetch(
  path: string,
  token: string,
  options: RequestInit = {}
) {
  const res = await fetch(`${BAGY_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(
      `Bagy API ${res.status}: ${JSON.stringify(data)}`
    );
  }
  return data;
}

/** Busca a integração Bagy da empresa; devolve null se não existir ou se estiver sem token. */
async function getIntegration(supabase: any, tenant_id: string) {
  const { data: integration, error } = await supabase
    .from("integration_bagy")
    .select("*")
    .eq("tenant_id", tenant_id)
    .maybeSingle();

  if (error || !integration) return null;
  if (!integration.access_token) return null;
  return integration;
}

// ===== Seção: Ponto de entrada HTTP =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Lê tenant_id, action e (quando houver) order_id; os dois primeiros são obrigatórios
  try {
    const body = await req.json();
    const { tenant_id, action, order_id } = body;

    if (!tenant_id || !action) {
      return new Response(
        JSON.stringify({ success: false, error: "tenant_id e action são obrigatórios" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Carrega a integração da empresa; sem token, nenhuma ação funciona
    const integration = await getIntegration(supabase, tenant_id);
    if (!integration) {
      return new Response(
        JSON.stringify({ success: false, error: "Integração Bagy não encontrada ou token não configurado" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = integration.access_token;

    // ===================== TEST CONNECTION =====================
    if (action === "test_connection") {
      try {
        const data = await bagyFetch("/products?limit=1", token);
        return new Response(
          JSON.stringify({
            success: true,
            message: "Conexão com a Bagy estabelecida com sucesso!",
            products_count: data?.data?.length ?? 0,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      } catch (e: any) {
        return new Response(
          JSON.stringify({ success: false, error: `Falha na conexão: ${e.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // ===================== RESTORE STOCK (pedido cancelado ou excluído) =====================
    // Devolve na Bagy o que foi abatido quando o pedido foi exportado. Só vale para pedido exportado, não pago, com
    // "sincronizar estoque" ligado, e roda uma única vez por pedido (bagy_stock_restored_at).
    if (action === "restore_stock") {
      const guard = await authorizeTenantCaller(req, supabase, tenant_id);
      if (!guard.ok) return guardResponse(guard, corsHeaders);
      // Atalho para responder em JSON (sempre status 200)
      const reply = (payload: Record<string, unknown>) =>
        new Response(JSON.stringify(payload), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });

      if (!order_id) return reply({ success: false, error: "order_id é obrigatório para restore_stock" });

      // Busca o pedido da empresa e confere as condições para devolver
      const { data: order } = await supabase
        .from("orders")
        .select("id, cart_id, is_cancelled, is_paid, bagy_order_id, bagy_stock_restored_at")
        .eq("id", order_id)
        .eq("tenant_id", tenant_id)
        .maybeSingle();
      if (!order) return reply({ success: false, error: "Pedido não encontrado" });

      if (!order.bagy_order_id) return reply({ success: true, skipped: "nao_exportado" });
      if (!integration.sync_stock) return reply({ success: true, skipped: "sincronizacao_desligada" });
      if (order.is_paid) return reply({ success: true, skipped: "pedido_pago" });
      if (order.bagy_stock_restored_at) return reply({ success: true, skipped: "ja_devolvido" });
      if (!order.is_cancelled && body.deleting !== true) return reply({ success: false, error: "Pedido não está cancelado" });

      // reserva a devolução antes de falar com a Bagy: duas chamadas ao mesmo tempo não devolvem em dobro
      const { data: claimed } = await supabase
        .from("orders")
        .update({ bagy_stock_restored_at: new Date().toISOString() })
        .eq("id", order_id)
        .is("bagy_stock_restored_at", null)
        .select("id");
      if (!claimed || claimed.length === 0) return reply({ success: true, skipped: "ja_devolvido" });

      // Carrega os itens do carrinho do pedido (com os dados do produto)
      let items: any[] = [];
      if (order.cart_id) {
        const { data: cartItems } = await supabase
          .from("cart_items")
          .select("*, products(code, name, price, sku_erp, bagy_variation_id)")
          .eq("cart_id", order.cart_id);
        items = cartItems || [];
      }

      // Devolve o estoque na Bagy (soma a quantidade de cada item)
      const ok = items.length === 0 ? true : await syncStockForItems(items, token, 1);
      if (!ok) {
        // a Bagy falhou: libera a reserva para a devolução poder ser tentada de novo
        await supabase.from("orders").update({ bagy_stock_restored_at: null }).eq("id", order_id);
        return reply({ success: false, error: "Não foi possível devolver o estoque na Bagy." });
      }
      return reply({ success: true, restored: items.length });
    }

    // ===================== EXPORT ORDER =====================
    if (action === "export_order") {
      if (!order_id) {
        return new Response(
          JSON.stringify({ success: false, error: "order_id é obrigatório para export_order" }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Busca o pedido da empresa; recusa se não existir ou se já foi exportado
      const { data: order, error: orderErr } = await supabase
        .from("orders")
        .select("*")
        .eq("id", order_id)
        .eq("tenant_id", tenant_id)
        .single();

      if (orderErr || !order) {
        return new Response(
          JSON.stringify({ success: false, error: "Pedido não encontrado" }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (order.bagy_order_id) {
        return new Response(
          JSON.stringify({ success: false, error: `Pedido já exportado (Bagy ID: ${order.bagy_order_id})` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Carrega os itens do carrinho do pedido
      let items: any[] = [];
      if (order.cart_id) {
        const { data: cartItems } = await supabase
          .from("cart_items")
          .select("*, products(code, name, price, sku_erp, bagy_variation_id)")
          .eq("cart_id", order.cart_id);
        items = cartItems || [];
      }

      if (items.length === 0) {
        return new Response(
          JSON.stringify({ success: false, error: "Pedido sem itens para exportar" }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // Converte os itens para o formato da Bagy (referência = SKU ERP, ou o código do item/produto)
      const bagyItems = items.map((item: any) => ({
        name: item.product_name || item.products?.name || "Produto",
        reference: item.products?.sku_erp || item.product_code || item.products?.code || "",
        quantity: item.qty || 1,
        price: item.unit_price || 0,
      }));

      // Monta o pedido da Bagy: cliente, itens, total e status (pago ou pendente)
      const bagyOrder: any = {
        customer: {
          name: order.customer_name || "Cliente",
          phone: order.customer_phone || "",
        },
        items: bagyItems,
        total: order.total_amount || 0,
        status: order.is_paid ? "paid" : "pending",
      };

      // Endereço de entrega só vai quando o pedido tem CEP
      if (order.customer_cep) {
        bagyOrder.shipping_address = {
          zip_code: order.customer_cep,
          street: order.customer_street || "",
          number: order.customer_number || "S/N",
          complement: order.customer_complement || "",
          neighborhood: order.customer_neighborhood || "",
          city: order.customer_city || "",
          state: order.customer_state || "",
        };
      }

      console.log("[bagy-sync] Exportando pedido:", JSON.stringify(bagyOrder, null, 2));

      // Cria o pedido na Bagy, grava o ID devolvido e, se o estoque estiver sincronizado, abate o estoque
      try {
        const bagyResponse = await bagyFetch("/orders", token, {
          method: "POST",
          body: JSON.stringify(bagyOrder),
        });

        const bagyOrderId = bagyResponse?.data?.id || bagyResponse?.id;

        if (bagyOrderId) {
          await supabase
            .from("orders")
            .update({ bagy_order_id: bagyOrderId })
            .eq("id", order_id);
        }

        if (integration.sync_stock && items.length > 0) {
          await syncStockForItems(items, token);
        }

        // Marca a data da última sincronização da integração
        await supabase
          .from("integration_bagy")
          .update({ last_sync_at: new Date().toISOString() })
          .eq("tenant_id", tenant_id);

        return new Response(
          JSON.stringify({
            success: true,
            message: "Pedido exportado com sucesso para a Bagy!",
            bagy_order_id: bagyOrderId,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      } catch (e: any) {
        console.error("[bagy-sync] Erro ao exportar pedido:", e.message);
        return new Response(
          JSON.stringify({ success: false, error: `Erro ao criar pedido na Bagy: ${e.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // ===================== EXPORT PENDING ORDERS (manual bulk) =====================
    if (action === "export_pending_orders") {
      try {
        // Pega até 50 pedidos pagos, não exportados e sem marcação de cancelado, do mais antigo para o mais novo
        // ATENÇÃO: o filtro aceita só pedidos com cancelado vazio (nulo); um pedido com cancelado igual a falso fica de fora.
        const { data: pendingOrders, error: pendingErr } = await supabase
          .from("orders")
          .select("id")
          .eq("tenant_id", tenant_id)
          .eq("is_paid", true)
          .is("bagy_order_id", null)
          .is("is_cancelled", null)
          .order("created_at", { ascending: true })
          .limit(50);

        if (pendingErr) throw new Error(pendingErr.message);

        if (!pendingOrders || pendingOrders.length === 0) {
          return new Response(
            JSON.stringify({ success: true, message: "Nenhum pedido pendente para exportar.", exported: 0, errors: 0 }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        let exported = 0;
        let errors = 0;

        // Exporta um por um (mesma lógica do export_order, repetida aqui)
        for (const pending of pendingOrders) {
          try {
            // Reuse export_order logic inline
            const { data: order } = await supabase
              .from("orders")
              .select("*")
              .eq("id", pending.id)
              .eq("tenant_id", tenant_id)
              .single();

            if (!order || order.bagy_order_id) continue;

            let items: any[] = [];
            if (order.cart_id) {
              const { data: cartItems } = await supabase
                .from("cart_items")
                .select("*, products(code, name, price, sku_erp, bagy_variation_id)")
                .eq("cart_id", order.cart_id);
              items = cartItems || [];
            }

            if (items.length === 0) continue;

            const bagyItems = items.map((item: any) => ({
              name: item.product_name || item.products?.name || "Produto",
              reference: item.products?.sku_erp || item.product_code || item.products?.code || "",
              quantity: item.qty || 1,
              price: item.unit_price || 0,
            }));

            const bagyOrder: any = {
              customer: {
                name: order.customer_name || "Cliente",
                phone: order.customer_phone || "",
              },
              items: bagyItems,
              total: order.total_amount || 0,
              status: "paid",
            };

            if (order.customer_cep) {
              bagyOrder.shipping_address = {
                zip_code: order.customer_cep,
                street: order.customer_street || "",
                number: order.customer_number || "S/N",
                complement: order.customer_complement || "",
                neighborhood: order.customer_neighborhood || "",
                city: order.customer_city || "",
                state: order.customer_state || "",
              };
            }

            const bagyResponse = await bagyFetch("/orders", token, {
              method: "POST",
              body: JSON.stringify(bagyOrder),
            });

            const bagyOrderId = bagyResponse?.data?.id || bagyResponse?.id;
            if (bagyOrderId) {
              await supabase
                .from("orders")
                .update({ bagy_order_id: bagyOrderId })
                .eq("id", pending.id);
            }

            if (integration.sync_stock && items.length > 0) {
              await syncStockForItems(items, token);
            }

            exported++;
            console.log(`[bagy-sync] Pedido #${pending.id} exportado -> Bagy #${bagyOrderId}`);
          } catch (e: any) {
            errors++;
            console.error(`[bagy-sync] Erro ao exportar pedido #${pending.id}:`, e.message);
          }
        }

        await supabase
          .from("integration_bagy")
          .update({ last_sync_at: new Date().toISOString() })
          .eq("tenant_id", tenant_id);

        return new Response(
          JSON.stringify({
            success: true,
            message: `Exportação concluída! ${exported} pedido(s) exportado(s), ${errors} erro(s).`,
            exported,
            errors,
            total: pendingOrders.length,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      } catch (e: any) {
        console.error("[bagy-sync] Erro ao exportar pedidos pendentes:", e.message);
        return new Response(
          JSON.stringify({ success: false, error: `Erro ao exportar pedidos: ${e.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // ===================== SYNC STOCK =====================
    if (action === "sync_stock") {
      try {
        // Produtos do Cartzy que têm código
        const { data: products } = await supabase
          .from("products")
          .select("id, code, name, stock, sku_erp, bagy_variation_id")
          .eq("tenant_id", tenant_id)
          .not("code", "is", null);

        if (!products || products.length === 0) {
          return new Response(
            JSON.stringify({ success: false, error: "Nenhum produto com código encontrado" }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        // Lista os produtos da Bagy (até 20 páginas) e monta o mapa SKU -> variação
        const bagyProducts = await fetchAllBagyProducts(token);

        const bagySkuMap = buildBagySkuMap(bagyProducts);

        // Para cada produto do Cartzy, descobre a variação correspondente na Bagy e prepara o novo saldo
        const stockUpdates: { variation_id: number; balance: number }[] = [];
        let matched = 0;
        let unmatched = 0;

        for (const product of products) {
          // 1º o ID da variação gravado na importação; 2º o SKU ERP (SKU da Bagy); 3º o código do sistema (produtos antigos)
          const variationId = product.bagy_variation_id
            ? Number(product.bagy_variation_id)
            : (bagySkuMap.get(product.sku_erp || "") || bagySkuMap.get(product.code))?.variation_id;
          if (variationId) {
            stockUpdates.push({ variation_id: variationId, balance: product.stock ?? 0 });
            matched++;
          } else {
            unmatched++;
          }
        }

        if (stockUpdates.length === 0) {
          return new Response(
            JSON.stringify({
              success: false,
              error: `Nenhum produto mapeado por SKU. ${unmatched} produto(s) sem correspondência na Bagy.`,
            }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        // Envia os saldos para a Bagy em lotes de 150
        const batchSize = 150;
        for (let i = 0; i < stockUpdates.length; i += batchSize) {
          const batch = stockUpdates.slice(i, i + batchSize);
          await bagyFetch("/stocks", token, { method: "PUT", body: JSON.stringify(batch) });
        }

        await supabase
          .from("integration_bagy")
          .update({ last_sync_at: new Date().toISOString() })
          .eq("tenant_id", tenant_id);

        return new Response(
          JSON.stringify({
            success: true,
            message: `Estoque sincronizado! ${matched} produto(s) atualizado(s), ${unmatched} sem correspondência.`,
            matched,
            unmatched,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      } catch (e: any) {
        console.error("[bagy-sync] Erro ao sincronizar estoque:", e.message);
        return new Response(
          JSON.stringify({ success: false, error: `Erro ao sincronizar estoque: ${e.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // ===================== SYNC PRODUCTS (Bagy → Cartzy) =====================
    if (action === "sync_products") {
      // ATENÇÃO: tudo abaixo do retorno desta ação é código morto (nunca roda); ficou do comportamento antigo.
      // Desativado: criava produtos com o SKU da Bagy como código do sistema. Use o painel "Importar produtos da Bagy" (bagy-import-products).
      return new Response(
        JSON.stringify({ success: false, error: "Use o painel \"Importar produtos da Bagy\" para escolher e importar produtos." }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
      try {
        const bagyProducts = await fetchAllBagyProducts(token);

        if (bagyProducts.length === 0) {
          return new Response(
            JSON.stringify({ success: false, error: "Nenhum produto encontrado na Bagy" }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        let imported = 0;
        let updated = 0;
        let skipped = 0;

        for (const bp of bagyProducts) {
          const sku = bp.reference || bp.variations?.[0]?.reference;
          if (!sku) {
            skipped++;
            continue;
          }

          const name = bp.name || "Produto Bagy";
          const price = bp.price ?? bp.variations?.[0]?.price ?? 0;
          const stock = bp.variations?.[0]?.balance ?? 0;
          const imageUrl = bp.images?.[0]?.src || bp.image?.src || null;

          // Check if product already exists by code
          const { data: existing } = await supabase
            .from("products")
            .select("id")
            .eq("tenant_id", tenant_id)
            .eq("code", sku)
            .maybeSingle();

          if (existing) {
            // Update existing product
            await supabase
              .from("products")
              .update({
                name,
                price,
                stock,
                image_url: imageUrl,
                updated_at: new Date().toISOString(),
              })
              .eq("id", existing.id);
            updated++;
          } else {
            // Insert new product
            await supabase
              .from("products")
              .insert({
                tenant_id,
                code: sku,
                name,
                price,
                stock,
                image_url: imageUrl,
                is_active: true,
              });
            imported++;
          }
        }

        await supabase
          .from("integration_bagy")
          .update({ last_sync_at: new Date().toISOString() })
          .eq("tenant_id", tenant_id);

        return new Response(
          JSON.stringify({
            success: true,
            message: `Produtos importados! ${imported} novo(s), ${updated} atualizado(s), ${skipped} ignorado(s) (sem SKU).`,
            imported,
            updated,
            skipped,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      } catch (e: any) {
        console.error("[bagy-sync] Erro ao importar produtos:", e.message);
        return new Response(
          JSON.stringify({ success: false, error: `Erro ao importar produtos: ${e.message}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    return new Response(
      JSON.stringify({ success: false, error: `Ação desconhecida: ${action}` }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (e: any) {
    console.error("[bagy-sync] Erro geral:", e.message);
    return new Response(
      JSON.stringify({ success: false, error: e.message }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

// ===================== Helper functions =====================

/** Lista todos os produtos da Bagy, 50 por página, até no máximo 20 páginas. */
async function fetchAllBagyProducts(token: string) {
  let bagyProducts: any[] = [];
  let page = 1;
  let hasMore = true;

  while (hasMore && page <= 20) {
    const res = await bagyFetch(`/products?limit=50&page=${page}`, token);
    const pageData = res?.data || [];
    bagyProducts = bagyProducts.concat(pageData);
    hasMore = pageData.length === 50;
    page++;
  }

  return bagyProducts;
}

/** Monta um mapa SKU (referência) -> variação da Bagy (ID e saldo atual), usando as variações e a referência do produto. */
function buildBagySkuMap(bagyProducts: any[]) {
  const bagySkuMap = new Map<string, { variation_id: number; current_balance: number }>();
  for (const bp of bagyProducts) {
    if (bp.variations) {
      for (const v of bp.variations) {
        if (v.reference) {
          bagySkuMap.set(v.reference, {
            variation_id: v.id,
            current_balance: v.balance || 0,
          });
        }
      }
    }
    if (bp.reference) {
      bagySkuMap.set(bp.reference, {
        variation_id: bp.variations?.[0]?.id || bp.id,
        current_balance: bp.variations?.[0]?.balance || 0,
      });
    }
  }
  return bagySkuMap;
}

// ATENÇÃO: se o mesmo produto aparecer em dois itens do pedido, os dois cálculos partem do mesmo saldo e só um deles vale.
// delta = -1 abate o estoque (venda exportada); delta = +1 devolve (pedido cancelado). Retorna false se a Bagy falhou.
async function syncStockForItems(items: any[], token: string, delta: 1 | -1 = -1): Promise<boolean> {
  try {
    // Lê o saldo atual de cada variação conhecida (pelo ID gravado na importação)
    const knownIds = [...new Set(items.map((i: any) => Number(i.products?.bagy_variation_id)).filter((n: number) => n > 0))];
    const currentById = new Map<number, number>();
    for (const vid of knownIds) {
      try {
        const v = await bagyFetch(`/variations/${vid}`, token);
        const row = v?.data ?? v;
        currentById.set(vid, Number(row?.balance) || 0);
      } catch (_e) { /* cai no mapeamento por SKU abaixo */ }
    }

    // Produtos sem ID de variação: mapeia pelo SKU (SKU ERP ou código), como antes
    let bagySkuMap: ReturnType<typeof buildBagySkuMap> | null = null;
    const needSku = items.some((i: any) => !currentById.has(Number(i.products?.bagy_variation_id)));
    if (needSku) {
      // ATENÇÃO: aqui só os primeiros 250 produtos da Bagy são consultados para achar pelo SKU.
      const res = await bagyFetch("/products?limit=250", token);
      bagySkuMap = buildBagySkuMap(res?.data || []);
    }

    // Calcula o novo saldo de cada item (nunca abaixo de zero)
    const stockUpdates: { variation_id: number; balance: number }[] = [];
    for (const item of items) {
      const qty = item.qty || 1;
      const vid = Number(item.products?.bagy_variation_id);
      if (vid > 0 && currentById.has(vid)) {
        stockUpdates.push({ variation_id: vid, balance: Math.max(0, (currentById.get(vid) as number) + delta * qty) });
        continue;
      }
      const sku = item.products?.sku_erp || item.product_code || item.products?.code;
      const bagy = sku && bagySkuMap ? bagySkuMap.get(sku) : null;
      if (bagy) stockUpdates.push({ variation_id: bagy.variation_id, balance: Math.max(0, bagy.current_balance + delta * qty) });
    }

    // Envia todos os novos saldos para a Bagy de uma vez
    if (stockUpdates.length > 0) {
      await bagyFetch("/stocks", token, {
        method: "PUT",
        body: JSON.stringify(stockUpdates),
      });
      console.log(`[bagy-sync] Estoque ${delta > 0 ? "devolvido" : "abatido"} para ${stockUpdates.length} item(ns)`);
    }
    return true;
  } catch (e: any) {
    console.error(`[bagy-sync] Erro ao ${delta > 0 ? "devolver" : "abater"} estoque:`, e.message);
    return false;
  }
}
