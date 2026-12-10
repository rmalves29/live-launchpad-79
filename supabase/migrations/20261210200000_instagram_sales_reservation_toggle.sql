alter table public.instagram_sales_settings add column if not exists reservation_enabled boolean not null default true;
comment on column public.instagram_sales_settings.reservation_enabled is 'Liga/desliga a reserva: se false, as peças ficam no pedido até a loja cancelar.';
