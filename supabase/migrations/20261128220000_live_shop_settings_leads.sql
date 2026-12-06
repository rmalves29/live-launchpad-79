-- Loja da Live: ajustes por loja (liga/desliga de cada recurso) + leads do pré-cadastro.
--
-- live_shop_settings.features (jsonb) guarda os interruptores dos recursos novos da vitrine.
-- Chave ausente = recurso desligado. Hoje: { "precadastro": true|false }.
-- A vitrine pública lê pelo edge function live-shop (service role); o painel lê/grava pela RLS da loja.

CREATE TABLE IF NOT EXISTS public.live_shop_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  features jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.live_shop_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant manage live_shop_settings" ON public.live_shop_settings;
CREATE POLICY "Tenant manage live_shop_settings" ON public.live_shop_settings
  FOR ALL TO authenticated
  USING (tenant_id = get_current_tenant_id() OR is_super_admin())
  WITH CHECK (tenant_id = get_current_tenant_id() OR is_super_admin());

DROP POLICY IF EXISTS "Service role live_shop_settings" ON public.live_shop_settings;
CREATE POLICY "Service role live_shop_settings" ON public.live_shop_settings
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Leads do pré-cadastro da vitrine. Um por celular por loja (novo cadastro atualiza o existente).
-- Só o edge function (service role) grava; a loja lê, exporta e apaga os seus.
CREATE TABLE IF NOT EXISTS public.live_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  phone text NOT NULL,
  email text NOT NULL,
  consent_at timestamptz NOT NULL DEFAULT now(),
  consent_version text NOT NULL DEFAULT 'v1',
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, phone)
);
CREATE INDEX IF NOT EXISTS live_leads_tenant_created_idx ON public.live_leads (tenant_id, created_at DESC);
ALTER TABLE public.live_leads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenant read live_leads" ON public.live_leads;
CREATE POLICY "Tenant read live_leads" ON public.live_leads
  FOR SELECT TO authenticated
  USING (tenant_id = get_current_tenant_id() OR is_super_admin());

DROP POLICY IF EXISTS "Tenant delete live_leads" ON public.live_leads;
CREATE POLICY "Tenant delete live_leads" ON public.live_leads
  FOR DELETE TO authenticated
  USING (tenant_id = get_current_tenant_id() OR is_super_admin());

DROP POLICY IF EXISTS "Service role live_leads" ON public.live_leads;
CREATE POLICY "Service role live_leads" ON public.live_leads
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.live_shop_settings TO authenticated;
GRANT SELECT, DELETE ON public.live_leads TO authenticated;
GRANT ALL ON public.live_shop_settings, public.live_leads TO service_role;
