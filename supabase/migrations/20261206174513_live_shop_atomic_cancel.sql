-- One transaction: lock/revalidate the order, restore stock and cancel (or discard).
-- Only the server may call this; a public phone number is not database authorization.
CREATE OR REPLACE FUNCTION public.live_shop_cancel_order(
  p_tenant_id uuid,
  p_order_id bigint,
  p_phone text,
  p_discard boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_phone text;
  v_order_phone text;
BEGIN
  v_phone := ltrim(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), '0');
  IF length(v_phone) > 11 AND left(v_phone, 2) = '55' THEN
    v_phone := substr(v_phone, 3);
  END IF;
  IF length(v_phone) NOT IN (10, 11) THEN
    RETURN jsonb_build_object('cancelled', false, 'deleted', false);
  END IF;

  SELECT * INTO v_order FROM public.orders
  WHERE id = p_order_id AND tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('cancelled', false, 'deleted', false);
  END IF;
  v_order_phone := ltrim(regexp_replace(coalesce(v_order.customer_phone, ''), '[^0-9]', '', 'g'), '0');
  IF length(v_order_phone) > 11 AND left(v_order_phone, 2) = '55' THEN
    v_order_phone := substr(v_order_phone, 3);
  END IF;
  IF v_order_phone <> v_phone OR v_order.source IS DISTINCT FROM 'live_shop'
     OR coalesce(v_order.is_paid, false)
     OR v_order.payment_method = 'pay_on_pickup' THEN
    RETURN jsonb_build_object('cancelled', false, 'deleted', false);
  END IF;

  -- restore_order_stock is idempotent and uses the same order row lock.
  -- Any later failure rolls this restoration back as part of this statement.
  PERFORM public.restore_order_stock(v_order.id);

  IF coalesce(p_discard, false) AND v_order.payment_link IS NULL THEN
    BEGIN
      DELETE FROM public.orders WHERE id = v_order.id;
      DELETE FROM public.cart_items WHERE cart_id = v_order.cart_id AND tenant_id = p_tenant_id;
      DELETE FROM public.carts WHERE id = v_order.cart_id AND tenant_id = p_tenant_id;
      RETURN jsonb_build_object('cancelled', true, 'deleted', true);
    EXCEPTION WHEN foreign_key_violation THEN
      -- A referenced order keeps its history; all deletes in this block roll back.
      NULL;
    END;
  END IF;

  -- Use existing columns; cancellation_reason is not part of the deployed schema.
  UPDATE public.orders SET is_cancelled = true WHERE id = v_order.id;
  RETURN jsonb_build_object('cancelled', true, 'deleted', false);
END;
$$;

REVOKE ALL ON FUNCTION public.live_shop_cancel_order(uuid, bigint, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_shop_cancel_order(uuid, bigint, text, boolean)
  TO service_role;
