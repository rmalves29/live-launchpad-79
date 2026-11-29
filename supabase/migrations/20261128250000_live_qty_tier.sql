-- Loja da Live: preço por quantidade, modo "produtos selecionados".
-- A regra (faixas e frete grátis por itens) fica em live_shop_settings.features.qtd; aqui só a marca por produto.
-- As variações seguem o produto pai (a edge function live-shop expande os ids).
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS live_qty_tier boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_products_live_qty_tier
  ON public.products (tenant_id) WHERE live_qty_tier;
