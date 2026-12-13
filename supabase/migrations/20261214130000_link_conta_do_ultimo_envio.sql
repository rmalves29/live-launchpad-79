-- Ritmo do link da sacola (regra do Rafael, 13/12/2026): o relógio conta a partir do ÚLTIMO ENVIO.
-- 1º pedido (nada enviado) => link na hora. Depois de um envio, peças novas esperam o fim dos N min
-- (instagram_sales_settings.post_send_delay_minutes, por loja) e saem juntas num link só.
-- Pedir mais durante a espera NÃO empurra o horário. Pode rodar de novo (create or replace).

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

    -- Vendas pelo Instagram: a mensagem é o link da sacola (pedido inteiro). Produto novo agenda o link
    -- (na hora se nunca foi enviado; senão N min depois do último envio);
    -- o "item adicionado" não sai, para a cliente não receber duas mensagens pelo mesmo produto.
    v_ig_sales := EXISTS (SELECT 1 FROM public.instagram_sale_bags b WHERE b.cart_id = NEW.cart_id
                          AND b.status IN ('open', 'pending_phone', 'link_sent'))
                  OR ((v_source = 'instagram' OR coalesce(v_cart_type, '') IN ('INSTAGRAM_LIVE', 'INSTAGRAM_COMMENT')) AND COALESCE((SELECT (t.menu_flags->>'instagram_vendas')::boolean FROM public.tenants t WHERE t.id = NEW.tenant_id), false));
    IF v_ig_sales THEN
      IF TG_OP = 'INSERT' THEN
        UPDATE public.instagram_sale_bags b
           SET status = 'open',
               reserved_until = NULL,
               send_after = CASE WHEN b.link_sent_at IS NULL THEN now()
                 ELSE GREATEST(now(), b.link_sent_at + make_interval(mins => COALESCE(
                   (SELECT s.post_send_delay_minutes FROM public.instagram_sales_settings s WHERE s.tenant_id = b.tenant_id), 30)))
               END,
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
