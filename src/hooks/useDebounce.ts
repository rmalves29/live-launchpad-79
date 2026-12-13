/**
 * Hook useDebounce: devolve o valor só depois que ele ficou parado por `delay` ms (padrão 300).
 * Usado em campos de busca (ex.: telas de Produtos, Clientes, Pedidos) para não consultar o banco a cada tecla.
 */
import { useState, useEffect } from 'react';

export function useDebounce<T>(value: T, delay: number = 300): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedValue(value);
    }, delay);

    return () => {
      clearTimeout(timer);
    };
  }, [value, delay]);

  return debouncedValue;
}
