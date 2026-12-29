import { Skeleton } from '@/components/ui/skeleton';
import { TableCell, TableRow } from '@/components/ui/table';

/** Esqueleto de lista: mostra o formato das linhas enquanto os dados chegam, no lugar do ícone girando. */
export function ListSkeleton({ rows = 6, label = 'Carregando' }: { rows?: number; label?: string }) {
  return (
    <div className="space-y-3 py-3" role="status" aria-label={label}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-3">
          <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
          <Skeleton className="hidden h-8 w-20 sm:block" />
        </div>
      ))}
    </div>
  );
}

/** Mesma ideia, para dentro de um <TableBody>. */
export function TableSkeletonRows({ rows = 8, colSpan }: { rows?: number; colSpan: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <TableRow key={i}>
          <TableCell colSpan={colSpan} className="py-3">
            <div className="flex items-center gap-4">
              <Skeleton className="h-4 w-12" />
              <Skeleton className="h-4 w-1/4" />
              <Skeleton className="h-4 w-1/6" />
              <Skeleton className="ml-auto h-4 w-20" />
            </div>
          </TableCell>
        </TableRow>
      ))}
    </>
  );
}
