-- Loja da Live: roleta de prêmios.
--
-- Configuração em live_shop_settings.features.roleta = { enabled, mode: 'per_order'|'per_value', step, max }.
--   per_order: 1 giro por pedido pago.  per_value: 1 giro a cada R$ step (valor dos produtos − cupom, sem frete).
--   max (>0): teto de giros por pedido.  Giros extras por produto: products.live_extra_spins × quantidade.
-- O sorteio acontece AQUI, no banco, quando o pedido da Loja da Live vira pago (qualquer gateway ou baixa manual).
-- Erro no sorteio nunca impede a baixa do pagamento (EXCEPTION -> só registra aviso).

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS live_extra_spins integer NOT NULL DEFAULT 0;
DO $$ BEGIN
  ALTER TABLE public.products ADD CONSTRAINT products_live_extra_spins_range CHECK (live_extra_spins BETWEEN 0 AND 50);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


CREATE TABLE IF NOT EXISTS public.live_roulette_prizes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  weight integer NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 1000),
  quantity integer CHECK (quantity IS NULL OR quantity >= 0),   -- null = sem limite
  awarded_count integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_roulette_prizes_tenant_idx ON public.live_roulette_prizes (tenant_id, sort);
ALTER TABLE public.live_roulette_prizes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Tenant manage live_roulette_prizes" ON public.live_roulette_prizes;
CREATE POLICY "Tenant manage live_roulette_prizes" ON public.live_roulette_prizes
  FOR ALL TO authenticated
  USING (tenant_id = get_current_tenant_id() OR is_super_admin())
  WITH CHECK (tenant_id = get_current_tenant_id() OR is_super_admin());
DROP POLICY IF EXISTS "Service role live_roulette_prizes" ON public.live_roulette_prizes;
CREATE POLICY "Service role live_roulette_prizes" ON public.live_roulette_prizes
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.live_roulette_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  order_id bigint NOT NULL,
  spin_index integer NOT NULL,
  prize_id uuid REFERENCES public.live_roulette_prizes(id) ON DELETE SET NULL,
  prize_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, spin_index)
);
CREATE INDEX IF NOT EXISTS live_roulette_results_tenant_idx ON public.live_roulette_results (tenant_id, created_at DESC);
ALTER TABLE public.live_roulette_results ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Tenant read live_roulette_results" ON public.live_roulette_results;
CREATE POLICY "Tenant read live_roulette_results" ON public.live_roulette_results
  FOR SELECT TO authenticated
  USING (tenant_id = get_current_tenant_id() OR is_super_admin());
DROP POLICY IF EXISTS "Service role live_roulette_results" ON public.live_roulette_results;
CREATE POLICY "Service role live_roulette_results" ON public.live_roulette_results
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.live_roulette_prizes TO authenticated;
GRANT SELECT ON public.live_roulette_results TO authenticated;
GRANT ALL ON public.live_roulette_prizes, public.live_roulette_results TO service_role;

-- Quantos giros um pedido vale (mesma regra de src/lib/live-roulette.ts).
CREATE OR REPLACE FUNCTION public.live_roulette_spins_for_order(p_order_id bigint)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_order record;
  v_cfg jsonb;
  v_mode text;
  v_step numeric;
  v_max integer;
  v_base numeric;
  v_extra integer;
  v_spins integer := 0;
