// Olist ERP (Tiny, API v3): regras puras de estoque (sem rede e sem dependências), para testar e reaproveitar.
// deno-lint-ignore-file no-explicit-any

/** Saldo disponível somado nos depósitos escolhidos (o principal + os extras, ex. multiempresas).
 *  "disponivel" já desconta o reservado; sem ele, usa "saldo". Nenhum dos depósitos na resposta = null. */
export function depositSaldo(depositos: unknown, ids: number[]): number | null {
  const want = new Set(ids.map(Number).filter((n) => n > 0));
  let found = false, total = 0;
  for (const d of Array.isArray(depositos) ? depositos : []) {
    if (!want.has(Number((d as any)?.id))) continue;
    found = true;
    const v = Number((d as any)?.disponivel ?? (d as any)?.saldo);
    if (Number.isFinite(v)) total += v;
  }
  return found ? Math.max(0, Math.floor(total)) : null;
}

/** Estoque de um item de GET /estoque. Com multiempresas ligado, vale o disponível total do produto
 *  (a Olist soma as empresas do grupo quando "Considerar estoque para API" = todas as empresas);
 *  se o multiempresas vier zerado ou ausente, cai no(s) depósito(s) escolhido(s). */
export function olistItemSaldo(item: any, ids: number[], useMulti: boolean): number | null {
  if (useMulti) {
    const v = Number(item?.disponivel ?? item?.saldo);
    if (Number.isFinite(v) && v > 0) return Math.floor(v);
  }
  return depositSaldo(item?.depositos, ids);
}

/** Depósitos que contam no estoque: o principal + os extras marcados na integração, sem repetir. */
export function stockDepositIds(main: unknown, extras: unknown): number[] {
  const out = [Number(main) || 0, ...(Array.isArray(extras) ? extras.map(Number) : [])].filter((n) => n > 0);
  return [...new Set(out)];
}

// ---------- conferência rápida (GET /estoque em páginas, a cada minuto) ----------
/** Próximo ponto da volta pelo estoque da Olist: avança o que foi lido; página incompleta = fim da lista, volta ao início. */
export function olistSweepStep(offset: number, got: number, pageSize = 100): { next: number; wrapped: boolean } {
  const o = Math.max(0, Math.floor(Number(offset) || 0));
  if (got < pageSize) return { next: 0, wrapped: true };
  return { next: o + got, wrapped: false };
}
