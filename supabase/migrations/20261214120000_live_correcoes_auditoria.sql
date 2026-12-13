-- Correções da auditoria da live (FL, 13/12/2026). "Live é uma coisa só": vitrine, comentário e
-- lançamento manual formam um único pedido da cliente na live do dia.
--
-- 1) Sacola: controle de envio do link (não repetir o mesmo conteúdo; trava contra envio em dobro).
-- 2) expire_sale_bag: reserva vencida tira o item do carrinho e devolve o estoque NA MESMA transação.
--    Live nunca vence e o carrinho da live nunca é fechado aqui.
-- 3) is_customer_blocked: cliente bloqueada pelo telefone ou pelo @ (página Clientes).
-- 4) find_live_order: pedido aberto (não pago, não cancelado) da cliente na live do dia, pelo telefone OU pelo @.
-- 5) send_whatsapp_on_item_added: "item adicionado" só quando entra produto novo; nas vendas pelo Instagram
--    quem fala com a cliente é o link da sacola (reagendado aqui quando entra produto novo).

-- 1) ---------------------------------------------------------------------------------------------
ALTER TABLE public.instagram_sale_bags
  ADD COLUMN IF NOT EXISTS last_sent_signature text,
  ADD COLUMN IF NOT EXISTS sending_at timestamptz;

COMMENT ON COLUMN public.instagram_sale_bags.last_sent_signature IS
  'Itens/quantidades/preços do último link enviado. Link automático com o mesmo conteúdo não sai de novo.';
COMMENT ON COLUMN public.instagram_sale_bags.sending_at IS
  'Trava de envio: quem marca primeiro envia; outro processamento simultâneo pula a sacola.';

-- 2) ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.expire_sale_bag(p_bag_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  b record;
  v_cart_type text;
  v_paid boolean;
  it record;
  released jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO b FROM public.instagram_sale_bags WHERE id = p_bag_id FOR UPDATE;
  IF NOT FOUND OR b.status <> 'link_sent' THEN
    RETURN NULL;
  END IF;

  IF b.cart_id IS NOT NULL THEN
    SELECT event_type INTO v_cart_type FROM public.carts WHERE id = b.cart_id;
  END IF;

  -- Live: sem vencimento. A reserva só some; item, carrinho e pedido ficam.
  IF b.source = 'live' OR v_cart_type IN ('LIVE', 'INSTAGRAM_LIVE') THEN
    UPDATE public.instagram_sale_bags SET reserved_until = NULL, updated_at = now() WHERE id = b.id;
    RETURN '[]'::jsonb;
  END IF;

  IF b.order_id IS NOT NULL THEN
    SELECT is_paid INTO v_paid FROM public.orders WHERE id = b.order_id FOR UPDATE;
    IF v_paid THEN
      UPDATE public.instagram_sale_bags SET status = 'paid', updated_at = now() WHERE id = b.id;
      RETURN NULL;
    END IF;
  END IF;

  -- Item sai do carrinho e a peça volta ao estoque juntos: nunca estoque devolvido com item no pedido.
  IF b.cart_id IS NOT NULL THEN
    FOR it IN DELETE FROM public.cart_items WHERE cart_id = b.cart_id RETURNING product_id, qty LOOP
      IF it.product_id IS NOT NULL AND coalesce(it.qty, 0) > 0 THEN
        UPDATE public.products SET stock = stock + it.qty WHERE id = it.product_id;
        released := released || jsonb_build_object('product_id', it.product_id, 'qty', it.qty);
      END IF;
    END LOOP;
  END IF;

  UPDATE public.instagram_sale_bags
     SET status = 'expired', items_count = 0, total_amount = 0, reserved_until = NULL, updated_at = now()
   WHERE id = b.id;

  IF b.order_id IS NOT NULL THEN
    UPDATE public.orders SET total_amount = 0, is_cancelled = true WHERE id = b.order_id AND is_paid = false;
  END IF;

  RETURN released;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_sale_bag(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_sale_bag(uuid) TO service_role;

-- 3) ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_customer_blocked(p_tenant_id uuid, p_phone text, p_instagram text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.customers cu
     WHERE cu.tenant_id = p_tenant_id
       AND cu.is_blocked = true
       AND (
         (nullif(p_phone, '') IS NOT NULL AND p_phone NOT LIKE '@%'
           AND length(coalesce(phone_match_key(p_phone), '')) >= 10
           AND phone_match_key(cu.phone) = phone_match_key(p_phone))
         OR (nullif(ltrim(coalesce(p_instagram, ''), '@'), '') IS NOT NULL
           AND lower(ltrim(coalesce(cu.instagram, ''), '@')) = lower(ltrim(p_instagram, '@')))
       )
  );
$$;

REVOKE ALL ON FUNCTION public.is_customer_blocked(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_customer_blocked(uuid, text, text) TO service_role;

-- 4) ---------------------------------------------------------------------------------------------
-- SECURITY INVOKER: no painel vale o RLS da empresa; nas edge functions (service role) vê tudo do tenant pedido.
CREATE OR REPLACE FUNCTION public.find_live_order(p_tenant_id uuid, p_event_date date, p_phone text, p_handles text[])
RETURNS TABLE (order_id bigint, cart_id bigint, customer_phone text, source text)
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  WITH h AS (
    SELECT DISTINCT lower(ltrim(x, '@')) AS u FROM unnest(coalesce(p_handles, '{}'::text[])) x
     WHERE nullif(ltrim(coalesce(x, ''), '@'), '') IS NOT NULL
  ), k AS (
    SELECT CASE WHEN p_phone IS NULL OR p_phone LIKE '@%' THEN NULL ELSE phone_match_key(p_phone) END AS key
  )
  SELECT o.id, o.cart_id, o.customer_phone, o.source
    FROM public.orders o
    JOIN public.carts c ON c.id = o.cart_id
   CROSS JOIN k
   WHERE o.tenant_id = p_tenant_id
     AND o.event_date = p_event_date
     AND o.event_type IN ('LIVE', 'INSTAGRAM_LIVE')
     AND coalesce(o.is_paid, false) = false
     AND coalesce(o.is_cancelled, false) = false
     AND c.status = 'OPEN'
     AND (
       (k.key IS NOT NULL AND length(k.key) >= 10 AND phone_match_key(o.customer_phone) = k.key)
       OR lower(ltrim(coalesce(o.customer_phone, ''), '@')) IN (SELECT u FROM h)
       OR lower(ltrim(coalesce(c.customer_instagram, ''), '@')) IN (SELECT u FROM h)
     )
   ORDER BY o.id DESC
   LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.find_live_order(uuid, date, text, text[]) TO authenticated, service_role;

-- 5) ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_whatsapp_on_item_added()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  payload jsonb;
  v_customer_phone text;
  v_cart_type text;
  v_order_id bigint;
  v_order_type text;
  v_source text;
  v_ig_sales boolean;
