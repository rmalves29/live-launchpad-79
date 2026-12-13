-- Prioridade é o telefone: pedido da live que entrou só com o @ (customer_phone = '@usuario'
-- no Instagram, '@tiktok:usuario' no TikTok) passa para o telefone da cliente assim que ela
-- tem cadastro com esse @ e telefone — por QUALQUER caminho (link público, tela da Live,
-- tela de Clientes, importação). Antes só o link público (public_register_instagram /
-- tiktok_register_customer) fazia isso; cadastro feito pela loja deixava o pedido preso no @.
-- Caso real: FL Semi Joias, @edineia.silva.7121, pedido 20633 (13/12/2026).
-- Reaproveita link_instagram_orders / link_tiktok_orders (só pedidos não pagos e não cancelados,
-- só carrinhos OPEN). Pode rodar de novo sem erro.

create or replace function public.customers_link_handle_orders()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_phone text := regexp_replace(coalesce(new.phone, ''), '\D', '', 'g');
begin
  -- telefone de verdade (o @ nunca vira "telefone" de pedido)
  if coalesce(new.phone, '') like '@%' or length(v_phone) < 10 or length(v_phone) > 13 then
    return new;
  end if;

  if coalesce(btrim(new.instagram), '') <> ''
     and (tg_op = 'INSERT'
          or new.phone is distinct from old.phone
          or lower(coalesce(new.instagram, '')) is distinct from lower(coalesce(old.instagram, ''))) then
    perform public.link_instagram_orders(new.tenant_id, new.instagram, new.phone, null);
  end if;

  if coalesce(btrim(new.tiktok), '') <> ''
     and (tg_op = 'INSERT'
          or new.phone is distinct from old.phone
          or lower(coalesce(new.tiktok, '')) is distinct from lower(coalesce(old.tiktok, ''))) then
    perform public.link_tiktok_orders(new.tenant_id, new.tiktok, new.phone);
  end if;

  return new;
end;
$$;

revoke all on function public.customers_link_handle_orders() from public, anon, authenticated;

drop trigger if exists trg_customers_link_handle_orders on public.customers;
create trigger trg_customers_link_handle_orders
  after insert or update of phone, instagram, tiktok on public.customers
  for each row execute function public.customers_link_handle_orders();

-- Acerto dos pedidos que já estão presos no @ de cliente com cadastro e telefone.
do $$
declare r record;
begin
  for r in
    select distinct c.tenant_id, c.instagram, c.phone
      from public.customers c
      join public.orders o on o.tenant_id = c.tenant_id
                          and lower(o.customer_phone) = lower('@' || regexp_replace(trim(c.instagram), '^@', ''))
     where coalesce(btrim(c.instagram), '') <> ''
       and c.phone ~ '^\d{10,13}$'
       and o.is_paid = false and coalesce(o.is_cancelled, false) = false
  loop
    perform public.link_instagram_orders(r.tenant_id, r.instagram, r.phone, null);
  end loop;
end $$;
