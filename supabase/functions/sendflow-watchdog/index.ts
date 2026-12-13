/**
 * sendflow-watchdog — "vigia" do SendFlow: destrava envios que pararam no meio.
 *
 * Quem chama: agendamento automático (pg_cron); a chamada não aparece no código deste repositório.
 * O que faz: procura jobs "running" em sending_jobs sem atualização há mais de 10 min (STALL_MINUTES):
 *   - se não sobrou tarefa "pending" em sendflow_tasks -> marca o job como "completed";
 *   - se sobrou -> devolve tarefas presas para "pending" e chama sendflow-process de novo para continuar.
 * Tabelas: sending_jobs, sendflow_tasks. Responde { success, checked, revived, finished } (sempre HTTP 200).
 * Fluxo completo do SendFlow: veja o cabeçalho de supabase/functions/sendflow-process/index.ts.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// Cabeçalhos CORS para a função poder ser chamada pelo navegador.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Jobs 'running' sem atualização há mais de STALL_MINUTES são reencadeados
const STALL_MINUTES = 10;

/** Entrada HTTP: verifica os jobs parados e reanima ou finaliza cada um. */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, supabaseKey);

  try {
    // Corte de tempo: jobs "running" que não atualizam desde (agora - 10 min).
    const cutoff = new Date(Date.now() - STALL_MINUTES * 60_000).toISOString();

    const { data: jobs, error } = await supabase
      .from("sending_jobs")
      .select("id, tenant_id, updated_at, total_items, processed_items")
      .eq("status", "running")
      .lt("updated_at", cutoff);

    if (error) throw error;

    const revived: string[] = [];
    const finished: string[] = [];

    // Para cada job parado: finaliza (sem pendências) ou reanima (com pendências).
    for (const job of jobs || []) {
      // Ainda há tarefas pendentes?
      // ATENÇÃO: conta só tarefas "pending"; uma tarefa presa em "running" (status que o sendflow-process usa) não entra na conta e o job pode ser dado como concluído sem enviá-la.
      const { count: pending } = await supabase
        .from("sendflow_tasks")
        .select("*", { count: "exact", head: true })
        .eq("job_id", job.id)
        .eq("status", "pending");

      // Nada pendente: marca o job como concluído.
      if (!pending || pending === 0) {
        await supabase
          .from("sending_jobs")
          .update({
            status: "completed",
            completed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", job.id)
          .eq("status", "running");
        finished.push(job.id);
        continue;
      }

      // ATENÇÃO: o sendflow-process marca tarefas como "running", não "processing"; este filtro provavelmente nunca acha nada (o sendflow-process já reprocessa as "running" sozinho).
      // Destrava tarefas presas em 'processing' há muito tempo
      await supabase
        .from("sendflow_tasks")
        .update({ status: "pending" })
        .eq("job_id", job.id)
        .eq("status", "processing")
        .lt("started_at", cutoff);

      // Toca updated_at para evitar reentrada dupla no próximo ciclo
      await supabase
        .from("sending_jobs")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", job.id);

      // Chama o motor (sendflow-process) de novo para continuar a fila deste job.
      try {
        const resp = await fetch(`${supabaseUrl}/functions/v1/sendflow-process`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${supabaseKey}` },
          body: JSON.stringify({ job_id: job.id, tenant_id: job.tenant_id }),
        });
        await resp.text();
        console.log(`[sendflow-watchdog] Rearmado job ${job.id} (${pending} pendentes) status=${resp.status}`);
        revived.push(job.id);
      } catch (e: any) {
        console.error(`[sendflow-watchdog] Falha ao rearmar job ${job.id}:`, e?.message);
      }
    }

    return new Response(
      JSON.stringify({ success: true, checked: jobs?.length || 0, revived, finished }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e: any) {
    console.error("[sendflow-watchdog] error:", e?.message || e);
    return new Response(JSON.stringify({ success: false, error: String(e?.message || e) }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
