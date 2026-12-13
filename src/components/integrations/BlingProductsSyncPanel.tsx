/**
 * Painel para sincronização de produtos com Bling ERP
 * Exibe estatísticas e permite exportar produtos em lote
 */
/*
 * Usado por: BlingIntegration.tsx (aparece quando o módulo "Produtos" está ligado e o Bling está autorizado).
 * Edge Functions chamadas (com o token do usuário logado):
 *  - `bling-sync-products` action count_pending: totais (total / sincronizados / pendentes), a cada 30 s;
 *  - `bling-sync-products` action sync_all: exporta para o Bling os produtos ativos sem ID do Bling;
 *  - `bling-sync-products` action update_photos: manda as fotos do Cartzy para produtos já vinculados, em lotes de 40 (usa next_offset);
 *  - `bling-resync-original-stock`: reenvia ao Bling o estoque que cada produto tinha no cadastro (com prévia dry_run).
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { toast } from 'sonner';
import { 
  Package, 
  Upload, 
  Loader2, 
  CheckCircle2, 
  AlertTriangle,
  RefreshCw,
  ImageUp
} from 'lucide-react';

/** Propriedades: id da loja (tenant). */
interface BlingProductsSyncPanelProps {
  tenantId: string;
}

/** Contagem devolvida pela action count_pending. */
interface SyncCount {
  pending: number;
  synced: number;
  total: number;
}

/** Resposta da exportação (sync_all): totais e detalhe por produto (kind 'already_exists' = já existia no Bling). */
interface SyncResult {
  success: boolean;
  message: string;
  synced: number;
  errors: number;
  total: number;
  details?: Array<{
    product_id: string;
    product_name: string;
    success: boolean;
    kind?: string;
    bling_product_id?: number;
    error?: string;
  }>;
}

