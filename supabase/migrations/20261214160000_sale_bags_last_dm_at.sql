-- Última mensagem que a cliente mandou no Direct (abre a janela de 24h da Meta).
alter table public.instagram_sale_bags add column if not exists last_dm_at timestamptz;
