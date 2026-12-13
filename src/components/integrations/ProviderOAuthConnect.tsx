// Botão "Conectar com Mercado Pago / Melhor Envio" (OAuth): a lojista entra na conta dela, autoriza e volta conectada.
// Só aparece quando o aplicativo do Cartzy no serviço está cadastrado (segredos no Supabase); sem isso, nada muda na tela.
// O formulário de colar o token continua logo abaixo, para quem já usa assim.
// Quem usa: PaymentIntegrations (Mercado Pago) e ShippingIntegrations (Melhor Envio).
// Edge Function: provider-oauth (actions: status, authorize, disconnect). O serviço devolve para a tela com
// ?conexao=<provider>&resultado=success|erro&motivo=...
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { CheckCircle2, AlertTriangle, Loader2, Link2 } from 'lucide-react';

// ===== Seção: Tipos e constantes =====
/** Serviços que aceitam conexão por OAuth e o nome mostrado na tela. */
type Provider = 'mercado_pago' | 'melhor_envio';
const LABEL: Record<Provider, string> = { mercado_pago: 'Mercado Pago', melhor_envio: 'Melhor Envio' };

/** Situação da conexão de um serviço (manual = token colado; oauth = conectado pelo botão). */
type ProviderStatus = {
  connected: boolean;
  connected_via?: 'manual' | 'oauth';
  expires_at?: string | null;
  auto_renew?: boolean;
  needs_reconnect?: boolean;
  oauth_last_error?: string | null;
};
/** Resposta do 'status': quais serviços têm o app do Cartzy cadastrado e a situação de cada um. */
type StatusResponse = { success: boolean; available: Record<Provider, boolean> } & Record<Provider, ProviderStatus>;

/** Formata data como dd/mm/aaaa (ou vazio). */
const fmtDate = (iso?: string | null) => {
  if (!iso) return '';
  try { return new Date(iso).toLocaleDateString('pt-BR'); } catch { return ''; }
};

// ===== Seção: Componente =====
/** Bloco de conexão por OAuth de um serviço. onChanged é chamado quando a conexão muda (para o pai recarregar). */
export default function ProviderOAuthConnect({ tenantId, provider, onChanged }: { tenantId: string; provider: Provider; onChanged?: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<'connect' | 'disconnect' | null>(null);
  const label = LABEL[provider];

  // Situação das conexões (cache de 30 s)
  const { data, isLoading } = useQuery({
    queryKey: ['provider-oauth', tenantId],
    enabled: !!tenantId,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('provider-oauth', { body: { action: 'status', tenant_id: tenantId } });
      if (error) throw error;
      return data as StatusResponse;
    },
  });

  // Aviso da volta da autorização (?conexao=...&resultado=...&motivo=...)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('conexao') !== provider) return;
    const ok = p.get('resultado') === 'success';
    toast(ok
      ? { title: `${label} conectado`, description: 'Pronto: a renovação do acesso é automática.' }
      : { title: `Não foi possível conectar o ${label}`, description: p.get('motivo') || 'Tente de novo.', variant: 'destructive' });
    ['conexao', 'resultado', 'motivo'].forEach((k) => p.delete(k));
    const qs = p.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
    qc.invalidateQueries({ queryKey: ['provider-oauth', tenantId] });
    onChanged?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sem o app do serviço cadastrado (ou carregando), não mostra nada
  if (isLoading || !data?.available?.[provider]) return null;
  const st = data[provider] || { connected: false };
  const viaOAuth = st.connected && st.connected_via === 'oauth';

  /** Pede o link de autorização e leva a lojista para a página do serviço. */
  const connect = async () => {
    setBusy('connect');
    try {
      const { data: r, error } = await supabase.functions.invoke('provider-oauth', { body: { action: 'authorize', tenant_id: tenantId, provider } });
      if (error || !r?.success || !r.authorization_url) throw new Error(r?.error || 'Não foi possível abrir a autorização');
      window.location.href = r.authorization_url;
    } catch (e) {
      toast({ title: `Erro ao conectar o ${label}`, description: (e as Error).message, variant: 'destructive' });
      setBusy(null);
    }
  };

  /** Desconecta a conta (pede confirmação antes). */
  const disconnect = async () => {
    if (!window.confirm(`Desconectar a conta do ${label}? ${provider === 'mercado_pago' ? 'A loja para de receber pagamentos' : 'A loja para de cotar e gerar etiquetas'} até conectar de novo.`)) return;
    setBusy('disconnect');
    try {
      const { data: r, error } = await supabase.functions.invoke('provider-oauth', { body: { action: 'disconnect', tenant_id: tenantId, provider } });
      if (error || !r?.success) throw new Error(r?.error || 'Não foi possível desconectar');
      toast({ title: `${label} desconectado` });
      qc.invalidateQueries({ queryKey: ['provider-oauth', tenantId] });
      onChanged?.();
    } catch (e) {
      toast({ title: 'Erro', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  /** Botão de conectar com o texto escolhido. */
  const connectBtn = (text: string) => (
    <Button type="button" onClick={connect} disabled={!!busy}>
      {busy === 'connect' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Link2 className="h-4 w-4 mr-2" />}
      {text}
    </Button>
  );

  // ===== Seção: Tela =====
  // 1) Conectado por OAuth, mas a renovação falhou: pede para conectar de novo
  if (viaOAuth && st.needs_reconnect) {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-3 dark:bg-amber-950/30">
        <p className="flex items-start gap-2 text-sm"><AlertTriangle className="h-4 w-4 mt-0.5 text-amber-600 shrink-0" />
          A renovação automática do acesso ao {label} falhou. Conecte de novo para não parar{st.expires_at ? ` (o acesso atual vale até ${fmtDate(st.expires_at)})` : ''}.</p>
        {connectBtn(`Conectar de novo com ${label}`)}
      </div>
    );
  }

  // 2) Conectado por OAuth e funcionando: mostra validade e botões
  if (viaOAuth) {
    return (
      <div className="rounded-lg border border-green-300 bg-green-50 p-4 space-y-3 dark:bg-green-950/30">
        <p className="flex items-start gap-2 text-sm"><CheckCircle2 className="h-4 w-4 mt-0.5 text-green-600 shrink-0" />
          Conectada pelo {label}{st.auto_renew ? ' · renova sozinha' : ''}{st.expires_at ? ` · acesso válido até ${fmtDate(st.expires_at)}` : ''}.</p>
        <div className="flex flex-wrap gap-2">
          {connectBtn('Conectar outra conta')}
          <Button type="button" variant="outline" onClick={disconnect} disabled={!!busy}>
            {busy === 'disconnect' && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Desconectar
          </Button>
        </div>
      </div>
    );
  }

  // 3) Ainda não conectado por OAuth: oferece a conexão com um clique
  return (
    <div className="rounded-lg border p-4 space-y-3">
      <p className="text-sm">
        <strong>Conexão com um clique:</strong> você entra na sua conta do {label}, autoriza e volta conectada, sem copiar token. O acesso renova sozinho.
        {st.connected && ' Hoje a loja usa um token colado; ao conectar, ele é substituído.'}
      </p>
      {connectBtn(`Conectar com ${label}`)}
      <p className="text-xs text-muted-foreground">Prefere colar o token? Continue pelas configurações abaixo.</p>
    </div>
  );
}
