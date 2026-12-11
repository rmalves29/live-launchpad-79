-- Sorteios de eventos (Live/Bazar): histórico persistente + sorteio feito no servidor.

CREATE TABLE IF NOT EXISTS public.event_raffle_draws (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  event_type text NOT NULL,
  event_date date NOT NULL,
  somente_pagos boolean NOT NULL,
  excluir_sorteados boolean NOT NULL,
  participants_count integer NOT NULL,
  winner_key text NOT NULL,
  winner_phone text,
  winner_instagram text,
  winner_tiktok text,
  winner_name text,
  order_ids bigint[] NOT NULL DEFAULT '{}',
  payment_status text NOT NULL,
  CONSTRAINT event_raffle_draws_request_unique UNIQUE (tenant_id, request_id)
);

CREATE INDEX IF NOT EXISTS event_raffle_draws_tenant_created_idx ON public.event_raffle_draws (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS event_raffle_draws_event_idx ON public.event_raffle_draws (tenant_id, event_type, event_date);

REVOKE ALL ON public.event_raffle_draws FROM anon, authenticated;
GRANT SELECT ON public.event_raffle_draws TO authenticated;
GRANT ALL ON public.event_raffle_draws TO service_role;

ALTER TABLE public.event_raffle_draws ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Loja vê os próprios sorteios de eventos" ON public.event_raffle_draws;
CREATE POLICY "Loja vê os próprios sorteios de eventos" ON public.event_raffle_draws
  FOR SELECT TO authenticated
  USING (
    tenant_id = (SELECT public.get_current_tenant_id())
    OR tenant_id IN (SELECT tu.tenant_id FROM public.tenant_users tu WHERE tu.user_id = (SELECT auth.uid()))
    OR (SELECT public.is_super_admin())
  );

-- Chave que identifica a mesma cliente em vários pedidos (uma chance por cliente).
CREATE OR REPLACE FUNCTION public.sorteio_chave_cliente(_phone text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN _phone IS NULL OR btrim(_phone) = '' THEN NULL
    WHEN btrim(_phone) LIKE '@%' THEN lower(btrim(_phone))
    ELSE (
      SELECT CASE WHEN length(d) >= 10 THEN left(d, 2) || right(d, 8) ELSE nullif(d, '') END
      FROM (
        SELECT CASE WHEN length(x) IN (12, 13) AND x LIKE '55%' THEN substr(x, 3) ELSE x END AS d
        FROM (SELECT regexp_replace(_phone, '[^0-9]', '', 'g') AS x) a
      ) b
    )
  END
$$;

-- Quem pode usar os sorteios de uma loja: usuário da própria loja ou super admin.
CREATE OR REPLACE FUNCTION public.sorteio_evento_acesso(_tenant_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND _tenant_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid()
            AND (p.role::text = 'super_admin' OR p.tenant_id = _tenant_id))
    OR EXISTS (SELECT 1 FROM public.tenant_users tu WHERE tu.user_id = auth.uid() AND tu.tenant_id = _tenant_id)
  )
$$;

-- Regra única de elegibilidade (sem conferência de acesso: só as funções abaixo chamam).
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
  )
$$;

