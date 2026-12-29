import { useEffect, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

// Confirmação com a janela do sistema, no lugar da caixinha do navegador (window.confirm).
// Uso: if (!await confirmar('Excluir este item?')) return;
// O <ConfirmarHost /> fica montado uma vez no App.

export interface ConfirmarOpcoes {
  titulo?: string;
  confirmar?: string;
  cancelar?: string;
  /** Botão vermelho. Sem informar, fica vermelho quando o texto fala em excluir, remover, cancelar ou desconectar. */
  perigoso?: boolean;
}

type Pedido = { texto: string; opcoes: ConfirmarOpcoes; resolve: (ok: boolean) => void };

let abrir: ((p: Pedido) => void) | null = null;

export function confirmar(texto: string, opcoes: ConfirmarOpcoes = {}): Promise<boolean> {
  return new Promise((resolve) => {
    // Sem o host montado (não deveria acontecer), cai na caixinha do navegador para nunca agir sem perguntar
    if (!abrir) return resolve(window.confirm(texto));
    abrir({ texto, opcoes, resolve });
  });
}

const PERIGOSO = /\b(exclu|remov|cancel|desconect|apag|delet|tirar)/i;

export function ConfirmarHost() {
  const [pedido, setPedido] = useState<Pedido | null>(null);

  useEffect(() => {
    abrir = (p) =>
      setPedido((atual) => {
        atual?.resolve(false); // um pedido novo por cima de outro aberto: o anterior vale como "não"
        return p;
      });
    return () => {
      abrir = null;
    };
  }, []);

  const responder = (ok: boolean) => {
    pedido?.resolve(ok);
    setPedido(null);
  };

  const perigoso = pedido ? pedido.opcoes.perigoso ?? PERIGOSO.test(pedido.texto) : false;

  return (
    <AlertDialog open={!!pedido} onOpenChange={(open) => { if (!open) responder(false); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{pedido?.opcoes.titulo || 'Confirmar'}</AlertDialogTitle>
          <AlertDialogDescription className="max-h-[60vh] overflow-y-auto whitespace-pre-line text-base">{pedido?.texto}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={(e) => { e.preventDefault(); responder(false); }}>
            {pedido?.opcoes.cancelar || 'Voltar'}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => { e.preventDefault(); responder(true); }}
            className={perigoso ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : ''}
          >
            {pedido?.opcoes.confirmar || 'Confirmar'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
