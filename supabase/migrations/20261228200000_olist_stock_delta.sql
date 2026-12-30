-- Estoque Olist → Cartzy mais rápido: além da volta completa (a cada 15 min), uma rodada a cada 3 minutos
-- lê só os produtos cujo estoque mudou na Olist (GET /estoque?dataAlteracao=) e atualiza no Cartzy.
alter table public.erp_stock_sync_state
  add column if not exists delta_since timestamptz,
  add column if not exists delta_last_run_at timestamptz,
  add column if not exists delta_changes integer not null default 0,
  add column if not exists delta_read integer not null default 0,
  add column if not exists delta_error text;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'olist_cron_secret') then
    raise exception 'Scheduler secret (olist_cron_secret) is missing';
  end if;
  if exists (select 1 from cron.job where jobname = 'erp-stock-olist-delta') then
    perform cron.unschedule('erp-stock-olist-delta');
  end if;
  perform cron.schedule('erp-stock-olist-delta', '1-59/3 * * * *', $command$
    select net.http_post(
      url := 'https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/olist-stock-delta',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-olist-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'olist_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 150000
    ) as request_id;
  $command$);
end $$;

notify pgrst, 'reload schema';
