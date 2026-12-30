-- A leitura rápida da Olist (olist-stock-delta) foi desligada no mesmo dia: o filtro dataAlteracao do GET /estoque
-- só devolve produtos cujo CADASTRO mudou; alteração só de estoque não entra (teste na Roanne em 28/12/2026).
-- As colunas delta_* ficam (não atrapalham) até decidirmos o próximo caminho.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'erp-stock-olist-delta') then
    perform cron.unschedule('erp-stock-olist-delta');
  end if;
end $$;
