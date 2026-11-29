-- Olist ERP (Tiny): paridade com o Bling no envio de pedidos e de produtos.
-- Tudo desligado/vazio por padrão: o envio de hoje não muda até a empresa configurar na tela da Olist.
alter table public.integration_olist
  add column if not exists shipping_map jsonb not null default '[]'::jsonb,      -- frete do Cartzy -> forma de envio/frete do Tiny
  add column if not exists shipping_default jsonb,                               -- forma usada quando nenhuma ligação/nome bate
  add column if not exists shipping_catalog jsonb not null default '[]'::jsonb,  -- cópia das formas de envio do Tiny (lida no painel)
  add column if not exists payment_map jsonb not null default '{}'::jsonb,       -- pix/cartão/boleto/outro -> forma de recebimento do Tiny
  add column if not exists update_contacts boolean not null default false,       -- atualiza o endereço do cliente que já existe no Tiny
  add column if not exists auto_create_products boolean not null default false;  -- cadastra no Tiny o produto sem vínculo, no envio

alter table public.orders
  add column if not exists olist_resend_count integer not null default 0;        -- reenvios (o número do e-commerce ganha "-R1", "-R2"...)
