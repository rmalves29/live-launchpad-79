-- Loja da Live: selos dinâmicos. A loja cria selos (nome + cor) e marca um ou mais por produto (o produto pai;
-- variações seguem o pai). O selo automático "Mais vendido" é calculado pela edge function live-shop.
CREATE TABLE IF NOT EXISTS public.live_badges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 24),
  color text NOT NULL DEFAULT '#7c3aed' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_badges_tenant_idx ON public.live_badges (tenant_id, sort);
ALTER TABLE public.live_badges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant manage live_badges" ON public.live_badges;
CREATE POLICY "Tenant manage live_badges" ON public.live_badges
  FOR ALL TO authenticated
  USING (tenant_id = get_current_tenant_id() OR is_super_admin())
  WITH CHECK (tenant_id = get_current_tenant_id() OR is_super_admin());
DROP POLICY IF EXISTS "Service role live_badges" ON public.live_badges;
CREATE POLICY "Service role live_badges" ON public.live_badges
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.live_product_badges (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_id bigint NOT NULL,
  badge_id uuid NOT NULL REFERENCES public.live_badges(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, badge_id)
);
CREATE INDEX IF NOT EXISTS live_product_badges_tenant_idx ON public.live_product_badges (tenant_id, created_at DESC);
ALTER TABLE public.live_product_badges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant manage live_product_badges" ON public.live_product_badges;
CREATE POLICY "Tenant manage live_product_badges" ON public.live_product_badges
  FOR ALL TO authenticated
  USING (tenant_id = get_current_tenant_id() OR is_super_admin())
  WITH CHECK (
    (tenant_id = get_current_tenant_id() OR is_super_admin())
    AND EXISTS (SELECT 1 FROM public.live_badges b WHERE b.id = badge_id AND b.tenant_id = live_product_badges.tenant_id)
    AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id AND p.tenant_id = live_product_badges.tenant_id)
  );
DROP POLICY IF EXISTS "Service role live_product_badges" ON public.live_product_badges;
CREATE POLICY "Service role live_product_badges" ON public.live_product_badges
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.live_badges, public.live_product_badges TO authenticated;
GRANT ALL ON public.live_badges, public.live_product_badges TO service_role;
