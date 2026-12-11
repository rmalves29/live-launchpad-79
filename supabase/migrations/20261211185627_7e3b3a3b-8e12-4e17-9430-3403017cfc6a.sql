-- Sorteios de eventos: exclusão lógica (auditável) de um registro do histórico.
-- Nada é apagado: o registro fica marcado com data e operador, some da listagem e deixa de contar em "excluir já sorteados".

ALTER TABLE public.event_raffle_draws ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.event_raffle_draws ADD COLUMN IF NOT EXISTS deleted_by uuid;

CREATE INDEX IF NOT EXISTS event_raffle_draws_ativos_idx
  ON public.event_raffle_draws (tenant_id, created_at DESC) WHERE deleted_at IS NULL;

-- Mesma regra de elegibilidade de antes; só passa a ignorar sorteios excluídos em "excluir já sorteados".
CREATE OR REPLACE FUNCTION public.sorteio_evento_elegiveis_interno(
  _tenant_id uuid, _event_type text, _event_date date, _somente_pagos boolean, _excluir_sorteados boolean
)
RETURNS TABLE (chave text, phone text, instagram text, tiktok text, name text, order_ids bigint[], payment_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH o AS (
    SELECT o.id, btrim(o.customer_phone) AS customer_phone, o.customer_name, coalesce(o.is_paid, false) AS is_paid,
           public.sorteio_chave_cliente(o.customer_phone) AS chave,
           c.instagram AS cust_instagram, c.tiktok AS cust_tiktok, c.name AS cust_name,
           ct.customer_instagram AS cart_instagram, ct.customer_tiktok AS cart_tiktok
    FROM public.orders o
    LEFT JOIN LATERAL (
      SELECT c.instagram, c.tiktok, c.name FROM public.customers c
      WHERE c.tenant_id = o.tenant_id AND c.phone = o.customer_phone LIMIT 1
    ) c ON true
    LEFT JOIN public.carts ct ON ct.id = o.cart_id AND ct.tenant_id = o.tenant_id
    WHERE o.tenant_id = _tenant_id
      AND o.event_type = _event_type
      AND o.event_date = _event_date
      AND coalesce(o.is_cancelled, false) = false
      AND (NOT coalesce(_somente_pagos, true) OR o.is_paid IS TRUE)
  ), g AS (
    SELECT o.chave,
      max(o.customer_phone) FILTER (WHERE o.customer_phone NOT LIKE '@%') AS phone,
      coalesce(
        max(nullif(btrim(o.cust_instagram), '')),
        max(nullif(btrim(o.cart_instagram), '')),
        max(substr(o.customer_phone, 2)) FILTER (WHERE o.customer_phone LIKE '@%' AND o.customer_phone NOT LIKE '@tiktok:%')
      ) AS instagram,
      coalesce(
        max(nullif(btrim(o.cust_tiktok), '')),
        max(nullif(btrim(o.cart_tiktok), '')),
        max(substr(o.customer_phone, 9)) FILTER (WHERE o.customer_phone LIKE '@tiktok:%')
      ) AS tiktok,
      coalesce(max(nullif(btrim(o.cust_name), '')), max(nullif(btrim(o.customer_name), ''))) AS name,
      array_agg(o.id ORDER BY o.id) AS order_ids,
      CASE WHEN bool_and(o.is_paid) THEN 'pago' WHEN bool_or(o.is_paid) THEN 'parcial' ELSE 'pendente' END AS payment_status
    FROM o
    WHERE o.chave IS NOT NULL
    GROUP BY o.chave
  )
  SELECT g.chave, g.phone,
         nullif(regexp_replace(g.instagram, '^@+', ''), ''),
         nullif(regexp_replace(g.tiktok, '^@+', ''), ''),
         g.name, g.order_ids, g.payment_status
  FROM g
  WHERE NOT coalesce(_excluir_sorteados, false) OR NOT EXISTS (
    SELECT 1 FROM public.event_raffle_draws d
    WHERE d.tenant_id = _tenant_id AND d.event_type = _event_type AND d.event_date = _event_date AND d.winner_key = g.chave
      AND d.deleted_at IS NULL
  )
$$;

-- Excluir um sorteio do histórico: confere o acesso pela loja do próprio registro e só marca data e operador.
-- Não toca em cliente, pedido nem pagamento. Repetir a exclusão não muda quem excluiu nem quando.
CREATE OR REPLACE FUNCTION public.sorteio_evento_excluir(_draw_id uuid)
RETURNS public.event_raffle_draws
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_row public.event_raffle_draws;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'SEM_ACESSO' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_row FROM public.event_raffle_draws WHERE id = _draw_id FOR UPDATE;
  -- Registro inexistente e registro de outra loja respondem igual, para não revelar que ele existe.
  IF NOT FOUND OR NOT public.sorteio_evento_acesso(v_row.tenant_id) THEN
    RAISE EXCEPTION 'SEM_ACESSO' USING ERRCODE = '42501';
  END IF;
  IF v_row.deleted_at IS NOT NULL THEN
    RETURN v_row;
  END IF;
  UPDATE public.event_raffle_draws
     SET deleted_at = now(), deleted_by = auth.uid()
   WHERE id = _draw_id
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.sorteio_evento_elegiveis_interno(uuid, text, date, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sorteio_evento_elegiveis_interno(uuid, text, date, boolean, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.sorteio_evento_excluir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sorteio_evento_excluir(uuid) TO authenticated, service_role;