-- Eventos que existem numa data (para escolher quando houver mais de um).
CREATE OR REPLACE FUNCTION public.sorteio_evento_lista(_tenant_id uuid, _event_date date)
RETURNS TABLE (event_type text, clientes integer, clientes_pagos integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.sorteio_evento_acesso(_tenant_id) THEN
    RAISE EXCEPTION 'SEM_ACESSO' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT o.event_type,
           count(DISTINCT public.sorteio_chave_cliente(o.customer_phone))::integer,
           (count(DISTINCT public.sorteio_chave_cliente(o.customer_phone)) FILTER (WHERE o.is_paid IS TRUE))::integer
    FROM public.orders o
    WHERE o.tenant_id = _tenant_id AND o.event_date = _event_date
      AND coalesce(o.is_cancelled, false) = false
      AND public.sorteio_chave_cliente(o.customer_phone) IS NOT NULL
    GROUP BY o.event_type
    ORDER BY o.event_type;
END;
$$;

-- Participantes (contador e nomes que rolam na roleta).
CREATE OR REPLACE FUNCTION public.sorteio_evento_participantes(
  _tenant_id uuid, _event_type text, _event_date date, _somente_pagos boolean, _excluir_sorteados boolean
)
RETURNS TABLE (chave text, phone text, instagram text, tiktok text, name text, order_ids bigint[], payment_status text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.sorteio_evento_acesso(_tenant_id) THEN
    RAISE EXCEPTION 'SEM_ACESSO' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.sorteio_evento_elegiveis_interno(_tenant_id, _event_type, _event_date, _somente_pagos, _excluir_sorteados);
END;
$$;

-- Sorteio: confere acesso, revalida os participantes, escolhe com a mesma chance para todos e grava.
CREATE OR REPLACE FUNCTION public.sorteio_evento_sortear(
  _tenant_id uuid, _event_type text, _event_date date, _somente_pagos boolean, _excluir_sorteados boolean, _request_id uuid
)
RETURNS public.event_raffle_draws
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_row public.event_raffle_draws;
  v_total integer;
  v_w record;
BEGIN
  IF NOT public.sorteio_evento_acesso(_tenant_id) THEN
    RAISE EXCEPTION 'SEM_ACESSO' USING ERRCODE = '42501';
  END IF;
  IF _request_id IS NULL OR _event_type IS NULL OR _event_date IS NULL THEN
    RAISE EXCEPTION 'DADOS_INCOMPLETOS' USING ERRCODE = '22023';
  END IF;

  -- Um sorteio por vez para o mesmo evento da loja (mantém "excluir já sorteados" correto).
  PERFORM pg_advisory_xact_lock(hashtextextended('sorteio_evento:' || _tenant_id::text || ':' || _event_type || ':' || _event_date::text, 0));

  -- Mesmo pedido de sorteio repetido devolve o resultado já gravado.
  SELECT * INTO v_row FROM public.event_raffle_draws WHERE tenant_id = _tenant_id AND request_id = _request_id;
  IF FOUND THEN RETURN v_row; END IF;

  SELECT e.*, count(*) OVER () AS total INTO v_w
  FROM public.sorteio_evento_elegiveis_interno(_tenant_id, _event_type, _event_date, _somente_pagos, _excluir_sorteados) e
  ORDER BY gen_random_uuid()
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SEM_PARTICIPANTES' USING ERRCODE = 'P0001';
  END IF;
  v_total := v_w.total;

  INSERT INTO public.event_raffle_draws (
    tenant_id, request_id, created_by, event_type, event_date, somente_pagos, excluir_sorteados,
    participants_count, winner_key, winner_phone, winner_instagram, winner_tiktok, winner_name, order_ids, payment_status
  ) VALUES (
    _tenant_id, _request_id, auth.uid(), _event_type, _event_date, coalesce(_somente_pagos, true), coalesce(_excluir_sorteados, false),
    v_total, v_w.chave, v_w.phone, v_w.instagram, v_w.tiktok, v_w.name, v_w.order_ids, v_w.payment_status
  )
  ON CONFLICT (tenant_id, request_id) DO NOTHING
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    SELECT * INTO v_row FROM public.event_raffle_draws WHERE tenant_id = _tenant_id AND request_id = _request_id;
  END IF;
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.sorteio_evento_elegiveis_interno(uuid, text, date, boolean, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sorteio_evento_acesso(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sorteio_evento_lista(uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sorteio_evento_participantes(uuid, text, date, boolean, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sorteio_evento_sortear(uuid, text, date, boolean, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sorteio_evento_acesso(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sorteio_evento_lista(uuid, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sorteio_evento_participantes(uuid, text, date, boolean, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sorteio_evento_sortear(uuid, text, date, boolean, boolean, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sorteio_evento_elegiveis_interno(uuid, text, date, boolean, boolean) TO service_role;