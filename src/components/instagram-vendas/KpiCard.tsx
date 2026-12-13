import type { ReactNode } from 'react';
import { type LucideIcon } from 'lucide-react';
import { Card } from '@/components/ui/card';

const COLORS = {
  blue: 'bg-blue-100 text-blue-600 dark:bg-blue-950 dark:text-blue-400',
  amber: 'bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-400',
  green: 'bg-green-100 text-green-600 dark:bg-green-950 dark:text-green-400',
  red: 'bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-400',
  purple: 'bg-purple-100 text-purple-600 dark:bg-purple-950 dark:text-purple-400',
  gray: 'bg-muted text-muted-foreground',
};

/** Cartões que se ajustam à largura sem cortar o valor. */
export function KpiGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{children}</div>;
}

export function KpiCard({ label, value, icon: Icon, color, hint }: { label: string; value: string | number; icon: LucideIcon; color: keyof typeof COLORS; hint?: string }) {
  return (
    <Card className="p-3 sm:p-4">
      <div className="flex items-center gap-2">
        <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${COLORS[color]}`}><Icon className="h-4 w-4" aria-hidden /></div>
        <div className="text-sm leading-tight text-muted-foreground">{label}</div>
      </div>
      <div className="mt-2 text-xl sm:text-2xl font-bold leading-tight tabular-nums break-words">{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </Card>
  );
}
