import { useCallback, useEffect, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { Loader2, PauseCircle, PlayCircle } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

const db = supabase as any;

/**
 * Interruptor "Lançar pedidos automaticamente" da live (por empresa).
 * Desligado = pausado: os comentários continuam chegando e sendo guardados (status "Pausado"),
 * mas não viram pedido/sacola e não sai link, DM nem WhatsApp. Religou → só os comentários novos lançam.
 * Fica em integration_instagram.orders_paused (Instagram) ou tiktok_live_settings.orders_paused (TikTok).
 */
export function LaunchPauseSwitch({ tenantId, channel = 'instagram', compact = false }: {
  tenantId: string;
  channel?: 'instagram' | 'tiktok';
  compact?: boolean;
}) {
  const table = channel === 'tiktok' ? 'tiktok_live_settings' : 'integration_instagram';
  const [paused, setPaused] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const { data } = await db.from(table).select('orders_paused').eq('tenant_id', tenantId).limit(1);
    setPaused(data && data.length ? !!data[0].orders_paused : null);
  }, [table, tenantId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15_000); // outra pessoa da equipe pode ter mudado
    return () => clearInterval(t);
  }, [load]);

  const toggle = async (launch: boolean) => {
    setSaving(true);
    const nextPaused = !launch;
    const { error } = await db.from(table)
      .update({ orders_paused: nextPaused, orders_paused_at: nextPaused ? new Date().toISOString() : null, updated_at: new Date().toISOString() })
      .eq('tenant_id', tenantId);
    setSaving(false);
    if (error) return toast.error(channel === 'tiktok' ? 'Só o administrador da empresa pode alterar' : 'Não foi possível alterar');
    setPaused(nextPaused);
    toast.success(nextPaused
      ? 'Lançamento pausado: os comentários continuam sendo lidos, mas não viram pedido'
      : 'Lançamento ligado: os comentários novos voltam a virar pedido');
  };

  if (paused === null) return null; // sem integração/configuração visível para este usuário

  return (
    <div
      className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${paused
        ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-600 dark:bg-amber-950/60 dark:text-amber-100'
        : 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-100'}`}
    >
      {paused ? <PauseCircle className="h-5 w-5 shrink-0" /> : <PlayCircle className="h-5 w-5 shrink-0" />}
      <div className="min-w-0">
        <div className="text-sm font-semibold leading-tight">
          {paused ? 'Lançamento PAUSADO' : 'Lançar pedidos automaticamente'}
        </div>
        {!compact && (
          <div className="text-xs opacity-80">
            {paused ? 'Comentários são lidos e guardados, sem pedido nem mensagem.' : 'Comentou o código, vira pedido na hora.'}
          </div>
        )}
      </div>
      {saving && <Loader2 className="h-4 w-4 animate-spin" />}
      <Switch
        checked={!paused}
        onCheckedChange={toggle}
        disabled={saving}
        aria-label="Lançar pedidos automaticamente"
        className="ml-auto"
      />
    </div>
  );
}
