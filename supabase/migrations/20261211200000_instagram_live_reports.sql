-- Resumo fechado de cada live do Instagram (gravado quando a live termina).
-- Não muda depois: preço, estoque ou nome do produto alterados mais tarde não mexem no relatório.
create table if not exists public.instagram_live_reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  media_id text not null,
  started_at timestamptz,
  ended_at timestamptz,
  summary jsonb not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, media_id)
);

alter table public.instagram_live_reports enable row level security;

create policy "Tenant users can view their live reports" on public.instagram_live_reports
  for select using (tenant_id = get_current_tenant_id() or is_super_admin());

create policy "Service role manages live reports" on public.instagram_live_reports
  for all to service_role using (true) with check (true);
