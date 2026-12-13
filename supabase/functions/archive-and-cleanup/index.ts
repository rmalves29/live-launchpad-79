/**
 * archive-and-cleanup — Arquiva registros antigos de tabelas de log e depois apaga do banco.
 * Quem chama: tela de super admin "Arquivo histórico" (src/pages/admin/ArquivoHistorico.tsx).
 * Faz: lê as linhas mais velhas que o prazo (padrão 30 dias) em lotes, grava cada lote compactado (JSONL + gzip)
 *   no Storage, bucket "archives", apaga do banco só as linhas arquivadas e registra o arquivo em archive_files.
 * Tabelas permitidas: webhook_logs e fe_group_events. Parâmetros por corpo JSON ou pela URL:
 *   table, retention_days, dry_run (simulação: grava em "dryrun/" e não apaga), chunk_size, max_chunks, max_runtime_ms.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

/** Cabeçalhos CORS. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Configuração de cada tabela: nome, coluna de data (para o prazo) e coluna de ordenação/identificação. */
type TableConfig = {
  table: string;
  dateColumn: string;
  orderColumn: string;
};

/** Tabelas que podem ser arquivadas. */
const SUPPORTED: Record<string, TableConfig> = {
  webhook_logs: { table: "webhook_logs", dateColumn: "created_at", orderColumn: "id" },
  fe_group_events: { table: "fe_group_events", dateColumn: "created_at", orderColumn: "id" },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // Lê os parâmetros (corpo JSON tem prioridade sobre a URL)
  const startedAt = Date.now();
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  let body: any = {};
  try { if (req.method === "POST") body = await req.json(); } catch { /* */ }
  const url = new URL(req.url);

  const tableKey = String(body.table ?? url.searchParams.get("table") ?? "");
  const retentionDays = Number(body.retention_days ?? url.searchParams.get("retention_days") ?? 30);
  const dryRun = String(body.dry_run ?? url.searchParams.get("dry_run") ?? "false") === "true";
  const chunkSize = Number(body.chunk_size ?? url.searchParams.get("chunk_size") ?? 20000);
  const maxChunks = Number(body.max_chunks ?? url.searchParams.get("max_chunks") ?? 5);
  const maxRuntimeMs = Number(body.max_runtime_ms ?? 90000);

  // Só aceita tabelas da lista
  const cfg = SUPPORTED[tableKey];
  if (!cfg) {
    return new Response(JSON.stringify({
      success: false, error: `table must be one of: ${Object.keys(SUPPORTED).join(", ")}`
    }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  // Data de corte: tudo criado antes disso será arquivado
  const cutoffDate = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const cutoffISO = cutoffDate.toISOString();
  const runId = crypto.randomUUID().slice(0, 8);
  console.log(`[${runId}] table=${cfg.table} retention=${retentionDays}d cutoff=${cutoffISO} dry=${dryRun}`);

  const chunks: any[] = [];
  let totalExported = 0, totalDeleted = 0;

  try {
    // Repete por lote até acabar as linhas, atingir o número máximo de lotes ou o tempo limite
    for (let i = 0; i < maxChunks; i++) {
      if (Date.now() - startedAt > maxRuntimeMs) {
        console.log(`[${runId}] runtime limit at chunk ${i}`);
        break;
      }

      // 1) Ler chunk em sub-páginas (respeita chunk_size pequeno para testes)
      const SUB = Math.max(1, Math.min(1000, chunkSize));
      let rows: Record<string, unknown>[] = [];
      for (let off = 0; off < chunkSize; off += SUB) {
        const take = Math.min(SUB, chunkSize - off);
        const { data, error } = await supabase
          .from(cfg.table)
          .select("*")
          .lt(cfg.dateColumn, cutoffISO)
          .order(cfg.orderColumn, { ascending: true })
          .range(off, off + take - 1);
        if (error) throw new Error(`fetch ${i}/${off}: ${error.message}`);
        if (!data || data.length === 0) break;
        rows = rows.concat(data as any);
        if (data.length < take) break;
      }
      if (rows.length === 0) {
        console.log(`[${runId}] no more rows`);
        break;
      }

      // 2) JSONL + gzip (mantém tipos, ideal para reimportar)
      const jsonl = rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
      const rawBytes = new TextEncoder().encode(jsonl);
      const cs = new CompressionStream("gzip");
      const gzBuf = new Uint8Array(await new Response(new Blob([rawBytes]).stream().pipeThrough(cs)).arrayBuffer());

      // 3) Nome com timestamp Brasília (UTC-3) + runId para evitar colisão
      const brNow = new Date(Date.now() - 3 * 60 * 60 * 1000);
      const y = brNow.getUTCFullYear();
      const m = String(brNow.getUTCMonth() + 1).padStart(2, "0");
      const d = String(brNow.getUTCDate()).padStart(2, "0");
      const hm = brNow.toISOString().slice(11, 19).replace(/:/g, "");
      const prefix = dryRun ? "dryrun/" : "";
      const storagePath = `${prefix}${cfg.table}/${y}/${m}/${d}_${hm}_${runId}_chunk${i}_${rows.length}rows.jsonl.gz`;

      // 4) Upload ao bucket "archives" (em dry_run permite overwrite)
      const { error: upErr } = await supabase.storage
        .from("archives")
        .upload(storagePath, gzBuf, {
          contentType: "application/gzip",
          upsert: dryRun,
        });
      if (upErr) throw new Error(`upload ${storagePath}: ${upErr.message}`);
      console.log(`[${runId}] uploaded ${storagePath} gz=${gzBuf.length}`);

      // 5) Deletar APENAS as linhas arquivadas usando IDs exatos (evita apagar linhas
      //    que caiam no range de UUID mas não estavam no chunk).
      let deleted = 0;
      if (!dryRun) {
        const ids = rows.map((r) => (r as any)[cfg.orderColumn]);
        const DEL_BATCH = 500;
        for (let k = 0; k < ids.length; k += DEL_BATCH) {
          const slice = ids.slice(k, k + DEL_BATCH);
          const { error: delErr, count } = await supabase
            .from(cfg.table)
            .delete({ count: "exact" })
            .in(cfg.orderColumn, slice);
          if (delErr) throw new Error(`delete ${i}/${k}: ${delErr.message}`);
          deleted += count ?? slice.length;
        }
      }

      // 6) Catalogar
      const periodStart = new Date((rows[0] as any)[cfg.dateColumn]).toISOString();
      const periodEnd = new Date((rows[rows.length - 1] as any)[cfg.dateColumn]).toISOString();
      await supabase.from("archive_files").insert({
        source_table: cfg.table,
        storage_path: storagePath,
        period_start: periodStart,
        period_end: periodEnd,
        row_count: rows.length,
        size_bytes: rawBytes.length,
        compressed_size_bytes: gzBuf.length,
        status: dryRun ? "dry_run" : "completed",
      });

      chunks.push({ index: i, path: storagePath, rows: rows.length, deleted, gz_bytes: gzBuf.length });
      totalExported += rows.length;
      totalDeleted += deleted;
      if (rows.length < chunkSize) break;
    }

    // Conta quantas linhas antigas ainda faltam (para a próxima execução)
    const { count: remaining } = await supabase
      .from(cfg.table)
      .select("id", { count: "exact", head: true })
      .lt(cfg.dateColumn, cutoffISO);

    return new Response(JSON.stringify({
      success: true, run_id: runId, table: cfg.table,
      chunks_processed: chunks.length,
      total_exported: totalExported, total_deleted: totalDeleted,
      remaining_rows: remaining ?? 0,
      dry_run: dryRun, duration_ms: Date.now() - startedAt, chunks,
    }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  // Em erro: registra a falha em archive_files e devolve o que já foi feito
  } catch (err: any) {
    const msg = err?.message ?? String(err);
    console.error(`[${runId}] ERROR:`, msg);
    await supabase.from("archive_files").insert({
      source_table: cfg.table,
      storage_path: `error/${runId}`,
      period_start: cutoffISO,
      period_end: cutoffISO,
      row_count: totalExported,
      status: "error",
      error_message: msg,
    });
    return new Response(JSON.stringify({
      success: false, error: msg,
      partial: { totalExported, totalDeleted, chunks },
    }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
