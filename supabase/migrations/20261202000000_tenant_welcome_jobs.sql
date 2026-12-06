-- Boas-vindas da nova empresa pela Manuela: fila da 2ª mensagem (link de pagamento),
-- enviada pelo affiliate-meeting-reminders 5 minutos depois do acesso. Nunca guarda senha.
create table if not exists public.tenant_welcome_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete cascade,
  phone text not null,
  message text not null,
  send_after timestamptz not null,
  status text not null default 'pendente' check (status in ('pendente','enviando','enviado','erro')),
  sent_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists tenant_welcome_jobs_due_idx on public.tenant_welcome_jobs (status, send_after);
alter table public.tenant_welcome_jobs enable row level security;
-- sem políticas: só o servidor (service role) lê e grava
