/**
 * SendingControl — cartão que aparece quando a loja tem um envio PAUSADO ou AGENDADO
 * (tabela sending_jobs), com os botões "Continuar de Onde Parou" e "Cancelar".
 *
 * Quem usa: tela /sendflow (src/pages/sendflow/Index.tsx), com jobType="sendflow".
 * Ao continuar: muda o job para "running" e chama onResume(job) — na tela do SendFlow isso chama
 * useBackendSendFlow.resumeSendFlowJob, que dispara o sendflow-runner no servidor.
 * Ao cancelar: só muda o status do job para "cancelled".
 */
import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Play, Square, AlertCircle } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { useTenant } from '@/hooks/useTenant';
import { formatBrasiliaDateTime } from '@/lib/date-utils';

/** Uma linha de sending_jobs (envio em massa). */
interface SendingJob {
  id: string;
  job_type: 'sendflow' | 'mass_message';
  status: 'running' | 'paused' | 'completed' | 'cancelled' | 'error' | 'scheduled';
  total_items: number;
  processed_items: number;
  current_index: number;
  job_data: any;
  error_message?: string;
  started_at: string;
  paused_at?: string;
  scheduled_at?: string;
}

/** jobType: qual tipo de envio procurar; onResume: o que fazer depois de marcar o job como "running". */
interface SendingControlProps {
  jobType: 'sendflow' | 'mass_message';
  onResume?: (job: SendingJob) => void;
}

/** Cartão de envio pausado/agendado. Não mostra nada se não houver. */
export default function SendingControl({ jobType, onResume }: SendingControlProps) {
  const { tenant } = useTenant();
  const [pendingJob, setPendingJob] = useState<SendingJob | null>(null);
  const [loading, setLoading] = useState(false);

  // Ao abrir (ou trocar de loja/tipo), procura envio pausado ou agendado.
  useEffect(() => {
    checkPendingJob();
  }, [tenant?.id, jobType]);

  /**
   * Busca o envio pausado mais recente; se não houver, o agendado mais recente.
   * ATENÇÃO: um agendamento pausado pela lista de agendados também aparece aqui como "Envio Pausado"; o "Continuar" daqui envia na hora, sem esperar o horário agendado.
   */
  const checkPendingJob = async () => {
    if (!tenant?.id) return;

    try {
      // Check for paused jobs
      const { data: pausedData, error: pausedError } = await supabase
        .from('sending_jobs')
        .select('*')
        .eq('tenant_id', tenant.id)
        .eq('job_type', jobType)
        .eq('status', 'paused')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (pausedError) throw pausedError;
      
      if (pausedData) {
        setPendingJob(pausedData as SendingJob);
        return;
      }

      // Check for scheduled jobs
      const { data: scheduledData, error: scheduledError } = await supabase
        .from('sending_jobs')
        .select('*')
        .eq('tenant_id', tenant.id)
        .eq('job_type', jobType)
        .eq('status', 'scheduled')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (scheduledError) throw scheduledError;
      setPendingJob(scheduledData as SendingJob | null);
    } catch (error) {
      console.error('Erro ao verificar jobs pendentes:', error);
    }
  };

  /** "Continuar de Onde Parou": marca o job como "running" e chama onResume para disparar o servidor. */
  const handleResume = async () => {
    if (!pendingJob || !onResume) return;

    setLoading(true);
    try {
      // Atualizar status para running
      const { error } = await supabase
        .from('sending_jobs')
        .update({ status: 'running' })
        .eq('id', pendingJob.id);

      if (error) throw error;

      onResume(pendingJob);
      setPendingJob(null);
      toast.success('Retomando envio de onde parou...');
    } catch (error: any) {
      console.error('Erro ao retomar envio:', error);
      toast.error(error?.message || 'Erro ao retomar envio');
    } finally {
      setLoading(false);
    }
  };

  /** "Cancelar": marca o job como "cancelled". */
  const handleCancel = async () => {
    if (!pendingJob) return;

    setLoading(true);
    try {
      const { error } = await supabase
        .from('sending_jobs')
        .update({ status: 'cancelled' })
        .eq('id', pendingJob.id);

      if (error) throw error;

      setPendingJob(null);
      toast.success('Envio cancelado');
    } catch (error: any) {
      console.error('Erro ao cancelar envio:', error);
      toast.error(error?.message || 'Erro ao cancelar envio');
    } finally {
      setLoading(false);
    }
  };

  // Sem envio pausado/agendado: não mostra nada.
  if (!pendingJob) return null;

  // Dados para mostrar: se é agendado, % de progresso, nome do tipo e data agendada (horário de Brasília).
  const isScheduled = pendingJob.status === 'scheduled';
  const progress = pendingJob.total_items > 0 
    ? (pendingJob.processed_items / pendingJob.total_items) * 100 
    : 0;

  const jobTypeLabel = jobType === 'sendflow' ? 'SendFlow' : 'Mensagem em Massa';

  const scheduledAtFormatted = (() => {
    const sa = pendingJob.scheduled_at || pendingJob.job_data?.scheduled_at;
    if (!sa) return null;
    return new Date(sa).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  })();

  return (
    <Card className={isScheduled ? "border-blue-500 bg-blue-50 dark:bg-blue-950/20" : "border-orange-500 bg-orange-50 dark:bg-orange-950/20"}>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className={`h-5 w-5 ${isScheduled ? 'text-blue-600' : 'text-orange-600'}`} />
            <CardTitle className="text-lg">{isScheduled ? 'Envio Agendado' : 'Envio Pausado'}</CardTitle>
          </div>
          <Badge variant="outline" className={isScheduled ? "bg-blue-100" : "bg-orange-100"}>
            {jobTypeLabel}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Barra de progresso (só para envio pausado) */}
        {!isScheduled && (
          <div>
            <div className="flex justify-between text-sm mb-2">
              <span>Progresso</span>
              <span className="font-medium">
                {pendingJob.processed_items} de {pendingJob.total_items}
              </span>
            </div>
            <Progress value={progress} className="h-2" />
          </div>
        )}

        {/* Texto: data do agendamento ou aviso de envio pausado */}
        <div className="text-sm text-muted-foreground">
          {isScheduled ? (
            <>
              <p>Envio agendado para: <strong>{scheduledAtFormatted}</strong></p>
              <p className="mt-1">{pendingJob.total_items} mensagens na fila</p>
            </>
          ) : (
            <>
              <p>Você tem um envio pausado. Deseja continuar de onde parou ou cancelar?</p>
              {pendingJob.paused_at && (
                <p className="mt-1 text-xs">
                  Pausado em: {formatBrasiliaDateTime(pendingJob.paused_at)}
                </p>
              )}
            </>
          )}
        </div>

        {/* Botões: Continuar (só pausado) e Cancelar */}
        <div className="flex gap-2">
          {!isScheduled && (
            <Button
              onClick={handleResume}
              disabled={loading}
              className="flex-1"
            >
              <Play className="h-4 w-4 mr-2" />
              Continuar de Onde Parou
            </Button>
          )}
          <Button
            onClick={handleCancel}
            disabled={loading}
            variant="destructive"
            className="flex-1"
          >
            <Square className="h-4 w-4 mr-2" />
            {isScheduled ? 'Cancelar Agendamento' : 'Cancelar Envio'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
