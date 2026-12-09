-- Bling: conexão com um clique pelo aplicativo único do Cartzy.
-- app_mode = 'proprio' (padrão, como todas as integrações de hoje) ou 'cartzy' (credenciais nos segredos
-- BLING_APP_CLIENT_ID / BLING_APP_CLIENT_SECRET; client_id/client_secret ficam vazios na tabela).
alter table public.integration_bling
  add column if not exists app_mode text not null default 'proprio';

do $$ begin
  alter table public.integration_bling
    add constraint integration_bling_app_mode_chk check (app_mode in ('proprio', 'cartzy'));
exception when duplicate_object then null; end $$;

-- Código de uso único da autorização (mesma tabela do Mercado Pago e do Melhor Envio).
alter table public.provider_oauth_states drop constraint if exists provider_oauth_states_provider_check;
alter table public.provider_oauth_states
  add constraint provider_oauth_states_provider_check check (provider in ('mercado_pago', 'melhor_envio', 'bling'));