BEGIN
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND (OLD.qty IS DISTINCT FROM NEW.qty OR OLD.product_id IS DISTINCT FROM NEW.product_id)) THEN
    SELECT customer_phone, event_type INTO v_customer_phone, v_cart_type FROM public.carts WHERE id = NEW.cart_id;
    SELECT id, source, event_type INTO v_order_id, v_source, v_order_type FROM public.orders WHERE cart_id = NEW.cart_id ORDER BY id DESC LIMIT 1;
    IF v_source = 'live_shop' AND COALESCE((SELECT t.live_open_order FROM public.tenants t WHERE t.id = NEW.tenant_id), false) THEN
      RETURN NEW;
    END IF;

    -- Live: só avisa quando entra produto NOVO no pedido (mais unidades do mesmo produto não reenviam).
    IF TG_OP = 'UPDATE' AND (coalesce(v_cart_type, '') IN ('LIVE', 'INSTAGRAM_LIVE') OR coalesce(v_order_type, '') IN ('LIVE', 'INSTAGRAM_LIVE')) THEN
      RETURN NEW;
    END IF;

    -- Vendas pelo Instagram: a mensagem é o link da sacola (pedido inteiro). Produto novo reagenda o link;
    -- o "item adicionado" não sai, para a cliente não receber duas mensagens pelo mesmo produto.
    v_ig_sales := EXISTS (SELECT 1 FROM public.instagram_sale_bags b WHERE b.cart_id = NEW.cart_id
                          AND b.status IN ('open', 'pending_phone', 'link_sent'))
                  OR ((v_source = 'instagram' OR coalesce(v_cart_type, '') IN ('INSTAGRAM_LIVE', 'INSTAGRAM_COMMENT')) AND COALESCE((SELECT (t.menu_flags->>'instagram_vendas')::boolean FROM public.tenants t WHERE t.id = NEW.tenant_id), false));
    IF v_ig_sales THEN
      IF TG_OP = 'INSERT' THEN
        UPDATE public.instagram_sale_bags b
           SET status = 'open',
               reserved_until = NULL,
               send_after = now() + make_interval(mins => COALESCE(
                 (SELECT s.post_send_delay_minutes FROM public.instagram_sales_settings s WHERE s.tenant_id = b.tenant_id), 30)),
               updated_at = now()
         WHERE b.cart_id = NEW.cart_id AND b.status IN ('open', 'pending_phone', 'link_sent');
      END IF;
      RETURN NEW;
    END IF;

    payload := jsonb_build_object(
      'tenant_id', NEW.tenant_id,
      'customer_phone', v_customer_phone,
      'product_name', COALESCE(NEW.product_name, ''),
      'product_code', COALESCE(NEW.product_code, ''),
      'quantity', NEW.qty,
      'unit_price', NEW.unit_price,
      'cart_id', NEW.cart_id,
      'order_id', v_order_id
    );
    BEGIN
      PERFORM net.http_post(
        url := 'https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/zapi-send-item-added',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'x-cartzy-internal-key', COALESCE(private.internal_key('item_added'), '')),
        body := payload,
        timeout_milliseconds := 1500
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE LOG '[send_whatsapp_on_item_added] http_post falhou (item gravado mesmo assim): %', SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$function$;
