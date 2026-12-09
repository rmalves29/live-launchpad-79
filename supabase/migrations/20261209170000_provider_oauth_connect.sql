-- Conexão com um clique do Mercado Pago e do Melhor Envio (OAuth 2).
-- O token conectado vai para o mesmo campo access_token que o token colado já usava (cobrança e frete não mudam).
-- Colunas novas só descrevem a conexão; o state de uso único fica numa tabela sem acesso pelo navegador.

ALTER TABLE public.integration_mp
  ADD COLUMN IF NOT EXISTS refresh_token text,
  ADD COLUMN IF NOT EXISTS token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS connected_via text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS oauth_account_id text,
  ADD COLUMN IF NOT EXISTS oauth_connected_at timestamptz,
  ADD COLUMN IF NOT EXISTS oauth_status text,
  ADD COLUMN IF NOT EXISTS oauth_last_error text,
  ADD COLUMN IF NOT EXISTS oauth_last_refresh_at timestamptz;

ALTER TABLE public.shipping_integrations
  ADD COLUMN IF NOT EXISTS connected_via text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS oauth_connected_at timestamptz,
  ADD COLUMN IF NOT EXISTS oauth_status text,
  ADD COLUMN IF NOT EXISTS oauth_last_error text,
  ADD COLUMN IF NOT EXISTS oauth_last_refresh_at timestamptz;

DO $$ BEGIN
  ALTER TABLE public.integration_mp ADD CONSTRAINT integration_mp_connected_via_chk CHECK (connected_via IN ('manual', 'oauth'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.shipping_integrations ADD CONSTRAINT shipping_integrations_connected_via_chk CHECK (connected_via IN ('manual', 'oauth'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Código de uso único do botão "Conectar" (10 min). Só as edge functions (service role) leem e gravam.
CREATE TABLE IF NOT EXISTS public.provider_oauth_states (
  state text PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('mercado_pago', 'melhor_envio')),
  code_verifier text,
  user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX IF NOT EXISTS provider_oauth_states_expires_idx ON public.provider_oauth_states (expires_at);
ALTER TABLE public.provider_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_oauth_states FROM anon, authenticated;

-- Renovação diária do acesso conectado (o MP vale ~180 dias, o Melhor Envio 30; renova com folga).
DO $$
BEGIN
  PERFORM cron.unschedule('provider-oauth-refresh-daily');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
SELECT cron.schedule(
  'provider-oauth-refresh-daily',
  '17 6 * * *',
  $cron$
  select net.http_post(
    url := 'https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/provider-oauth-refresh',
    headers := '{"Content-Type": "application/json", "Authorization": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imh4dGJzaWVvZGJ0emdjdnZrZXF4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTUyMTkzMDMsImV4cCI6MjA3MDc5NTMwM30.iUYXhv6t2amvUSFsQQZm_jU-ofWD5BGNkj1X0XgCpn4"}'::jsonb,
    body := '{}'::jsonb
  ) as request_id;
  $cron$
);
