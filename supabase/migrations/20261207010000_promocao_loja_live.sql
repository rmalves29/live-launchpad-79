-- Fase 3 do checkout (06/12/2026): promoção "leve X pague Y"/progressiva também na Loja da Live.
-- A loja escolhe por promoção se ela vale na live. Padrão desligado: nada muda até a loja ligar.
alter table public.product_promotions add column if not exists apply_live boolean not null default false;
comment on column public.product_promotions.apply_live is 'Promoção vale também na Loja da Live (desconto calculado pelo servidor da live e gravado no pedido).';
