import { AlertCircle } from 'lucide-react';

/** Aviso embaixo do campo que está errado. Sem mensagem, não mostra nada. */
export function FieldError({ id, message }: { id?: string; message?: string | false | null }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1 flex items-center gap-1 text-xs font-medium text-destructive">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
      {message}
    </p>
  );
}

/** Classe para a borda vermelha do campo com erro. */
export const fieldErrorClass = 'border-destructive focus-visible:ring-destructive';
