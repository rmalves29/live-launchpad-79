/**
 * Edge Function: bling-list-stores
 * Lista os canais de venda (lojas) e as situações de pedido cadastradas no Bling da empresa,
 * e também salva qual loja do Bling a empresa escolheu (ação "save_store").
 * Quem chama: a tela de configuração da integração Bling no painel da loja.
 * Banco: tabela integration_bling (lê o token; grava bling_store_id e bling_store_name).
 * API externa: Bling v3 (canais de venda e situações de módulos).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/** Cabeçalhos CORS para a função poder ser chamada pelo navegador. */
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

/** Endereço base da API v3 do Bling. */
const BLING_API_URL = 'https://api.bling.com.br/Api/v3';

// ===== Seção: Ponto de entrada HTTP =====
serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Cliente do banco com a chave de serviço (ignora as regras de acesso por linha)
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // ATENÇÃO: não há verificação de quem está chamando; qualquer chamada com um tenant_id consegue ler ou alterar a loja do Bling dessa empresa.
    const body = await req.json();
    const { tenant_id, action, store_id, store_name } = body;

    // ===== Seção: Ação "save_store" (gravar a loja escolhida) =====
    // Ação para salvar loja diretamente
    if (action === 'save_store') {
      console.log('[bling-list-stores] Salvando loja:', store_id, store_name);
      
      const { data, error } = await supabase
        .from('integration_bling')
        .update({
          bling_store_id: store_id,
          bling_store_name: store_name,
          updated_at: new Date().toISOString()
        })
        .eq('tenant_id', tenant_id)
        .select()
        .single();

      if (error) {
        console.error('[bling-list-stores] Erro ao salvar loja:', error);
        return new Response(JSON.stringify({ error: error.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      }

      return new Response(JSON.stringify({
        success: true,
        message: `Loja "${store_name}" (ID: ${store_id}) configurada com sucesso`,
        data
      }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    // ===== Seção: Listagem de canais de venda e situações =====
    // Buscar token do tenant
    const { data: integration, error: intError } = await supabase
      .from('integration_bling')
      .select('*')
      .eq('tenant_id', tenant_id)
      .eq('is_active', true)
      .single();

    if (intError || !integration?.access_token) {
      return new Response(JSON.stringify({ error: 'Integração Bling não encontrada ou sem token' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const accessToken = integration.access_token;

    // Buscar canais de venda
    console.log('[bling-list-stores] Buscando canais de venda...');
    const canaisRes = await fetch(`${BLING_API_URL}/canais-venda?pagina=1&limite=100`, {
      headers: {
        'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
        'Accept': 'application/json',
      },
    });
    const canaisData = await canaisRes.json();

    // Buscar situações de módulos
    const situacoesRes = await fetch(`${BLING_API_URL}/situacoes/modulos`, {
      headers: {
        'enable-jwt': '1', 'Authorization': `Bearer ${accessToken}`,
        'Accept': 'application/json',
      },
    });
    const situacoesData = await situacoesRes.json();

    console.log('[bling-list-stores] Canais:', JSON.stringify(canaisData));
    console.log('[bling-list-stores] Situações:', JSON.stringify(situacoesData));

    // Devolve as listas já simplificadas e também as respostas brutas do Bling (para conferência)
    return new Response(JSON.stringify({
      canais: canaisData?.data || [],
      situacoes: situacoesData?.data || [],
      rawCanais: canaisData,
      rawSituacoes: situacoesData
    }, null, 2), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });

  } catch (error) {
    console.error('[bling-list-stores] Error:', error);
    return new Response(JSON.stringify({ error: String(error) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});
