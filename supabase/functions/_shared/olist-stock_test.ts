// Teste (Deno) da regra de estoque da Olist (_shared/olist-map.ts): qual saldo vale com e sem multiempresas.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { olistItemSaldo } from "./olist-map.ts";

const item = { disponivel: 10, saldo: 10, depositos: [{ id: 1, disponivel: 554 }] };
Deno.test("multiempresas ligado usa o disponível multiempresa", () => assertEquals(olistItemSaldo(item, [1], true), 10));
Deno.test("multiempresas zerado cai no depósito escolhido", () => assertEquals(olistItemSaldo({ ...item, disponivel: 0, saldo: 0 }, [1], true), 554));
Deno.test("multiempresas desligado usa o depósito escolhido", () => assertEquals(olistItemSaldo(item, [1], false), 554));
