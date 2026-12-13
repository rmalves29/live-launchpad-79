// Endereço de volta do pagamento: TODO gateway (atual ou novo) manda a cliente para /pagamento/retorno com estes
// parâmetros. A página de retorno só mostra a situação — quem confirma o pagamento é o aviso (webhook) do gateway.
//   status  success | failure | pending
//   tenant  slug da loja (para voltar à vitrine certa)
//   live=1  pedido da Loja da Live (a volta leva à vitrine da live / roleta)
//   order   id do pedido do Cartzy (só o número; a consulta da roleta ainda exige o celular da compra)
// Quem usa: Edge Functions create-payment e create-infinitepay-payment (montam a URL de volta enviada ao gateway).

/** Situação do pagamento mostrada na página de retorno. */
export type ReturnStatus = "success" | "failure" | "pending";

/** Monta a URL de volta: endereço do app + /pagamento/retorno + parâmetros (situação, loja, live, pedido e extras). */
export function paymentReturnUrl(
  appBaseUrl: string,
  opts: { status: ReturnStatus; tenantSlug?: string | null; live?: boolean; orderId?: number | string | null; extra?: Record<string, string> },
): string {
  const q = new URLSearchParams({ status: opts.status });
  if (opts.tenantSlug) q.set("tenant", String(opts.tenantSlug));
  if (opts.live) q.set("live", "1");
  if (opts.orderId != null && String(opts.orderId).trim()) q.set("order", String(opts.orderId).replace(/\D/g, "").slice(0, 20));
  for (const [k, v] of Object.entries(opts.extra || {})) q.set(k, v);
  return `${String(appBaseUrl).replace(/\/+$/, "")}/pagamento/retorno?${q.toString()}`;
}
