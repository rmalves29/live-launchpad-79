/**
 * InstagramCommentsBoundary — "proteção" (error boundary do React) em volta da lista de comentários do Instagram.
 * Usado por: InstagramLiveComments.tsx.
 * Se algo quebrar ao desenhar os comentários, mostra uma caixa de erro com o botão "Tentar de novo"
 * em vez de deixar a página inteira em branco.
 */
import { Component, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';

/** Propriedades: o conteúdo protegido (children). */
interface Props { children: ReactNode }
/** Estado: o erro capturado (null = tudo certo). */
interface State { error: Error | null }

// Evita que um erro de renderização na lista de comentários derrube a página inteira (tela branca).
export default class InstagramCommentsBoundary extends Component<Props, State> {
  state: State = { error: null };

  /** Chamado pelo React quando um filho dá erro: guarda o erro para mostrar a caixa. */
  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  /** Registra o erro no console do navegador. */
  componentDidCatch(error: Error) {
    console.error('[InstagramComments] erro de renderização:', error);
  }

  /** Sem erro: mostra os filhos. Com erro: mostra a mensagem e o botão que limpa o erro e tenta desenhar de novo. */
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
        <p className="font-medium text-foreground">Não foi possível exibir os comentários.</p>
        <p className="mt-1 break-words text-xs text-muted-foreground">{this.state.error.message}</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={() => this.setState({ error: null })}>
          Tentar de novo
        </Button>
      </div>
    );
  }
}
