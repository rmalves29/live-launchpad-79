// Regras puras do envio do link da sacola (Vendas pelo Instagram), com teste em sale-bag-send_test.ts.

/**
 * Assinatura do conteúdo do pedido para o link automático: os PRODUTOS que estão nele.
 * Link e WhatsApp só saem de novo quando entra produto novo (mais unidades do mesmo produto não reenviam).
 */
export function bagSignature(items: Array<{ product_id?: number | null; product_name?: string | null }>): string {
  return [...new Set(items.map((i) => String(i.product_id ?? i.product_name ?? '')))].sort().join(';');
}

/** Resposta do zapi-send-message: 'sent' | 'failed' (falha clara, pode tentar de novo) | 'unknown' (tempo esgotado: conta como enviado). */
export function classifyWhatsAppResult(r: { ok: boolean; status: number; body: string } | null): 'sent' | 'failed' | 'unknown' {
  if (!r) return 'unknown'; // estourou o tempo / caiu a conexão: a mensagem pode ter saído
  if (r.ok) return 'sent';
  if ([502, 503, 504, 520, 522, 524, 546].includes(r.status)) return 'unknown';
  let j: any = null;
  try { j = JSON.parse(r.body); } catch { return 'unknown'; }
  return j && (j.sent === false || j.error) ? 'failed' : 'unknown';
}
