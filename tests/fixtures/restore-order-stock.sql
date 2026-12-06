-- Snapshot of the existing deployed stock-restoration function (2026-12-06).
CREATE OR REPLACE FUNCTION public.restore_order_stock(p_order_id bigint)
 RETURNS TABLE(restored boolean, items_restored integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cart_id integer;
  v_already boolean;
  v_is_paid boolean;
  v_count integer := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_super_admin() AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = p_order_id AND o.tenant_id = public.get_current_tenant_id()) THEN RAISE EXCEPTION 'forbidden_other_tenant' USING ERRCODE = '42501'; END IF;
  SELECT cart_id, stock_restored, is_paid INTO v_cart_id, v_already, v_is_paid
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  -- Nao restaura se: pedido nao existe, ja restaurado antes, sem carrinho,
  -- ou pedido esta PAGO (pedido pago nunca devolve estoque por aqui).
  IF NOT FOUND OR v_already OR v_cart_id IS NULL OR v_is_paid THEN
    RETURN QUERY SELECT false, 0;
    RETURN;
  END IF;

  UPDATE public.products p
  SET stock = p.stock + ci.qty
  FROM public.cart_items ci
  WHERE ci.cart_id = v_cart_id
    AND ci.product_id = p.id;

  GET DIAGNOSTICS v_count = ROW_COUNT;

  UPDATE public.orders SET stock_restored = true WHERE id = p_order_id;

  RETURN QUERY SELECT true, v_count;
END;
$function$
