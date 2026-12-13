/**
 * sendflow-runner — "porteiro" do SendFlow: recebe { job_id, tenant_id } e repassa para sendflow-process.
 *
 * Quem chama: a tela /sendflow pelo hook useBackendSendFlow (ao Enviar e ao Retomar)
 *             e a função sendflow-check-scheduled (quando chega a hora de um envio agendado).
 * O que faz: chama sendflow-process com a chave de serviço (SUPABASE_SERVICE_ROLE_KEY), que o navegador não tem.
 * Tabelas: nenhuma. Sempre responde HTTP 200; o resultado real vem em { success, status, ... }.
 * Fluxo completo do SendFlow: veja o cabeçalho de supabase/functions/sendflow-process/index.ts.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

// Cabeçalhos CORS para a função poder ser chamada pelo navegador.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

/** Entrada HTTP: valida job_id/tenant_id e repassa para sendflow-process. */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const body = await req.json();

    // Sem job_id ou tenant_id: devolve erro (com status 200, de propósito).
    if (!body?.job_id || !body?.tenant_id) {
      return new Response(JSON.stringify({ success: false, error: "job_id e tenant_id sao obrigatorios" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Chama o motor (sendflow-process); ele responde 202 na hora e processa em segundo plano.
    const response = await fetch(`${supabaseUrl}/functions/v1/sendflow-process`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({ job_id: body.job_id, tenant_id: body.tenant_id }),
    });

    // Lê a resposta (se não for JSON, guarda os primeiros 300 caracteres) e devolve junto.
    const text = await response.text();
    let payload: any = null;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = { raw: text.substring(0, 300) }; }

    return new Response(JSON.stringify({ success: response.ok, status: response.status, ...payload }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: any) {
    console.error("[sendflow-runner] Error:", error.message);
    return new Response(JSON.stringify({ success: false, error: error.message }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});