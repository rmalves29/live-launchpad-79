-- Loja da Live: kit com escolha das peças. A loja cria o kit (N peças por R$ X) e escolhe os modelos que entram
-- (produto pai ou avulso; variações seguem o pai). Cada modelo usa o próprio estoque. O preço é aplicado pela
-- edge function live-shop nos itens do pedido (grupos completos de peças elegíveis).
CREATE TABLE IF NOT EXISTS public.live_kits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  pieces integer NOT NULL CHECK (pieces BETWEEN 2 AND 20),
  price numeric(12,2) NOT NULL CHECK (price > 0),
  is_active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_kits_tenant_idx ON public.live_kits (tenant_id, sort);
ALTER TABLE public.live_kits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant manage live_kits" ON public.live_kits;
CREATE POLICY "Tenant manage live_kits" ON public.live_kits
  FOR ALL TO authenticated
  USING (tenant_id = get_current_tenant_id() OR is_super_admin())
  WITH CHECK (tenant_id = get_current_tenant_id() OR is_super_admin());
DROP POLICY IF EXISTS "Service role live_kits" ON public.live_kits;
CREATE POLICY "Service role live_kits" ON public.live_kits
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.live_kit_products (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  kit_id uuid NOT NULL REFERENCES public.live_kits(id) ON DELETE CASCADE,
  product_id bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kit_id, product_id)
);
CREATE INDEX IF NOT EXISTS live_kit_products_tenant_idx ON public.live_kit_products (tenant_id, created_at DESC);
ALTER TABLE public.live_kit_products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant manage live_kit_products" ON public.live_kit_products;
CREATE POLICY "Tenant manage live_kit_products" ON public.live_kit_products
  FOR ALL TO authenticated
  USING (tenant_id = get_current_tenant_id() OR is_super_admin())
  WITH CHECK (
    (tenant_id = get_current_tenant_id() OR is_super_admin())
    AND EXISTS (SELECT 1 FROM public.live_kits k WHERE k.id = kit_id AND k.tenant_id = live_kit_products.tenant_id)
    AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id AND p.tenant_id = live_kit_products.tenant_id)
  );
DROP POLICY IF EXISTS "Service role live_kit_products" ON public.live_kit_products;
CREATE POLICY "Service role live_kit_products" ON public.live_kit_products
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.live_kits, public.live_kit_products TO authenticated;
GRANT ALL ON public.live_kits, public.live_kit_products TO service_role;
