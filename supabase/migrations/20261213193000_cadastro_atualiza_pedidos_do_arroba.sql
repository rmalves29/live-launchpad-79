-- Cliente que comprou na live antes de se cadastrar: o pedido nasce com o @ no lugar do telefone
-- (ex.: customer_phone = '@marise.f.b'). Quando ela se cadastra (ou atualiza o cadastro) com
-- telefone + @, os pedidos/sacolas EM ABERTO desse @ passam a usar o telefone e o nome dela.
-- A partir daí aparecem na busca do checkout (telefone ou @) e entram no fluxo normal de mensagens.
-- Só mexe em pedido não pago e não cancelado; pago/cancelado fica como está.

create or replace function public.link_handle_orders_to_customer()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_phone text := btrim(coalesce(new.phone, ''));
  v_name  text := nullif(btrim(coalesce(new.name, '')), '');
  v_handles text[] := array[]::text[];
  v_h text;
begin
  -- telefone de verdade: não pode ser o próprio @ e precisa ter dígitos suficientes
  if v_phone = '' or left(v_phone, 1) = '@' or length(regexp_replace(v_phone, '\D', '', 'g')) < 10 then
    return new;
  end if;

  v_h := lower(regexp_replace(btrim(coalesce(new.instagram, '')), '^@+', ''));
  if v_h <> '' then v_handles := array_append(v_handles, v_h); end if;
  v_h := lower(regexp_replace(btrim(coalesce(new.tiktok, '')), '^@+', ''));
  if v_h <> '' and not v_h = any(v_handles) then v_handles := array_append(v_handles, v_h); end if;

  if array_length(v_handles, 1) is null then
    return new;
  end if;

  -- só roda quando algo que importa mudou
  if tg_op = 'UPDATE'
     and new.phone is not distinct from old.phone
     and new.instagram is not distinct from old.instagram
     and new.tiktok is not distinct from old.tiktok
     and new.name is not distinct from old.name then
    return new;
  end if;

  update public.orders o
     set customer_phone = v_phone,
         customer_name  = case when o.customer_name is null or left(o.customer_name, 1) = '@'
                               then coalesce(v_name, o.customer_name) else o.customer_name end,
         customer_cep          = coalesce(o.customer_cep, new.cep),
         customer_street       = coalesce(o.customer_street, new.street),
         customer_number       = coalesce(o.customer_number, new.number),
         customer_complement   = coalesce(o.customer_complement, new.complement),
         customer_neighborhood = coalesce(o.customer_neighborhood, new.neighborhood),
         customer_city         = coalesce(o.customer_city, new.city),
         customer_state        = coalesce(o.customer_state, new.state)
   where o.tenant_id = new.tenant_id
     and left(o.customer_phone, 1) = '@'
     and lower(substr(o.customer_phone, 2)) = any(v_handles)
     and coalesce(o.is_paid, false) = false
     and coalesce(o.is_cancelled, false) = false;

  update public.carts c
     set customer_phone = v_phone
   where c.tenant_id = new.tenant_id
     and left(c.customer_phone, 1) = '@'
     and lower(substr(c.customer_phone, 2)) = any(v_handles)
     and c.status = 'OPEN';

  -- sacola ainda aberta que não tinha telefone: ganha o telefone e o link sai pelo WhatsApp no próximo minuto
  update public.instagram_sale_bags b
     set customer_phone = v_phone,
         status = 'open',
         send_after = least(coalesce(b.send_after, now()), now()),
         last_error = null,
         updated_at = now()
   where b.tenant_id = new.tenant_id
     and lower(regexp_replace(coalesce(b.username, ''), '^@+', '')) = any(v_handles)
     and (b.customer_phone is null or left(b.customer_phone, 1) = '@')
     and b.status in ('open', 'pending_phone');

  return new;
exception when others then
  -- nunca impede o cadastro da cliente
  raise warning 'link_handle_orders_to_customer: %', sqlerrm;
  return new;
end;
$$;

drop trigger if exists trg_link_handle_orders_to_customer on public.customers;
create trigger trg_link_handle_orders_to_customer
  after insert or update on public.customers
  for each row execute function public.link_handle_orders_to_customer();

-- Ajuste único: pedidos em aberto que já estão com o @ de uma cliente que se cadastrou antes desta regra existir.
update public.orders o
   set customer_phone = c.phone,
       customer_name = case when o.customer_name is null or left(o.customer_name, 1) = '@'
                            then coalesce(nullif(btrim(c.name), ''), o.customer_name) else o.customer_name end
  from public.customers c
 where c.tenant_id = o.tenant_id
   and left(o.customer_phone, 1) = '@'
   and lower(substr(o.customer_phone, 2)) = lower(regexp_replace(btrim(coalesce(c.instagram, '')), '^@+', ''))
   and left(coalesce(c.phone, '@'), 1) <> '@'
   and length(regexp_replace(c.phone, '\D', '', 'g')) >= 10
   and coalesce(o.is_paid, false) = false
   and coalesce(o.is_cancelled, false) = false;

update public.carts ca
   set customer_phone = c.phone
  from public.customers c
 where c.tenant_id = ca.tenant_id
   and ca.status = 'OPEN'
   and left(ca.customer_phone, 1) = '@'
   and lower(substr(ca.customer_phone, 2)) = lower(regexp_replace(btrim(coalesce(c.instagram, '')), '^@+', ''))
   and left(coalesce(c.phone, '@'), 1) <> '@'
   and length(regexp_replace(c.phone, '\D', '', 'g')) >= 10;
