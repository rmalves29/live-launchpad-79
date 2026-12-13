/**
 * Hook useConfirmDialog: substitui o window.confirm por uma janela bonita (AlertDialog do shadcn).
 * Uso: `const { confirm, confirmDialogElement } = useConfirmDialog();` — coloque {confirmDialogElement} na tela
 * e faça `if (await confirm({ description: '...' })) { ... }`. Devolve true (confirmou) ou false (cancelou/fechou).
 * Usado em várias telas (ex.: CategoriasManagerDialog). Não acessa banco.
 */
import { useState, useCallback, useRef, useMemo } from 'react';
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

/** Textos e estilo da janela (variant 'destructive' deixa o botão de confirmar vermelho). */
interface ConfirmDialogOptions {
  title?: string;
  description: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'default' | 'destructive';
}

/** Hook que devolve a função confirm (retorna Promise<boolean>) e o elemento da janela para renderizar. */
export function useConfirmDialog() {
  const [isOpen, setIsOpen] = useState(false);
  const [options, setOptions] = useState<ConfirmDialogOptions>({ description: '' });
  // Guarda a função que resolve a Promise aberta e quem fechou a janela (para não resolver duas vezes)
  const resolveRef = useRef<((value: boolean) => void) | null>(null);
  const closeSourceRef = useRef<'confirm' | 'cancel' | null>(null);

  /** Fecha a janela e responde a Promise com true/false. */
  const resolveDialog = useCallback((value: boolean, source: 'confirm' | 'cancel') => {
    closeSourceRef.current = source;
    setIsOpen(false);
    resolveRef.current?.(value);
    resolveRef.current = null;
  }, []);

  /** Abre a janela com os textos pedidos e espera a resposta do usuário. */
  const confirm = useCallback((opts: ConfirmDialogOptions): Promise<boolean> => {
    setOptions(opts);
    setIsOpen(true);

    return new Promise((resolve) => {
      resolveRef.current = resolve;
    });
  }, []);

  const handleConfirm = useCallback(() => {
    resolveDialog(true, 'confirm');
  }, [resolveDialog]);

  const handleCancel = useCallback(() => {
    resolveDialog(false, 'cancel');
  }, [resolveDialog]);

  // Fechou por fora (Esc ou clique fora): conta como cancelar; se o fechamento veio dos botões, ignora
  const handleOpenChange = useCallback((open: boolean) => {
    if (open) {
      setIsOpen(true);
      return;
    }

    if (closeSourceRef.current) {
      closeSourceRef.current = null;
      return;
    }

    if (resolveRef.current) {
      resolveDialog(false, 'cancel');
    } else {
      setIsOpen(false);
    }
  }, [resolveDialog]);

  // A janela em si (memorizada para não recriar a cada render)
  const confirmDialogElement = useMemo(() => (
    <AlertDialog open={isOpen} onOpenChange={handleOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{options.title || 'Confirmar'}</AlertDialogTitle>
          <AlertDialogDescription className="text-base">
            {options.description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel
            onClick={(event) => {
              event.preventDefault();
              handleCancel();
            }}
          >
            {options.cancelText || 'Cancelar'}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault();
              handleConfirm();
            }}
            className={options.variant === 'destructive' ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : ''}
          >
            {options.confirmText || 'Confirmar'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ), [handleCancel, handleConfirm, handleOpenChange, isOpen, options]);

  return { confirm, confirmDialogElement };
}
