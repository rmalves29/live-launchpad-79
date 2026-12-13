-- Botão "Lançar pedidos automaticamente" da live (por empresa). Aditiva: padrão false = comportamento atual.
-- Pausado: os comentários da live continuam sendo lidos e guardados (status 'paused', com o código),
-- mas não reservam estoque, não criam pedido/sacola e não disparam DM/WhatsApp/resposta.

alter table public.integration_instagram
  add column if not exists orders_paused boolean not null default false,
  add column if not exists orders_paused_at timestamptz;

comment on column public.integration_instagram.orders_paused is
  'true = comentários de live com código são guardados (comment_status=paused) sem lançar pedido/sacola nem mandar mensagem';

-- TikTok: só se a automação de live TikTok já estiver instalada neste banco.
do $$
begin
  if to_regclass('public.tiktok_live_settings') is not null then
    alter table public.tiktok_live_settings
      add column if not exists orders_paused boolean not null default false,
      add column if not exists orders_paused_at timestamptz;
    comment on column public.tiktok_live_settings.orders_paused is
      'true = comentários da live TikTok com código são guardados (status=paused) sem pedido nem WhatsApp';
  end if;
end $$;
