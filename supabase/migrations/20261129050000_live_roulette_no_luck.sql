-- Loja da Live: roleta. Quando os prêmios esgotam (ou não há prêmio ativo), o giro não some mais:
-- grava "Não foi dessa vez" (prize_id nulo). Assim o número de resultados sempre bate com o de giros.
-- Pedidos já sorteados não mudam (a função só completa os giros que faltam).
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
  v_pid uuid;
  v_pname text;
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
    v_pid := NULL;
    v_pname := NULL;
    IF v_total > 0 THEN
      v_pick := floor(random() * v_total)::integer;  -- 0 .. v_total-1
      SELECT id, name INTO v_pid, v_pname FROM (
        SELECT id, name, SUM(weight) OVER (ORDER BY sort, created_at, id) AS acc
          FROM live_roulette_prizes
         WHERE tenant_id = v_tenant AND is_active AND (quantity IS NULL OR awarded_count < quantity)
      ) w WHERE w.acc > v_pick ORDER BY w.acc LIMIT 1;
    END IF;
    IF v_pid IS NULL THEN
      -- prêmios esgotados (ou nenhum cadastrado): o giro continua e grava "Não foi dessa vez"
      INSERT INTO live_roulette_results (tenant_id, order_id, spin_index, prize_id, prize_name)
      VALUES (v_tenant, p_order_id, i, NULL, 'Não foi dessa vez')
      ON CONFLICT (order_id, spin_index) DO NOTHING;
    ELSE
      INSERT INTO live_roulette_results (tenant_id, order_id, spin_index, prize_id, prize_name)
      VALUES (v_tenant, p_order_id, i, v_pid, v_pname)
      ON CONFLICT (order_id, spin_index) DO NOTHING;
      UPDATE live_roulette_prizes SET awarded_count = awarded_count + 1, updated_at = now() WHERE id = v_pid;
    END IF;
  END LOOP;
  RETURN v_spins;
END;
$$;
REVOKE ALL ON FUNCTION public.live_roulette_draw(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_roulette_draw(bigint) TO service_role;
