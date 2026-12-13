/**
 * sendflow-check-scheduled — dispara os envios AGENDADOS do SendFlow quando chega a hora.
 *
 * Quem chama: tarefa automática pg_cron, a cada minuto (sem corpo no pedido).
 * O que faz: procura em sending_jobs os jobs com status "scheduled" e scheduled_at já vencido,
 *            muda cada um para "running" e chama a função sendflow-runner (que chama sendflow-process).
 * Tabelas: sending_jobs. Responde { triggered: quantidade disparada }.
 * Quem cria o agendamento: a tela /sendflow (hook useBackendSendFlow) com "Agendar envio" ligado;
 * a lista ScheduledSendsList permite pausar, editar e cancelar antes da hora.
 * Fluxo completo do SendFlow: veja o cabeçalho de supabase/functions/sendflow-process/index.ts.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// Cabeçalhos CORS para a função poder ser chamada pelo navegador.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

/** Entrada HTTP: acha os agendamentos vencidos e dispara cada um. */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Find all scheduled jobs whose scheduled_at has passed
    const { data: scheduledJobs, error } = await supabase
      .from("sending_jobs")
      .select("id, tenant_id, scheduled_at")
      .eq("status", "scheduled")
      .lte("scheduled_at", new Date().toISOString());

    if (error) {
      console.error("[sendflow-check-scheduled] Error fetching jobs:", error.message);
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!scheduledJobs || scheduledJobs.length === 0) {
      return new Response(JSON.stringify({ triggered: 0 }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(`[sendflow-check-scheduled] Found ${scheduledJobs.length} scheduled job(s) ready to run`);

    // Para cada job vencido: marca "running" e dispara o processamento.
    let triggered = 0;

    for (const job of scheduledJobs) {
      // Update status to running
      const { error: updateError } = await supabase
        .from("sending_jobs")
        .update({
          status: "running",
          started_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id)
        .eq("status", "scheduled"); // Ensure no race condition

      // ATENÇÃO: não confere se a linha foi mesmo atualizada; se outro ciclo já pegou o job (0 linhas), ele é disparado de novo mesmo assim.
      if (updateError) {
        console.error(`[sendflow-check-scheduled] Error updating job ${job.id}:`, updateError.message);
        continue;
      }

      // Obs.: apesar do comentário abaixo, quem é chamado é o sendflow-runner (que repassa para o sendflow-process).
      // Invoke sendflow-process
      const functionUrl = `${supabaseUrl}/functions/v1/sendflow-runner`;
      try {
        const resp = await fetch(functionUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${supabaseKey}`,
          },
          body: JSON.stringify({ job_id: job.id, tenant_id: job.tenant_id }),
        });
        console.log(`[sendflow-check-scheduled] Triggered job ${job.id}, status: ${resp.status}`);
        await resp.text(); // consume body
        triggered++;
      } catch (e: any) {
        console.error(`[sendflow-check-scheduled] Error triggering job ${job.id}:`, e?.message);
      }
    }

    return new Response(JSON.stringify({ triggered }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: any) {
    console.error("[sendflow-check-scheduled] Error:", error.message);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