BEGIN
  SELECT id, tenant_id, cart_id, coupon_discount INTO v_order FROM orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT features -> 'roleta' INTO v_cfg FROM live_shop_settings WHERE tenant_id = v_order.tenant_id;
  IF v_cfg IS NULL OR COALESCE((v_cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;

  v_mode := COALESCE(v_cfg ->> 'mode', 'per_order');
  v_step := NULLIF(v_cfg ->> 'step', '')::numeric;
  v_max := COALESCE(floor(NULLIF(v_cfg ->> 'max', '')::numeric)::integer, 0);

  SELECT COALESCE(SUM(ci.unit_price * ci.qty), 0),
         COALESCE(SUM(ci.qty * GREATEST(COALESCE(NULLIF(p.live_extra_spins, 0), pp.live_extra_spins, 0), 0)), 0)
    INTO v_base, v_extra
    FROM cart_items ci
    LEFT JOIN products p ON p.id = ci.product_id
    LEFT JOIN products pp ON pp.id = p.parent_product_id
   WHERE ci.cart_id = v_order.cart_id;
  v_base := GREATEST(v_base - COALESCE(v_order.coupon_discount, 0), 0);

  IF v_base <= 0 THEN RETURN 0; END IF;
  IF v_mode = 'per_value' THEN
    IF v_step IS NULL OR v_step <= 0 THEN RETURN 0; END IF;
    v_spins := floor(v_base / v_step)::integer;
  ELSE
    v_spins := 1;
  END IF;
  v_spins := v_spins + v_extra;
  IF v_max > 0 THEN v_spins := LEAST(v_spins, v_max); END IF;
  RETURN LEAST(GREATEST(v_spins, 0), 100);
END;
$$;
REVOKE ALL ON FUNCTION public.live_roulette_spins_for_order(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_roulette_spins_for_order(bigint) TO service_role;

-- Sorteia os giros do pedido (idempotente: só completa os giros que faltam).
CREATE OR REPLACE FUNCTION public.live_roulette_draw(p_order_id bigint)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tenant uuid;
  v_spins integer;
  v_done integer;
  v_total integer;
  v_pick integer;
  v_prize record;
  i integer;
BEGIN
  SELECT tenant_id INTO v_tenant FROM orders WHERE id = p_order_id AND source = 'live_shop';
  IF NOT FOUND THEN RETURN 0; END IF;
  -- trava o pedido para dois pagamentos simultâneos não sortearem em dobro
  PERFORM 1 FROM orders WHERE id = p_order_id FOR UPDATE;

  v_spins := public.live_roulette_spins_for_order(p_order_id);
  SELECT count(*) INTO v_done FROM live_roulette_results WHERE order_id = p_order_id;

  FOR i IN (v_done + 1)..v_spins LOOP
    -- prêmios ativos com estoque, travados para o estoque não estourar
    SELECT COALESCE(SUM(weight), 0) INTO v_total FROM (
      SELECT weight FROM live_roulette_prizes
       WHERE tenant_id = v_tenant AND is_active AND (quantity IS NULL OR awarded_count < quantity)
       FOR UPDATE
    ) s;
    EXIT WHEN v_total <= 0;
    v_pick := floor(random() * v_total)::integer;  -- 0 .. v_total-1
    SELECT id, name INTO v_prize FROM (
      SELECT id, name, SUM(weight) OVER (ORDER BY sort, created_at, id) AS acc
        FROM live_roulette_prizes
       WHERE tenant_id = v_tenant AND is_active AND (quantity IS NULL OR awarded_count < quantity)
    ) w WHERE w.acc > v_pick ORDER BY w.acc LIMIT 1;
    EXIT WHEN v_prize.id IS NULL;
    INSERT INTO live_roulette_results (tenant_id, order_id, spin_index, prize_id, prize_name)
    VALUES (v_tenant, p_order_id, i, v_prize.id, v_prize.name)
    ON CONFLICT (order_id, spin_index) DO NOTHING;
    UPDATE live_roulette_prizes SET awarded_count = awarded_count + 1, updated_at = now() WHERE id = v_prize.id;
  END LOOP;
  RETURN v_spins;
END;
$$;
REVOKE ALL ON FUNCTION public.live_roulette_draw(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_roulette_draw(bigint) TO service_role;

-- Gatilho: pedido da Loja da Live passou a pago -> sorteia. Nunca bloqueia a baixa.
CREATE OR REPLACE FUNCTION public.live_roulette_on_paid()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_old_lock text;
BEGIN
  IF NEW.source = 'live_shop' AND NEW.is_paid IS TRUE AND COALESCE(OLD.is_paid, false) IS FALSE
     AND COALESCE(NEW.is_cancelled, false) IS FALSE THEN
    -- Espera no máximo 2s pela trava dos prêmios: se outro sorteio segurar, desiste (vira aviso) em vez de
    -- arriscar estourar o tempo da baixa. A consulta da cliente (roulette_lookup) completa os giros depois.
    v_old_lock := current_setting('lock_timeout');
    PERFORM set_config('lock_timeout', '2s', true);
    BEGIN
      PERFORM public.live_roulette_draw(NEW.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[live_roulette] sorteio falhou no pedido %: %', NEW.id, SQLERRM;
    END;
    PERFORM set_config('lock_timeout', v_old_lock, true);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.live_roulette_on_paid() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_live_roulette_on_paid ON public.orders;
CREATE TRIGGER trg_live_roulette_on_paid
  AFTER UPDATE OF is_paid ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.live_roulette_on_paid();
