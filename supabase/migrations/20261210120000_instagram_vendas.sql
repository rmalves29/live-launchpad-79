-- Vendas pelo Instagram (comentário com código em post e em live → sacola → link de pagamento pelo WhatsApp).
-- Liberado por empresa em tenants.menu_flags.instagram_vendas (desligado por padrão).
-- Sem a flag, o instagram-webhook segue exatamente como antes.

-- 1) Configuração por empresa
CREATE TABLE IF NOT EXISTS public.instagram_sales_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  live_mode text NOT NULL DEFAULT 'on_screen' CHECK (live_mode IN ('on_screen', 'all_codes')),
  reservation_minutes integer NOT NULL DEFAULT 15 CHECK (reservation_minutes BETWEEN 5 AND 1440),
  post_send_delay_minutes integer NOT NULL DEFAULT 30 CHECK (post_send_delay_minutes BETWEEN 1 AND 1440),
  ignored_usernames text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2) Posts que vendem (accepted_codes NULL = aceita todos os códigos)
CREATE TABLE IF NOT EXISTS public.instagram_sale_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  media_id text NOT NULL,
  title text,
  permalink text,
  accepted_codes text[],
  ends_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, media_id)
);

-- 3) Sessão de live (produto em tela + modo)
CREATE TABLE IF NOT EXISTS public.instagram_live_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  media_id text,
  title text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  live_mode text NOT NULL DEFAULT 'on_screen' CHECK (live_mode IN ('on_screen', 'all_codes')),
  showing_product_id bigint REFERENCES public.products(id) ON DELETE SET NULL,
  showing_since timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS instagram_live_sessions_one_active
  ON public.instagram_live_sessions (tenant_id) WHERE status = 'active';

-- 4) Sacola acumulada por cliente (@) — vira link de pagamento pelo WhatsApp
CREATE TABLE IF NOT EXISTS public.instagram_sale_bags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  instagram_user_id text NOT NULL,
  username text,
  customer_phone text,
  source text NOT NULL CHECK (source IN ('live', 'post')),
  live_session_id uuid REFERENCES public.instagram_live_sessions(id) ON DELETE SET NULL,
  media_id text,
  cart_id bigint,
  order_id bigint,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'pending_phone', 'link_sent', 'paid', 'expired', 'cancelled')),
  items_count integer NOT NULL DEFAULT 0,
  total_amount numeric NOT NULL DEFAULT 0,
  last_comment_at timestamptz NOT NULL DEFAULT now(),
  send_after timestamptz,
  link_sent_at timestamptz,
  reserved_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS instagram_sale_bags_one_open
  ON public.instagram_sale_bags (tenant_id, instagram_user_id) WHERE status IN ('open', 'pending_phone');
CREATE INDEX IF NOT EXISTS instagram_sale_bags_due
  ON public.instagram_sale_bags (status, send_after);
CREATE INDEX IF NOT EXISTS instagram_sale_bags_reserved
  ON public.instagram_sale_bags (status, reserved_until);

-- 5) Fila de espera (produto esgotado)
CREATE TABLE IF NOT EXISTS public.instagram_waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_id bigint NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  product_code text,
  instagram_user_id text NOT NULL,
  username text,
  qty integer NOT NULL DEFAULT 1,
  comment_id text,
  live_session_id uuid REFERENCES public.instagram_live_sessions(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'available', 'fulfilled', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS instagram_waitlist_product ON public.instagram_waitlist (tenant_id, product_id, status, created_at);

-- RLS: a empresa só vê o que é dela; super admin vê tudo. O webhook/processador usam service role.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['instagram_sales_settings','instagram_sale_posts','instagram_live_sessions','instagram_sale_bags','instagram_waitlist'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_tenant_all', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated
         USING (tenant_id = public.get_current_tenant_id() OR public.is_super_admin())
         WITH CHECK (tenant_id = public.get_current_tenant_id() OR public.is_super_admin())',
      t || '_tenant_all', t);
  END LOOP;
END $$;

-- Realtime para o painel
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['instagram_live_sessions','instagram_sale_bags','instagram_waitlist'] LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END LOOP;
END $$;

-- Liberação: só as duas empresas Cartzy
UPDATE public.tenants
   SET menu_flags = COALESCE(menu_flags, '{}'::jsonb) || '{"instagram_vendas": true}'::jsonb
 WHERE id IN ('d5671cfb-9c42-4c44-8f94-0a19a39473d8', 'b82a01c9-dbab-4f4d-b412-bb29fca58ffd');

INSERT INTO public.instagram_sales_settings (tenant_id)
VALUES ('d5671cfb-9c42-4c44-8f94-0a19a39473d8'), ('b82a01c9-dbab-4f4d-b412-bb29fca58ffd')
ON CONFLICT (tenant_id) DO NOTHING;

-- Processador: envia links devidos (posts 30 min após o último código) e libera reservas vencidas.
DO $$ BEGIN
  PERFORM cron.unschedule('instagram-sales-processor');
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
SELECT cron.schedule(
  'instagram-sales-processor',
  '* * * * *',
  $cron$
  select net.http_post(
    url := 'https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/instagram-sales-processor',
    headers := '{"Content-Type": "application/json", "Authorization": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imh4dGJzaWVvZGJ0emdjdnZrZXF4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTUyMTkzMDMsImV4cCI6MjA3MDc5NTMwM30.iUYXhv6t2amvUSFsQQZm_jU-ofWD5BGNkj1X0XgCpn4"}'::jsonb,
    body := '{"action":"tick"}'::jsonb
  ) as request_id;
  $cron$
);