/** Cartão "Sincronização de Produtos": números, barra de progresso, exportar, enviar fotos e reenviar estoque original. */
export default function BlingProductsSyncPanel({ tenantId }: BlingProductsSyncPanelProps) {
  const queryClient = useQueryClient();
  const [syncProgress, setSyncProgress] = useState<number | null>(null);
  const [lastSyncResult, setLastSyncResult] = useState<SyncResult | null>(null);

  // Fetch product counts
  const { data: counts, isLoading: countsLoading, refetch: refetchCounts } = useQuery({
    queryKey: ['bling-products-count', tenantId],
    queryFn: async () => {
      const session = await supabase.auth.getSession();
      const response = await fetch(
        `https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/bling-sync-products`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.data.session?.access_token}`,
          },
          body: JSON.stringify({
            action: 'count_pending',
            tenant_id: tenantId,
          }),
        }
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Erro ao buscar contagem');
      }

      return await response.json() as SyncCount;
    },
    enabled: !!tenantId,
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  // Recebe dryRun: true = só prévia (nada muda no Bling); false = envia de verdade.
  // ATENÇÃO: o botão "Reenviar estoque" (dryRun false) grava no Bling direto, sem pedir confirmação.
  // Reenviar estoque original (quando o produto foi cadastrado) para o Bling
  const resyncStockMutation = useMutation({
    mutationFn: async (dryRun: boolean) => {
      const session = await supabase.auth.getSession();
      const response = await fetch(
        `https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/bling-resync-original-stock`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.data.session?.access_token}`,
          },
          body: JSON.stringify({ tenant_id: tenantId, dry_run: dryRun }),
        }
      );
      const data = await response.json();
      if (!data.success) throw new Error(data.error || 'Erro ao reenviar estoque');
      return data;
    },
    onSuccess: (data: any) => {
      if (data.dry_run) {
        toast.info(`Prévia: ${data.total} produto(s) — ok: ${data.ok}, falhas: ${data.fail}. Confira o console para detalhes.`);
      } else {
        toast.success(`Estoque original reenviado ao Bling — ok: ${data.ok}, falhas: ${data.fail}`);
      }
      console.log('[resync-original-stock]', data);
    },
    onError: (e: any) => toast.error(e.message || 'Erro ao reenviar estoque'),
  });

  // Enviar fotos do Cartzy para produtos já vinculados ao Bling (em lotes)
  const [fotosProgresso, setFotosProgresso] = useState<{ feitos: number; total: number } | null>(null);
  const photosMutation = useMutation({
    mutationFn: async () => {
      const session = await supabase.auth.getSession();
      let offset: number | null = 0;
      let enviadas = 0, jaTinham = 0, falhas = 0, total = 0;
      const erros: string[] = [];
      setFotosProgresso({ feitos: 0, total: 0 });
      // Repete a chamada enquanto a função devolver next_offset (null = acabou), somando os números de cada lote.
      while (offset !== null) {
        const response = await fetch(
          `https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/bling-sync-products`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${session.data.session?.access_token}`,
            },
            body: JSON.stringify({ action: 'update_photos', tenant_id: tenantId, offset, limit: 40 }),
          }
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Erro ao enviar fotos');
        enviadas += data.synced || 0;
        jaTinham += data.already || 0;
        falhas += data.errors || 0;
        total = data.total || 0;
        (data.details || []).filter((d: any) => !d.success).forEach((d: any) => erros.push(`${d.product_name}: ${d.error}`));
        setFotosProgresso({ feitos: data.processed || 0, total });
        offset = data.next_offset ?? null;
      }
      if (erros.length) console.warn('[bling-fotos] falhas', erros);
      return { enviadas, jaTinham, falhas, total };
    },
    onSuccess: (r) => {
      const msg = `Fotos no Bling: ${r.enviadas} enviada(s), ${r.jaTinham} já tinham, ${r.falhas} falha(s) de ${r.total}.`;
      r.falhas > 0 ? toast.warning(msg + ' Veja o console para os detalhes.') : toast.success(msg);
    },
    onError: (e: any) => toast.error(e.message || 'Erro ao enviar fotos'),
    onSettled: () => setTimeout(() => setFotosProgresso(null), 3000),
  });

  // Sync all products mutation
  const syncMutation = useMutation({
    mutationFn: async () => {
      setSyncProgress(0);
      setLastSyncResult(null);

      const session = await supabase.auth.getSession();
      const response = await fetch(
        `https://hxtbsieodbtzgcvvkeqx.supabase.co/functions/v1/bling-sync-products`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.data.session?.access_token}`,
          },
          body: JSON.stringify({
            action: 'sync_all',
            tenant_id: tenantId,
          }),
        }
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Erro ao sincronizar produtos');
      }

      return await response.json() as SyncResult;
    },
    onSuccess: (data) => {
      setSyncProgress(100);
      setLastSyncResult(data);
      queryClient.invalidateQueries({ queryKey: ['bling-products-count', tenantId] });
      
      if (data.synced > 0) {
        toast.success(`${data.synced} produto(s) exportado(s) para o Bling!`);
      } else if (data.errors > 0) {
        toast.warning(`Sincronização concluída com ${data.errors} erro(s)`);
      } else {
        toast.info('Nenhum produto pendente para sincronizar');
      }
    },
    onError: (error: any) => {
      setSyncProgress(null);
      console.error('Erro ao sincronizar produtos:', error);
      
      if (error.message?.includes('insufficient_scope') || error.message?.includes('permissão')) {
        toast.error('Token do Bling sem permissão para Produtos. Verifique os escopos do aplicativo no Bling e autorize novamente.');
      } else {
        toast.error(error.message || 'Erro ao sincronizar produtos');
      }
    },
    onSettled: () => {
      setTimeout(() => setSyncProgress(null), 2000);
    },
  });

  // Números para os quadros e para a barra de "Progresso de exportação".
  const pendingCount = counts?.pending || 0;
  const syncedCount = counts?.synced || 0;
  const totalCount = counts?.total || 0;
  const syncPercentage = totalCount > 0 ? Math.round((syncedCount / totalCount) * 100) : 0;

  // ===== Seção: Tela =====
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
              <Package className="h-5 w-5 text-primary" />
            </div>
            <div>
              <CardTitle className="text-lg">Sincronização de Produtos</CardTitle>
              <CardDescription>
                Exportar produtos cadastrados para o Bling ERP
              </CardDescription>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => refetchCounts()}
            disabled={countsLoading}
          >
            <RefreshCw className={`h-4 w-4 ${countsLoading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Statistics */}
        <div className="grid grid-cols-3 gap-4">
          <div className="text-center p-3 bg-muted rounded-lg">
            <div className="text-2xl font-bold text-foreground">{totalCount}</div>
            <div className="text-xs text-muted-foreground">Total</div>
          </div>
          <div className="text-center p-3 bg-primary/10 rounded-lg">
            <div className="text-2xl font-bold text-primary">{syncedCount}</div>
            <div className="text-xs text-muted-foreground">Sincronizados</div>
          </div>
          <div className="text-center p-3 bg-accent rounded-lg">
            <div className="text-2xl font-bold text-accent-foreground">{pendingCount}</div>
            <div className="text-xs text-muted-foreground">Pendentes</div>
          </div>
        </div>

        {/* Progress bar */}
        <div className="space-y-2">
          <div className="flex justify-between text-sm text-muted-foreground">
            <span>Progresso de exportação</span>
            <span>{syncPercentage}%</span>
          </div>
          <Progress value={syncPercentage} className="h-2" />
        </div>

        {/* Sync progress indicator */}
        {syncProgress !== null && (
          <Alert>
            <Loader2 className="h-4 w-4 animate-spin" />
            <AlertDescription>
              Exportando produtos para o Bling... Aguarde.
            </AlertDescription>
          </Alert>
        )}

        {/* Last sync result */}
        {lastSyncResult && (
          <Alert variant={lastSyncResult.errors > 0 ? 'destructive' : 'default'}>
            {lastSyncResult.errors > 0 ? (
              <AlertTriangle className="h-4 w-4" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            <AlertDescription>
              <div className="font-medium">{lastSyncResult.message}</div>
              {lastSyncResult.details && lastSyncResult.details.length > 0 && (
                <div className="mt-2 space-y-1">
                  {lastSyncResult.details.slice(0, 5).map((detail, idx) => (
                    <div key={idx} className="text-xs flex items-center gap-2">
                      {detail.success ? (
                        <Badge variant="outline" className="text-primary">
                          <CheckCircle2 className="h-3 w-3 mr-1" />
                          {detail.kind === 'already_exists' ? 'Existente' : 'Criado'}
                        </Badge>
                      ) : (
                        <Badge variant="destructive">Erro</Badge>
                      )}
                      <span className="truncate">{detail.product_name}</span>
                      {!detail.success && detail.error && (
                        <span className="text-xs text-destructive block truncate max-w-[300px]" title={detail.error}>
                          ({detail.error})
                        </span>
                      )}
                    </div>
                  ))}
                  {lastSyncResult.details.length > 5 && (
                    <div className="text-xs text-muted-foreground">
                      ... e mais {lastSyncResult.details.length - 5} produto(s)
                    </div>
                  )}
                </div>
              )}
            </AlertDescription>
          </Alert>
        )}

        {/* No pending products */}
        {pendingCount === 0 && !countsLoading && (
          <Alert>
            <CheckCircle2 className="h-4 w-4 text-primary" />
            <AlertDescription>
              Todos os produtos ativos já foram exportados para o Bling!
            </AlertDescription>
          </Alert>
        )}

        {/* Sync button */}
        <Button
          className="w-full"
          onClick={() => syncMutation.mutate()}
          disabled={syncMutation.isPending || pendingCount === 0}
        >
          {syncMutation.isPending ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Exportando...
            </>
          ) : (
            <>
              <Upload className="h-4 w-4 mr-2" />
              Exportar {pendingCount} Produto(s) para o Bling
            </>
          )}
        </Button>

        {/* Info about sync */}
        <p className="text-xs text-muted-foreground text-center">
          Apenas produtos ativos sem ID do Bling serão exportados.
          Produtos já sincronizados serão ignorados.
        </p>

        {/* Fotos dos produtos já vinculados */}
        <div className="border-t pt-4 space-y-2">
          <div className="text-sm font-medium">Enviar fotos para o Bling</div>
          <p className="text-xs text-muted-foreground">
            Coloca a foto do Cartzy nos produtos que já estão no Bling. Só adiciona a foto: nome, preço,
            estoque e dados fiscais do Bling não mudam. Produtos que já têm essa foto são pulados.
          </p>
          {fotosProgresso && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Enviando fotos...</span>
                <span>{fotosProgresso.feitos}/{fotosProgresso.total || '…'}</span>
              </div>
              <Progress value={fotosProgresso.total ? Math.round((fotosProgresso.feitos / fotosProgresso.total) * 100) : 0} className="h-2" />
            </div>
          )}
          <Button
            variant="outline"
            className="w-full"
            onClick={() => photosMutation.mutate()}
            disabled={photosMutation.isPending || syncedCount === 0}
          >
            {photosMutation.isPending ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <ImageUp className="h-4 w-4 mr-2" />
            )}
            Enviar fotos de {syncedCount} produto(s) para o Bling
          </Button>
        </div>

        {/* Reenviar estoque original */}
        <div className="border-t pt-4 space-y-2">
          <div className="text-sm font-medium">Reenviar estoque original ao Bling</div>
          <p className="text-xs text-muted-foreground">
            Envia ao depósito padrão do Bling o estoque que cada produto tinha no cadastro
            (usa histórico de auditoria; se nunca mudou, usa o estoque atual).
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => resyncStockMutation.mutate(true)}
              disabled={resyncStockMutation.isPending}
            >
              {resyncStockMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : null}
              Prévia (dry-run)
            </Button>
            <Button
              className="flex-1"
              onClick={() => resyncStockMutation.mutate(false)}
              disabled={resyncStockMutation.isPending}
            >
              {resyncStockMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Upload className="h-4 w-4 mr-2" />
              )}
              Reenviar estoque
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
