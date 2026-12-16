// Período de pedidos na tela de Etiquetas.
// "recentes": pedidos criados OU pagos nos últimos N dias (um pedido antigo pago agora também aparece).
// "tudo": todo o histórico de pedidos pagos, carregado em páginas para não esbarrar no limite de 1000 linhas.

export const DIAS_RECENTES = 10;
export const PAGINA_PEDIDOS = 1000;
export const LOTE_IN = 200;

/** Filtro .or() do PostgREST para "criado ou pago desde" a data informada (ISO). */
export function filtroRecentes(desdeISO: string): string {
  return `created_at.gte.${desdeISO},paid_at.gte.${desdeISO}`;
}

/** Divide uma lista em lotes (para .in() sem estourar o tamanho da URL). */
export function emLotes<T>(lista: T[], tamanho = LOTE_IN): T[][] {
  const unicos = Array.from(new Set(lista.filter((x) => x !== null && x !== undefined && x !== ('' as unknown as T))));
  const lotes: T[][] = [];
  for (let i = 0; i < unicos.length; i += tamanho) lotes.push(unicos.slice(i, i + tamanho));
  return lotes;
}

/** Busca todas as páginas de uma consulta paginada por range(). */
export async function buscarTodasPaginas<T>(
  pagina: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  tamanho = PAGINA_PEDIDOS,
  maxPaginas = 50,
): Promise<T[]> {
  const todos: T[] = [];
  for (let p = 0; p < maxPaginas; p++) {
    const de = p * tamanho;
    const { data, error } = await pagina(de, de + tamanho - 1);
    if (error) throw error;
    const linhas = data || [];
    todos.push(...linhas);
    if (linhas.length < tamanho) break;
  }
  return todos;
}
