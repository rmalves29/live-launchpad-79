import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Lê ?busca=... do endereço (vem da busca geral do topo) e aplica no campo de busca da tela.
 * Roda de novo quando o termo muda, mesmo com a tela já aberta.
 */
export function useBuscaParam(apply: (termo: string) => void) {
  const [params] = useSearchParams();
  const busca = params.get('busca');
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    if (busca) applyRef.current(busca);
  }, [busca]);
}
