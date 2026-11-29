-- Loja da Live: número da sorte do pré-cadastro.
-- Gerado pelo edge function live-shop (6 dígitos, 100000-999999), único por loja e fixo por lead:
-- um novo cadastro com o mesmo celular mantém o número. Liga/desliga em live_shop_settings.features.numero_sorte.
ALTER TABLE public.live_leads ADD COLUMN IF NOT EXISTS lucky_number integer;
CREATE UNIQUE INDEX IF NOT EXISTS live_leads_tenant_lucky_uidx
  ON public.live_leads (tenant_id, lucky_number) WHERE lucky_number IS NOT NULL;
