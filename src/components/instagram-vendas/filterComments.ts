import type { CommentRow } from './data';

const norm = (v: string | null | undefined) =>
  String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/**
 * Busca da janela de comentários da live: pelo @ da cliente, pelo código do produto
 * (com ou sem o "C": "46901" acha C46901), pelo nº do pedido ou por qualquer trecho do texto.
 */
export function filterComments(comments: CommentRow[], query: string): CommentRow[] {
  const q = norm(query).replace(/^@/, '').replace(/^#/, '');
  if (!q) return comments;
  const digits = q.replace(/\D/g, '');
  return comments.filter((c) => {
    if (norm(c.username).includes(q)) return true;
    if (norm(c.comment_text).includes(q)) return true;
    const code = norm(c.product_code);
    if (code && (code.includes(q) || (digits.length >= 3 && code.replace(/\D/g, '').includes(digits)))) return true;
    if (c.order_id && digits && String(c.order_id) === digits) return true;
    return false;
  });
}
