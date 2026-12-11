-- Cliente que se cadastra (Instagram + WhatsApp) com sacola em andamento recebe o link de novo,
-- agora pelo WhatsApp, com todos os produtos da sacola (o processador envia no próximo minuto).
CREATE OR REPLACE FUNCTION public.reschedule_instagram_bags(p_tenant_id uuid, p_instagram text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n integer;
BEGIN
  UPDATE public.instagram_sale_bags
     SET status = 'open', send_after = now(), last_error = NULL, updated_at = now()
   WHERE tenant_id = p_tenant_id
     AND lower(regexp_replace(coalesce(username, ''), '^@+', '')) = lower(p_instagram)
     AND status IN ('open', 'pending_phone', 'link_sent');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $function$;

REVOKE ALL ON FUNCTION public.reschedule_instagram_bags(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.public_register_instagram(p_tenant_slug text, p_instagram text, p_phone text, p_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant_id uuid;
  v_clean_instagram text;
  v_clean_phone text;
  v_clean_name text;
  v_existing_by_ig bigint;
  v_existing_by_phone record;
  v_linked integer := 0;
BEGIN
  IF NOT public.rate_limit_hit('reg_ig:' || public.request_client_ip(), 20, 3600) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Muitas tentativas. Tente novamente mais tarde.');
  END IF;
  IF p_tenant_slug IS NULL OR p_instagram IS NULL OR p_phone IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Campos obrigatórios não preenchidos');
  END IF;

  v_clean_instagram := trim(regexp_replace(p_instagram, '^@', ''));
  IF v_clean_instagram = '' OR length(v_clean_instagram) > 100 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Instagram inválido');
  END IF;

  v_clean_phone := trim(regexp_replace(p_phone, '\D', '', 'g'));
  IF length(v_clean_phone) < 10 OR length(v_clean_phone) > 15 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Telefone inválido');
  END IF;

  v_clean_name := CASE WHEN p_name IS NOT NULL AND trim(p_name) != '' THEN left(trim(p_name), 200) ELSE NULL END;

  SELECT id INTO v_tenant_id FROM public.tenants WHERE slug = p_tenant_slug AND is_active = true;
  IF v_tenant_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Loja não encontrada');
  END IF;

  SELECT id INTO v_existing_by_ig FROM public.customers
    WHERE tenant_id = v_tenant_id AND lower(instagram) = lower(v_clean_instagram);
  IF v_existing_by_ig IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Instagram já cadastrado');
  END IF;

  SELECT id, instagram INTO v_existing_by_phone FROM public.customers
    WHERE tenant_id = v_tenant_id AND phone = v_clean_phone;

  IF v_existing_by_phone.id IS NOT NULL THEN
    IF v_existing_by_phone.instagram IS NULL OR trim(v_existing_by_phone.instagram) = '' THEN
      UPDATE public.customers
        SET instagram = v_clean_instagram,
            name = COALESCE(v_clean_name, name),
            updated_at = now()
        WHERE id = v_existing_by_phone.id;
      v_linked := public.link_instagram_orders(v_tenant_id, v_clean_instagram, v_clean_phone, v_clean_name);
      PERFORM public.reschedule_instagram_bags(v_tenant_id, v_clean_instagram);
      RETURN jsonb_build_object('success', true, 'updated', true, 'orders_linked', v_linked);
    ELSE
      RETURN jsonb_build_object('success', false, 'error', 'Telefone já cadastrado');
    END IF;
  END IF;

  INSERT INTO public.customers (tenant_id, instagram, phone, name)
    VALUES (v_tenant_id, v_clean_instagram, v_clean_phone, COALESCE(v_clean_name, v_clean_instagram));

  v_linked := public.link_instagram_orders(v_tenant_id, v_clean_instagram, v_clean_phone, v_clean_name);
  PERFORM public.reschedule_instagram_bags(v_tenant_id, v_clean_instagram);
  RETURN jsonb_build_object('success', true, 'updated', false, 'orders_linked', v_linked);
END;
$function$;
