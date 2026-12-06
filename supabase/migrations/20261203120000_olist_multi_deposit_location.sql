-- Olist (03/12/2026): estoque multiempresas e localização do produto no romaneio.
-- Depósitos extras cujo disponível soma no estoque do Cartzy (o principal, deposit_id, sempre conta).
alter table public.integration_olist add column if not exists extra_deposit_ids bigint[] not null default '{}';
-- Localização do produto no estoque (campo "Localização" da Olist), impressa no romaneio.
alter table public.products add column if not exists location text;
alter table public.products add column if not exists location_synced_at timestamptz;
