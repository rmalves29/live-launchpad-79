-- Loja da Live: kit "todos os produtos da live" (vale também para os produtos cadastrados depois).
alter table public.live_kits add column if not exists all_products boolean not null default false;
