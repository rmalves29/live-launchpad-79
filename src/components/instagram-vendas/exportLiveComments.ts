// Exporta TODOS os comentários de uma live (inclusive os sem código) para CSV do Excel (UTF-8 com BOM, separador ;).
import { supabase } from '@/integrations/supabase/client';
import { downloadCsv } from './data';
import { spDay } from './liveOrders';

const db = supabase as any;

const STATUS_PT: Record<string, string> = {
  added: 'Adicionado', processed: 'Adicionado', order_created: 'Adicionado', cart_added: 'Adicionado',
  repeat_added: 'Repetido', duplicate: 'Repetido',
  out_of_stock: 'Esgotado', not_found: 'Não encontrado', paused: 'Pausado (não lançado)', ignored: 'Ignorado', blocked: 'Bloqueada',
  no_code: 'Sem código', not_for_live: 'Não é da live', not_on_screen: 'Fora do produto em tela', not_for_sale: 'Não está à venda',
};

export const commentStatusPt = (status: string | null, code: string | null) =>
  status ? STATUS_PT[status] || status : code ? 'Adicionado' : 'Sem código';

const spDateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
}).replace(',', ''); // "13/12/2026 14:20:16": o Excel reconhece como data

// Excel trata como fórmula o texto que começa com = + - @: o @ fica no título da coluna e o comentário ganha um ' na frente.
const safeText = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

/** Busca todos os comentários da live (paginado, passa de 1000) e baixa o CSV. Devolve quantas linhas saíram. */
export async function exportLiveComments(tenantId: string, mediaId: string): Promise<number> {
  const rows: any[] = [];
  for (let page = 0; page < 200; page++) {
    let q = db.from('instagram_live_comments')
      .select('id, created_at, username, comment_text, product_code, comment_status, matched_qty, order_id')
      .eq('tenant_id', tenantId).eq('is_live', true);
    q = mediaId === 'sem-id' ? q.is('media_id', null) : q.eq('media_id', mediaId);
    const { data, error } = await q.order('created_at', { ascending: true }).order('id').range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  const first = rows[0]?.created_at || new Date().toISOString();
  downloadCsv(`comentarios-live-${spDay(first)}.csv`, [
    ['Data/hora', '@ da cliente', 'Comentário', 'Código do produto', 'Situação', 'Quantidade', 'Pedido'],
    ...rows.map((c) => [
      spDateTime(c.created_at),
      String(c.username || '').replace(/^@+/, ''),
      safeText(String(c.comment_text || '').replace(/\r?\n/g, ' ')),
      c.product_code || '',
      commentStatusPt(c.comment_status, c.product_code),
      c.product_code ? c.matched_qty || 1 : '',
      c.order_id ?? '',
    ]),
  ]);
  return rows.length;
}
