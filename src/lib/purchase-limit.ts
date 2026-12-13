// Limite de compra por cliente (cópia de supabase/functions/_shared/purchase-limit.ts para o front).
// O banco recusa o item com a mensagem "LIMITE_POR_CLIENTE|max|scope|restante|codigo|nome"
// (trigger enforce_purchase_limits). Aqui se lê esse erro e se monta o aviso para a cliente.
// Quem usa: telas de pedido manual e de lançar pedidos da live (src/pages/pedidos/Manual.tsx e Live.tsx).

/** Dados do limite atingido: máximo, tipo (por produto ou somado na promoção), quanto ainda cabe, código e nome. */
export interface PurchaseLimitHit {
  max: number;
  scope: "per_product" | "combined";
  remaining: number;
  code: string;
  name: string;
}

/** Lê o erro do banco; devolve os dados do limite ou null se o erro não for de limite de compra. */
export function parsePurchaseLimitError(err: unknown): PurchaseLimitHit | null {
  const msg = String((err as any)?.message ?? err ?? "");
  const i = msg.indexOf("LIMITE_POR_CLIENTE|");
  if (i < 0) return null;
  const [, max, scope, remaining, code, ...name] = msg.slice(i).split("|");
  return {
    max: Number(max) || 0,
    scope: scope === "combined" ? "combined" : "per_product",
    remaining: Number(remaining) || 0,
    code: code || "",
    name: name.join("|") || "",
  };
}

/** Monta a mensagem amigável (estilo WhatsApp, com *negrito*) explicando o limite à cliente. */
export function purchaseLimitCustomerMessage(hit: PurchaseLimitHit): string {
  const un = (n: number) => `${n} unidade${n === 1 ? "" : "s"}`;
  const produto = hit.name ? `*${hit.name}*${hit.code ? ` (${hit.code})` : ""}` : hit.code ? `*${hit.code}*` : "este produto";
  const regra = hit.scope === "combined"
    ? `Os produtos desta promoção, como o ${produto}, têm limite de *${un(hit.max)} no total por cliente*.`
    : `O produto ${produto} tem limite de *${un(hit.max)} por cliente* nesta promoção.`;
  const final = hit.remaining > 0
    ? `Você ainda pode pedir mais *${un(hit.remaining)}*. 😉`
    : `Você já atingiu esse limite, então não consegui adicionar mais ao seu pedido. 😉`;
  return `Oi! 💛 ${regra}\n\n${final}`;
}
