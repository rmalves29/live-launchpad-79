/**
 * Arquivo: correios-labels-download.ts
 * Quem usa: tela de Etiquetas (src/pages/etiquetas/Index.tsx) e CorreiosCWSLabels (integração Correios).
 * Chama a Edge Function correios-labels (via função "invoke" recebida) e baixa o PDF no navegador.
 * Também lembra no localStorage o formato escolhido (A4 ou Zebra).
 */
/**
 * Baixa etiquetas dos Correios (um PDF por lote de até 30 pedidos) usando a ação get_labels_batch da função correios-labels.
 * Se os Correios ainda estiverem gerando, continua com os MESMOS recibos enquanto houver avanço, em vez de pedir etiqueta nova.
 */
/** Resposta padrão de supabase.functions.invoke (data ou error). */
export interface InvokeResult {
  data: any;
  error: any;
}
/** Função que chama o servidor (normalmente supabase.functions.invoke('correios-labels', ...)). */
export type InvokeFn = (body: Record<string, unknown>) => Promise<InvokeResult>;

/** a4 = folha A4 (layout padrão dos Correios); zebra = etiqueta térmica 100 x 150 mm */
export type FormatoEtiqueta = 'a4' | 'zebra';

/** Chave do localStorage onde fica o formato de etiqueta escolhido. */
const CHAVE_FORMATO = 'cartzy_formato_etiqueta_correios';

/** Lê o formato salvo (A4 por padrão). */
export function lerFormatoSalvo(): FormatoEtiqueta {
  try {
    return localStorage.getItem(CHAVE_FORMATO) === 'zebra' ? 'zebra' : 'a4';
  } catch {
    return 'a4';
  }
}

/** Guarda o formato escolhido para a próxima vez. */
export function salvarFormato(f: FormatoEtiqueta) {
  try {
    localStorage.setItem(CHAVE_FORMATO, f);
  } catch {
    /* sem armazenamento: só não lembra a escolha */
  }
}

/** Limites das tentativas: no máximo 25 rodadas por lote; desiste após 3 rodadas seguidas sem etiqueta nova. */
export const MAX_RODADAS = 25;
export const RODADAS_SEM_AVANCO = 3;

/**
 * Baixa as etiquetas dos pedidos em lotes de 30, um PDF por lote.
 * Recebe: função invoke, loja, ids dos pedidos, avisos de progresso/pedidos já postados e o formato.
 * Devolve: quantas etiquetas foram baixadas. Lança erro com mensagem amigável se não conseguir.
 */
export async function baixarEtiquetasCorreios(
  invoke: InvokeFn,
  tenantId: string,
  orderIds: number[],
  onAguardando?: (prontas: number, total: number) => void,
  formato: FormatoEtiqueta = 'a4',
  /** pedidos que já foram postados nos Correios: ficam fora do PDF (os Correios não imprimem mais) */
  onJaPostados?: (pedidos: number[]) => void,
): Promise<number> {
  let baixadas = 0;
  const jaPostados: number[] = [];
  // ===== Seção: um lote de até 30 pedidos por vez =====
  for (let i = 0; i < orderIds.length; i += 30) {
    const lote = orderIds.slice(i, i + 30);
    let recibos: Record<string, string> | undefined;
    // Etiquetas já entregues em rodadas anteriores: o servidor não pede de novo aos Correios.
    const pdfs: Record<string, string> = {};
    let postados: string[] = [];
    let data: any = null;
    let error: any = null;
    // Os Correios geram uma etiqueta por vez: continua enquanto houver avanço.
    // Para depois de 3 rodadas seguidas sem nenhuma etiqueta nova (ou no máximo 25 rodadas).
    let melhor = -1;
    let semAvanco = 0;
    for (let rodada = 1; rodada <= MAX_RODADAS; rodada++) {
      // Pede o lote ao servidor, reenviando recibos/PDFs/postados já conhecidos
      ({ data, error } = await invoke({
        action: 'get_labels_batch',
        order_ids: lote,
        formato,
        tenant_id: tenantId,
        ...(recibos ? { recibos } : {}),
        ...(Object.keys(pdfs).length ? { pdfs } : {}),
        ...(postados.length ? { postados } : {}),
      }));
      // Terminou (sucesso ou erro): sai do laço; se ainda está gerando, guarda o que já veio
      if (error || !data?.pending || !data?.recibos) break;
      recibos = data.recibos;
      if (data.pdfs && typeof data.pdfs === 'object') Object.assign(pdfs, data.pdfs);
      if (Array.isArray(data.postados)) postados = data.postados;
      // Conta quantas já estão prontas para saber se houve avanço
      const prontas = Math.max(typeof data.prontas === 'number' ? data.prontas : 0, Object.keys(pdfs).length) + postados.length;
      if (prontas > melhor) {
        melhor = prontas;
        semAvanco = 0;
      } else if (++semAvanco >= RODADAS_SEM_AVANCO) break;
      if (rodada < MAX_RODADAS) onAguardando?.(baixadas + prontas, orderIds.length);
    }
    // ===== Seção: tratamento do resultado do lote =====
    if (error) throw new Error(data?.error || error.message || 'Erro ao baixar etiquetas');
    if (data?.pending) throw new Error('Os Correios ainda não terminaram de gerar as etiquetas. Tente de novo em alguns minutos.');
    if (!data?.success) throw new Error(data?.error || 'Erro ao baixar etiquetas');
    if (Array.isArray(data.pedidos_postados)) jaPostados.push(...data.pedidos_postados);
    if (!data.labelPdfBase64) {
      if (Array.isArray(data.pedidos_postados) && data.pedidos_postados.length) continue; // lote todo já postado
      throw new Error('Erro ao baixar etiquetas');
    }
    // Converte o PDF (base64) em arquivo e dispara o download no navegador
    const bytes = Uint8Array.from(atob(data.labelPdfBase64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `etiquetas-e-declaracoes-correios-${formato}-${new Date().toISOString().slice(0, 10)}${orderIds.length > 30 ? `-${Math.floor(i / 30) + 1}` : ''}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    baixadas += typeof data.total === 'number' ? data.total : lote.length;
  }
  // Nenhuma etiqueta baixada porque todos já foram postados: erro explicando quais pedidos
  if (!baixadas && jaPostados.length) {
    throw new Error(`${jaPostados.length === 1 ? 'Este pedido já foi postado' : 'Estes pedidos já foram postados'} nos Correios, e os Correios não imprimem mais a etiqueta depois da postagem: ${jaPostados.map((n) => `#${n}`).join(', ')}.`);
  }
  if (jaPostados.length) onJaPostados?.(jaPostados);
  return baixadas;
}
