-- Loja da Live: card "Mostrando agora". Um produto por loja por vez (uma linha por loja em live_shop_settings).
-- O painel grava pela RLS da loja; a vitrine lê pelo edge function live-shop (service role).
ALTER TABLE public.live_shop_settings
  ADD COLUMN IF NOT EXISTS showing_product_id bigint,
  ADD COLUMN IF NOT EXISTS showing_since timestamptz;
