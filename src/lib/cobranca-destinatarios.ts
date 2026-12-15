// Cobrança em massa (WhatsApp > Cobrança): quem entra na lista a partir dos pedidos.
// Regras puras, usadas pela tela src/pages/whatsapp/Cobranca.tsx e testadas em tests/cobranca-destinatarios.test.mjs.

export interface PedidoCobranca {
  id: number;
  cart_id?: number | null;
  payment_link?: string | null;
  customer_phone?: string | null;
  customer_name?: string | null;
  event_type?: string | null;
  event_date?: string | null;
  total_amount?: number | null;
  is_paid?: boolean | null;
  is_cancelled?: boolean | null;
  created_at?: string | null;
}

export interface EstadoPedido {
  id: number;
  is_paid?: boolean | null;
  is_cancelled?: boolean | null;
}

/**
 * Tipos de pedido que cada opção do filtro "Evento" cobre.
 * "Live" é uma coisa só: o lançamento pelo painel grava LIVE; a live comentada do Instagram
 * e a Loja da Live gravam INSTAGRAM_LIVE.
 */
export function tiposDoEvento(filtro: string): string[] | null {
  if (!filtro || filtro === 'all') return null;
  if (filtro === 'bazar') return ['BAZAR', 'MANUAL'];
  if (filtro === 'live') return ['LIVE', 'INSTAGRAM_LIVE'];
  return [filtro.toUpperCase()];
}

/** Pedido da live comentada ainda sem cadastro guarda o @ no lugar do telefone: não dá para mandar WhatsApp. */
export function temTelefone(phone: string | null | undefined): boolean {
  const p = (phone || '').trim();
  if (!p || p.startsWith('@')) return false;
  return p.replace(/\D/g, '').length >= 10;
}

/**
 * Monta a lista: tira cancelados e pedidos sem telefone, e deixa uma linha por cliente
 * (o pedido mais recente dela). `normalizar` deixa o telefone num formato único para comparar.
 */
export function montarDestinatarios<T extends PedidoCobranca>(
  pedidos: T[],
  normalizar: (phone: string) => string,
): { pedidos: T[]; semTelefone: number } {
  const ordenados = [...pedidos].sort((a, b) =>
    String(b.created_at || '').localeCompare(String(a.created_at || '')) || b.id - a.id);
  const vistos = new Set<string>();
  const semFone = new Set<string>();
  const out: T[] = [];
  for (const p of ordenados) {
    if (p.is_cancelled === true) continue;
    if (!temTelefone(p.customer_phone)) {
      semFone.add(String(p.customer_phone || '').trim().toLowerCase());
      continue;
    }
    const chave = normalizar(p.customer_phone as string) || (p.customer_phone as string);
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    out.push(p);
  }
  return { pedidos: out, semTelefone: semFone.size };
}

/**
 * Revalidação antes de disparar: com o estado atual dos pedidos, quem sai da lista.
 * Cancelado sai sempre; pago sai quando a lista é de pendentes (inclui quem pagou depois da live);
 * pedido que não existe mais também sai.
 */
export function revalidarDestinatarios<T extends { order_id?: number | null }>(
  lista: T[],
  estadoAtual: EstadoPedido[],
  filtroPagamento: string,
): { manter: T[]; pagos: number; cancelados: number } {
  const porId = new Map(estadoAtual.map((e) => [Number(e.id), e]));
  let pagos = 0;
  let cancelados = 0;
  const manter = lista.filter((c) => {
    if (!c.order_id) return true;
    const e = porId.get(Number(c.order_id));
    if (!e || e.is_cancelled === true) { cancelados++; return false; }
    if (filtroPagamento === 'unpaid' && e.is_paid === true) { pagos++; return false; }
    return true;
  });
  return { manter, pagos, cancelados };
}
