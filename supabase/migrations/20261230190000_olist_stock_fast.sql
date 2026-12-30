-- Estoque Olist → Cartzy mais rápido: conferência rápida a cada 1 minuto (função olist-stock-fast), lendo 30 páginas
-- de 100 do GET /estoque por loja e continuando de onde parou. A conferência geral (erp-stock-reconcile, 15 min) continua.
alter table public.erp_stock_sync_state
  add column if not exists fast_cursor integer not null default 0,
  add column if not exists fast_lock_at timestamptz,
  add column if not exists fast_last_run_at timestamptz,
  add column if not exists fast_full_cycle_at timestamptz,
  add column if not exists fast_changes integer not null default 0,
  add column if not exists fast_error text;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'olist_cron_secret') then
    raise exception 'Scheduler secret (olist_cron_secret) is missing';
  end if;
  if exists (select 1 from cron.job where jobname = 'olist-stock-fast') then
    perform cron.unschedule('olist-stock-fast');
  end if;
  perform cron.schedule('olist-stock-fast', '* * * * *', $command$
    select net.http_post(
      url := 'https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/olist-stock-fast',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-olist-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'olist_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 58000
    ) as request_id;
  $command$);
end $$;

notify pgrst, 'reload schema';
