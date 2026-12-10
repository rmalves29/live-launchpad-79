alter table public.instagram_sales_settings
  add column if not exists msg_payment_link text,
  add column if not exists msg_ask_phone text;
comment on column public.instagram_sales_settings.msg_payment_link is 'Modelo do WhatsApp com o link de pagamento. Vazio = texto padrão. Variáveis: {{nome}} {{itens}} {{total}} {{link}} {{minutos}}';
comment on column public.instagram_sales_settings.msg_ask_phone is 'Modelo da DM pedindo o WhatsApp. Vazio = texto padrão. Variáveis: {{produto}} {{link}}';
