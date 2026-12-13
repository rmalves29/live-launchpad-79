/**
 * Tela "WhatsApp — Conexão": liga o WhatsApp da loja ao Cartzy.
 * Dois provedores: uazapi (padrão; a loja digita um nome e gera o QR Code, o servidor cria a conexão sozinho)
 * e Z-API (legado: só aparece para loja que ainda tem a Z-API salva).
 * Mostra status, número conectado, QR Code (expira em 60s) e consulta o status a cada 5s.
 * Chama as edge functions: uazapi-instance-manager (salvar, criar, conectar, status, desconectar),
 * zapi-proxy (Z-API) e fe-list-groups (sincroniza grupos assim que conecta).
 * Tabela: integration_whatsapp (credenciais da loja). Também é usada pelo Fluxo de Envio com restrictToUazapi.
 */
import { useState, useEffect, useCallback, useRef } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useTenantContext } from "@/contexts/TenantContext";
import {
  Phone,
  RefreshCw,
  Loader2,
  QrCode as QrCodeIcon,
  WifiOff,
  Save,
  Eye,
  EyeOff,
  Zap,
  Shield,
} from "lucide-react";
import { ZAPIAdvancedSettings } from "@/components/ZAPIAdvancedSettings";

// ===== Seção: Tipos, constantes e auxiliares =====
/** Situação da conexão devolvida pelas funções de status/QR Code. */
interface WhatsAppStatus {
  connected: boolean;
  status: string;
  qrCode?: string;
  pairCode?: string;
  hasQR?: boolean;
  message?: string;
  error?: string;
  user?: { phone?: string };
}

// Consulta o status a cada 5s; o QR Code vale 60s. Endereço e chave pública do projeto Supabase.
const POLLING_INTERVAL_MS = 5000;
const QR_CODE_EXPIRATION_SECONDS = 60;
const SUPABASE_URL = 'https://hxtbsieodbtzgcvvkeqx.supabase.co';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imh4dGJzaWVvZGJ0emdjdnZrZXF4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTUyMTkzMDMsImV4cCI6MjA3MDc5NTMwM30.iUYXhv6t2amvUSFsQQZm_jU-ofWD5BGNkj1X0XgCpn4';

/** Provedor de WhatsApp da loja. */
type Provider = 'zapi' | 'uazapi';

/** Esconde o meio de um texto (ex.: ID da instância), mostrando só o começo e o fim. */
function maskMiddle(value: string, visible = 4): string {
  if (!value) return '';
  if (value.length <= visible * 2) return value;
  return `${value.slice(0, visible)}${'•'.repeat(Math.min(8, value.length - visible * 2))}${value.slice(-visible)}`;
}

/** Formata o telefone brasileiro como (DD) 99999-9999; sem telefone devolve "-". */
function formatPhone(phone?: string | null): string {
  if (!phone) return '-';
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 13 && digits.startsWith('55')) {
    return `(${digits.slice(2, 4)}) ${digits.slice(4, 9)}-${digits.slice(9, 13)}`;
  }
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  return phone;
}

/** Chama uma edge function por POST com o login de quem está usando a tela e devolve o JSON da resposta. */
async function callFunction(name: string, body: object) {
  // As funções de WhatsApp agora exigem o login de quem chama; sem sessão cai na chave pública (e será recusado).
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token || ANON_KEY;
  return fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}`, 'apikey': ANON_KEY },
    body: JSON.stringify(body),
  }).then(r => r.json());
}

/** Propriedades da tela. */
interface ConexaoZAPIProps {
  /** Quando true, esconde Z-API e o seletor de provedor — usado pelo Fluxo de Envio, que só opera com uazapi. */
  restrictToUazapi?: boolean;
}

/** Componente da tela de conexão do WhatsApp. */
export default function ConexaoZAPI({ restrictToUazapi = false }: ConexaoZAPIProps) {
  const { tenant } = useTenantContext();
  const { toast } = useToast();

  // ===== Seção: Estado da tela =====
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState<Provider>('uazapi');
  const [activeProvider, setActiveProvider] = useState<Provider>('uazapi');
  // Z-API é legado: o seletor só aparece para loja que ainda tem a Z-API salva como provedor
  const [zapiLegacy, setZapiLegacy] = useState(false);
  const [whatsappStatus, setWhatsappStatus] = useState<WhatsAppStatus | null>(null);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [loadingQR, setLoadingQR] = useState(false);
  const [qrCountdown, setQrCountdown] = useState(0);
  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);

  // Z-API fields
  const [integrationId, setIntegrationId] = useState<string | null>(null);
  const [instanceId, setInstanceId] = useState('');
  const [token, setToken] = useState('');
  const [clientToken, setClientToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [showClientToken, setShowClientToken] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  // uazapi fields
  const [uazapiUrl, setUazapiUrl] = useState('');
  const [uazapiToken, setUazapiToken] = useState('');
  const [uazapiAdminToken, setUazapiAdminToken] = useState('');
  // Conexão automática: a loja só digita um nome e gera o QR Code (o servidor cria a conexão na uazapi).
  const [connName, setConnName] = useState('');
  const [showUazToken, setShowUazToken] = useState(false);
  const [showUazAdminToken, setShowUazAdminToken] = useState(false);
  const [savingUazapi, setSavingUazapi] = useState(false);

  // Referências dos temporizadores (status e QR), se a tela ainda está aberta e se já estava conectado antes.
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const qrTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);
  const wasConnectedRef = useRef(false);

  // Ao sair da tela, para os temporizadores.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollingRef.current) clearInterval(pollingRef.current);
      if (qrTimerRef.current) clearInterval(qrTimerRef.current);
    };
  }, []);

  // Carrega a integração quando a loja muda.
  useEffect(() => {
    if (tenant?.id) loadIntegration();
  }, [tenant?.id]);

  // Reinicia a consulta de status sempre que muda o provedor ou as credenciais; só consulta o provedor ativo.
  useEffect(() => {
    stopPolling();
    setWhatsappStatus(null);
    setLastSyncAt(null);
    if (provider !== activeProvider) return () => stopPolling();
    if (provider === 'zapi' && instanceId && token) startPollingZapi();
    else if (provider === 'uazapi' && uazapiUrl && uazapiToken) startPollingUazapi();
    return () => stopPolling();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, activeProvider, instanceId, token, uazapiUrl, uazapiToken]);

  // ===== Seção: Carregar integração salva =====
  /** Lê a integração de WhatsApp da loja e preenche os campos e o provedor ativo. */
  const loadIntegration = async () => {
    if (!tenant?.id) return;
    try {
      setLoading(true);
      const { data } = await supabase
        .from('integration_whatsapp')
        .select('id, zapi_instance_id, zapi_token, zapi_client_token, uazapi_url, uazapi_token, uazapi_admin_token, provider, is_active')
        .eq('tenant_id', tenant.id)
        .maybeSingle();

      if (data) {
        setIntegrationId((data as any).id);
        setInstanceId((data as any).zapi_instance_id || '');
        setToken((data as any).zapi_token || '');
        setClientToken((data as any).zapi_client_token || '');
        setUazapiUrl((data as any).uazapi_url || '');
        setUazapiToken((data as any).uazapi_token || '');
        setUazapiAdminToken((data as any).uazapi_admin_token || '');
        const savedProvider: Provider = restrictToUazapi ? 'uazapi' : ((data as any).provider === 'zapi' ? 'zapi' : 'uazapi');
        setZapiLegacy(!restrictToUazapi && (data as any).provider === 'zapi');
        setProvider(savedProvider);
        setActiveProvider(savedProvider);
      } else {
        // Loja sem integração salva: limpa tudo. Antes sobravam na tela os campos da loja aberta antes
        // (token, servidor...), e um "Salvar" gravaria dados de OUTRA loja nesta.
        setIntegrationId(null);
        setInstanceId('');
        setToken('');
        setClientToken('');
        setUazapiUrl('');
        setUazapiToken('');
        setUazapiAdminToken('');
        setProvider('uazapi');
        setActiveProvider('uazapi');
        setZapiLegacy(false);
      }
    } catch (e: any) {
      console.error('Error loading integration:', e);
    } finally {
      setLoading(false);
    }
  };

  // ─── Z-API ───────────────────────────────────────────────────────────────

  /** Salva as credenciais Z-API direto em integration_whatsapp (cria a linha se ainda não existir). */
  const saveZapiCredentials = async () => {
    if (!tenant?.id) return;
    if (!instanceId.trim() || !token.trim()) {
      toast({ title: 'Erro', description: 'Instance ID e Token são obrigatórios', variant: 'destructive' });
      return;
    }
    setSavingConfig(true);
    try {
      const payload = {
        zapi_instance_id: instanceId,
        zapi_token: token,
        zapi_client_token: clientToken || null,
        provider: 'zapi',
        uazapi_url: null,
        uazapi_token: null,
        uazapi_admin_token: null,
        updated_at: new Date().toISOString(),
      };
      if (integrationId) {
        const { error } = await supabase.from('integration_whatsapp').update(payload).eq('id', integrationId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('integration_whatsapp').insert({
          tenant_id: tenant.id,
          ...payload,
          instance_name: tenant.name || 'default',
          webhook_secret: crypto.randomUUID(),
          is_active: true,
        });
        if (error) throw error;
      }
      wasConnectedRef.current = false; // force group sync on next connect
      toast({ title: 'Sucesso', description: 'Configurações Z-API salvas' });
      await loadIntegration();
    } catch (e: any) {
      toast({ title: 'Erro', description: e.message, variant: 'destructive' });
    } finally {
      setSavingConfig(false);
    }
  };

  /** Logo depois de conectar, atualiza a lista de grupos em que o número é administrador (fe-list-groups). */
  const syncGroupsAfterConnect = useCallback(async () => {
    if (!tenant?.id) return;
    toast({ title: 'Sincronizando grupos...', description: 'Carregando grupos que você é administrador' });
    try {
      await callFunction('fe-list-groups', { tenant_id: tenant.id, admin_only: true });
      toast({ title: 'Grupos sincronizados', description: 'Grupos atualizados com sucesso' });
    } catch (e) {
      console.error('[syncGroups] error:', e);
    }
  }, [tenant?.id]);

  /** Consulta o status da Z-API; se acabou de conectar, sincroniza os grupos. Mantém o QR na tela enquanto ele vale. */
  const checkStatusZapi = async () => {
    if (!tenant?.id || !mountedRef.current) return;
    try {
      const data = await callFunction('zapi-proxy', { action: 'status', tenant_id: tenant.id });
      if (!mountedRef.current) return;
      setLastSyncAt(new Date());
      if (data.error) {
        setWhatsappStatus(prev => prev?.status === 'qr_ready' && prev?.qrCode ? prev : { connected: false, status: 'error', error: data.error });
        wasConnectedRef.current = false;
        return;
      }
      if (data.connected) {
        stopQRCountdown();
        setWhatsappStatus({ connected: true, status: data.status, message: data.message, user: data.user });
        if (!wasConnectedRef.current) {
          wasConnectedRef.current = true;
          syncGroupsAfterConnect();
        }
      } else {
        wasConnectedRef.current = false;
        setWhatsappStatus(prev => prev?.status === 'qr_ready' && prev?.qrCode ? prev : { connected: false, status: data.status || 'disconnected', user: data.user });
      }
    } catch (e) { console.error(e); }
  };

  /** Pede um QR Code novo à Z-API e começa a contagem de 60s. */
  const getQRCodeZapi = async () => {
    if (!tenant?.id) return;
    setLoadingQR(true);
    try {
      const data = await callFunction('zapi-proxy', { action: 'qr-code', tenant_id: tenant.id });
      if (data.qrCode) {
        setWhatsappStatus(prev => ({ ...prev, connected: false, status: 'qr_ready', qrCode: data.qrCode, hasQR: true }));
        startQRCountdown();
        toast({ title: 'QR Code gerado', description: 'Você tem 60 segundos para escanear' });
      } else if (data.error) {
        toast({ title: 'Erro', description: data.message || data.error, variant: 'destructive' });
      }
    } catch (e: any) {
      toast({ title: 'Erro', description: e.message, variant: 'destructive' });
    } finally {
      setLoadingQR(false);
    }
  };

  /** Desconecta a sessão da Z-API. */
  const handleDisconnectZapi = async () => {
    if (!tenant?.id) return;
    setIsReconnecting(true);
    try {
      await callFunction('zapi-proxy', { action: 'disconnect', tenant_id: tenant.id });
      setWhatsappStatus({ connected: false, status: 'disconnected' });
      toast({ title: 'Desconectado', description: 'Sessão WhatsApp encerrada.' });
    } catch (e: any) {
      toast({ title: 'Erro', description: e.message, variant: 'destructive' });
    } finally {
      setIsReconnecting(false);
    }
  };

  // ─── uazapi ───────────────────────────────────────────────────────────────

  /** Salva URL/token da uazapi pelo servidor (que também configura o webhook). */
  const saveUazapiCredentials = async () => {
    if (!tenant?.id) return;
    if (!uazapiUrl.trim() || !uazapiToken.trim()) {
      toast({ title: 'Erro', description: 'URL e Token da instância são obrigatórios', variant: 'destructive' });
      return;
    }
    try { new URL(uazapiUrl); } catch {
      toast({ title: 'URL inválida', description: 'Ex: https://seu-servidor.uazapi.com', variant: 'destructive' });
      return;
    }
    setSavingUazapi(true);
    try {
      const data = await callFunction('uazapi-instance-manager', {
        action: 'save_credentials',
        tenant_id: tenant.id,
        uazapi_url: uazapiUrl.trim().replace(/\/+$/, ''),
        uazapi_token: uazapiToken.trim(),
        uazapi_admin_token: uazapiAdminToken.trim() || null,
      });
      if (data?.success) {
        wasConnectedRef.current = false; // force group sync on next connect
        toast({ title: 'Sucesso', description: 'Credenciais uazapi salvas e webhook configurado' });
        await loadIntegration();
      } else {
        toast({ title: 'Erro', description: data?.error || 'Falha ao salvar', variant: 'destructive' });
      }
    } catch (e: any) {
      toast({ title: 'Erro', description: e.message, variant: 'destructive' });
    } finally {
      setSavingUazapi(false);
    }
  };

  /** Consulta o status da uazapi; se acabou de conectar, sincroniza os grupos. */
  const checkStatusUazapi = async () => {
    if (!tenant?.id || !mountedRef.current) return;
    try {
      const data = await callFunction('uazapi-instance-manager', { action: 'status', tenant_id: tenant.id });
      if (!mountedRef.current) return;
      setLastSyncAt(new Date());
      if (data.connected) {
        stopQRCountdown();
        setWhatsappStatus({ connected: true, status: data.status, user: data.user });
        if (!wasConnectedRef.current) {
          wasConnectedRef.current = true;
          syncGroupsAfterConnect();
        }
      } else if (data.status !== 'not_configured') {
        wasConnectedRef.current = false;
        setWhatsappStatus(prev => prev?.status === 'qr_ready' && prev?.qrCode ? prev : { connected: false, status: data.status || 'disconnected' });
      }
    } catch (e) { console.error(e); }
  };

  /**
   * Botão de gerar QR Code da uazapi: sem token salvo, pede ao servidor para criar a conexão (provision);
   * com token, só pede para conectar. Mostra o QR (e o código de pareamento, se vier).
   */
  const getQRCodeUazapi = async () => {
    if (!tenant?.id) return;
    setLoadingQR(true);
    try {
      const provisioning = !uazapiToken;
      const data = await callFunction('uazapi-instance-manager', provisioning
        ? { action: 'provision', tenant_id: tenant.id, name: (connName || tenant.name || '').trim() }
        : { action: 'connect', tenant_id: tenant.id });
      if (provisioning && data?.success) await loadIntegration();
      if (data?.qrCode) {
        // uazapi retorna QR em base64 puro — adicionar prefixo de data URI se necessário
        const qrSrc = data.qrCode.startsWith('data:') ? data.qrCode : `data:image/png;base64,${data.qrCode}`;
        setWhatsappStatus(prev => ({ ...prev, connected: false, status: 'qr_ready', qrCode: qrSrc, pairCode: data.pairCode, hasQR: true }));
        startQRCountdown();
        toast({ title: 'QR Code gerado', description: data.pairCode ? `Código alternativo: ${data.pairCode}` : 'Você tem 60 segundos para escanear' });
      } else {
        toast({ title: 'Erro', description: data?.error || 'Falha ao gerar QR Code', variant: 'destructive' });
      }
    } catch (e: any) {
      toast({ title: 'Erro', description: e.message, variant: 'destructive' });
    } finally {
      setLoadingQR(false);
    }
  };

  /** Desconecta a sessão da uazapi (pede confirmação). */
  const disconnectUazapi = async () => {
    if (!tenant?.id) return;
    if (!confirm('Desconectar a sessão uazapi?')) return;
    setIsReconnecting(true);
    try {
      const data = await callFunction('uazapi-instance-manager', { action: 'disconnect', tenant_id: tenant.id });
      if (data?.success) {
        setWhatsappStatus({ connected: false, status: 'disconnected' });
        toast({ title: 'Desconectado' });
      } else {
        toast({ title: 'Erro', description: data?.error, variant: 'destructive' });
      }
    } catch (e: any) {
      toast({ title: 'Erro', description: e.message, variant: 'destructive' });
    } finally {
      setIsReconnecting(false);
    }
  };

  // ─── Polling helpers ──────────────────────────────────────────────────────

  /** Para a consulta periódica de status. */
  const stopPolling = useCallback(() => {
    if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null; }
  }, []);

  /** Começa a consultar o status da Z-API a cada 5s. */
  const startPollingZapi = useCallback(() => {
    stopPolling();
    checkStatusZapi();
    pollingRef.current = setInterval(() => { if (mountedRef.current) checkStatusZapi(); }, POLLING_INTERVAL_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Começa a consultar o status da uazapi a cada 5s. */
  const startPollingUazapi = useCallback(() => {
    stopPolling();
    checkStatusUazapi();
    pollingRef.current = setInterval(() => { if (mountedRef.current) checkStatusUazapi(); }, POLLING_INTERVAL_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Contagem regressiva do QR Code; ao zerar, marca o QR como expirado. */
  const startQRCountdown = useCallback(() => {
    if (qrTimerRef.current) clearInterval(qrTimerRef.current);
    setQrCountdown(QR_CODE_EXPIRATION_SECONDS);
    qrTimerRef.current = setInterval(() => {
      setQrCountdown(prev => {
        if (prev <= 1) {
          if (qrTimerRef.current) clearInterval(qrTimerRef.current);
          setWhatsappStatus(p => p?.status === 'qr_ready' ? { ...p, status: 'qr_expired', qrCode: undefined } : p);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  /** Para a contagem do QR Code. */
  const stopQRCountdown = useCallback(() => {
    if (qrTimerRef.current) { clearInterval(qrTimerRef.current); qrTimerRef.current = null; }
    setQrCountdown(0);
  }, []);

  // ─── Derived state ────────────────────────────────────────────────────────

  const isConnected = !!whatsappStatus?.connected;
  const isQrReady = whatsappStatus?.status === 'qr_ready' && whatsappStatus.qrCode;

  // Texto "Última sync" (agora há pouco, há Xs, há Xmin).
  const lastSyncLabel = lastSyncAt
    ? (() => {
        const sec = Math.floor((Date.now() - lastSyncAt.getTime()) / 1000);
        if (sec < 10) return 'Agora há pouco';
        if (sec < 60) return `há ${sec}s`;
        return `há ${Math.floor(sec / 60)}min`;
      })()
    : '—';

  // ===== Seção: Tela =====
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-10 w-10 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="max-w-[1600px] mx-auto p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">WhatsApp — Conexão</h1>
        <p className="text-sm text-muted-foreground mt-1">Gerencie a conexão do seu WhatsApp</p>
      </div>

      {/* Provider selector */}
      {!restrictToUazapi && zapiLegacy && (
      <div className="grid grid-cols-2 gap-3 max-w-md">
        <button
          onClick={() => setProvider('zapi')}
          className={`flex items-center gap-3 p-4 rounded-xl border-2 text-left transition-all ${
            provider === 'zapi' ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40 bg-card'
          }`}
        >
          <div className={`p-2 rounded-lg ${provider === 'zapi' ? 'bg-primary/10' : 'bg-muted'}`}>
            <Zap className={`h-5 w-5 ${provider === 'zapi' ? 'text-primary' : 'text-muted-foreground'}`} />
          </div>
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <p className={`text-sm font-semibold ${provider === 'zapi' ? 'text-primary' : 'text-foreground'}`}>Z-API</p>
              {activeProvider === 'zapi' && <Badge className="text-[10px] px-1 py-0 h-4 bg-primary/10 text-primary border-primary/20">Ativo</Badge>}
            </div>
            <p className="text-xs text-muted-foreground">Instância própria</p>
          </div>
        </button>

        <button
          onClick={() => setProvider('uazapi')}
          className={`flex items-center gap-3 p-4 rounded-xl border-2 text-left transition-all ${
            provider === 'uazapi' ? 'border-violet-500 bg-violet-500/5' : 'border-border hover:border-violet-400/40 bg-card'
          }`}
        >
          <div className={`p-2 rounded-lg ${provider === 'uazapi' ? 'bg-violet-500/10' : 'bg-muted'}`}>
            <Shield className={`h-5 w-5 ${provider === 'uazapi' ? 'text-violet-500' : 'text-muted-foreground'}`} />
          </div>
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <p className={`text-sm font-semibold ${provider === 'uazapi' ? 'text-violet-600 dark:text-violet-400' : 'text-foreground'}`}>uazapi</p>
              {activeProvider === 'uazapi' && <Badge className="text-[10px] px-1 py-0 h-4 bg-violet-500/10 text-violet-600 border-violet-300 dark:text-violet-400">Ativo</Badge>}
            </div>
            <p className="text-xs text-muted-foreground">Servidor uazapi próprio</p>
          </div>
        </button>
      </div>
      )}

      {/* Status + QR */}
      {/* Cartão de status da conexão e botões Desconectar/Reconectar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardContent className="p-6">
            {provider !== activeProvider && (
              <div className="mb-4 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/20 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
                Este provedor não está ativo. Seu sistema usa <strong>{activeProvider === 'uazapi' ? 'uazapi' : 'Z-API'}</strong> como provedor atual.
              </div>
            )}
            <div className="flex items-start gap-4 mb-6">
              <div className="p-3 rounded-2xl bg-emerald-100 dark:bg-emerald-950/40">
                <Phone className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="flex-1">
                <h2 className="text-lg font-semibold">Status da Conexão</h2>
                <Badge
                  variant="outline"
                  className={
                    isConnected
                      ? 'mt-1 bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400'
                      : 'mt-1 bg-muted text-muted-foreground'
                  }
                >
                  {isConnected ? 'Conectado' : (isQrReady ? 'Aguardando QR' : 'Desconectado')}
                </Badge>
              </div>
            </div>

            {/* Detalhes: número, API, instância ou servidor e última consulta */}
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between py-2 border-b border-border/50">
                <span className="text-muted-foreground">Número conectado</span>
                <span className="font-semibold">{formatPhone(whatsappStatus?.user?.phone)}</span>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-border/50">
                <span className="text-muted-foreground">API</span>
                <Badge variant="outline" className={provider === 'uazapi' ? 'text-violet-600 border-violet-300' : ''}>
                  {provider === 'uazapi' ? 'uazapi' : 'Z-API'}
                </Badge>
              </div>
              {provider === 'zapi' && (
                <div className="flex items-center justify-between py-2 border-b border-border/50">
                  <span className="text-muted-foreground">Instance ID</span>
                  <span className="font-mono">{instanceId ? maskMiddle(instanceId, 4) : '—'}</span>
                </div>
              )}
              {provider === 'uazapi' && (
                <div className="flex items-center justify-between py-2 border-b border-border/50">
                  <span className="text-muted-foreground">Servidor</span>
                  <span className="font-mono text-xs truncate max-w-[60%]">{uazapiUrl || '—'}</span>
                </div>
              )}
              <div className="flex items-center justify-between py-2">
                <span className="text-muted-foreground">Última sync</span>
                <span className={isConnected ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-muted-foreground'}>
                  {lastSyncLabel}
                </span>
              </div>
            </div>

            {/* Botões de acordo com o provedor */}
            <div className="grid grid-cols-2 gap-3 mt-6">
              {provider === 'zapi' ? (
                <>
                  <Button variant="outline" onClick={handleDisconnectZapi} disabled={isReconnecting || !isConnected}>
                    {isReconnecting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <WifiOff className="h-4 w-4 mr-2" />}
                    Desconectar
                  </Button>
                  <Button onClick={() => getQRCodeZapi()} disabled={loadingQR || isConnected}>
                    {loadingQR ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}
                    Reconectar
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="outline" onClick={disconnectUazapi} disabled={isReconnecting || !uazapiUrl || !uazapiToken}>
                    {isReconnecting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <WifiOff className="h-4 w-4 mr-2" />}
                    Desconectar
                  </Button>
                  <Button onClick={getQRCodeUazapi} disabled={loadingQR || isConnected}>
                    {loadingQR ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}
                    Reconectar
                  </Button>
                </>
              )}
            </div>
          </CardContent>
        </Card>

        {/* QR Code */}
        <Card>
          <CardContent className="p-6 flex flex-col items-center">
            <div className="text-center mb-4">
              <h2 className="text-lg font-semibold">QR Code para emparelhar</h2>
              <p className="text-sm text-muted-foreground mt-1">
                Abra o WhatsApp → Dispositivos Conectados → Conectar Dispositivo
              </p>
            </div>

            <div className="w-full flex justify-center my-4">
              <div className="w-72 h-72 rounded-xl border-2 border-dashed border-border bg-muted/30 flex items-center justify-center overflow-hidden">
                {isQrReady ? (
                  <img src={whatsappStatus!.qrCode} alt="QR Code WhatsApp" className="w-full h-full object-contain p-3 bg-white" />
                ) : isConnected ? (
                  <div className="text-center text-emerald-600 dark:text-emerald-400">
                    <Phone className="h-12 w-12 mx-auto mb-2" />
                    <p className="text-sm font-medium">WhatsApp conectado</p>
                  </div>
                ) : (
                  <div className="text-center text-muted-foreground">
                    <QrCodeIcon className="h-16 w-16 mx-auto mb-2 opacity-40" />
                    <p className="text-xs">QR Code</p>
                  </div>
                )}
              </div>
            </div>

            {whatsappStatus?.pairCode && (
              <p className="text-sm font-mono mb-2">Código de pareamento: <strong>{whatsappStatus.pairCode}</strong></p>
            )}

            {qrCountdown > 0 && (
              <p className="text-xs text-muted-foreground mb-2">Expira em {qrCountdown}s</p>
            )}

            {/* Conexão automática da uazapi: só pede um nome */}
            {provider === 'uazapi' && !uazapiToken && (
              <div className="w-full space-y-2 mb-3">
                <Label htmlFor="conn-name">Nome da conexão</Label>
                <Input id="conn-name" value={connName} onChange={(e) => setConnName(e.target.value)} placeholder={tenant?.name || 'Minha loja'} />
                <p className="text-xs text-muted-foreground">Digite um nome e clique em Gerar QR Code: a conexão é criada e configurada sozinha.</p>
              </div>
            )}
            <Button
              variant="outline"
              className="w-full"
              onClick={provider === 'uazapi' ? getQRCodeUazapi : getQRCodeZapi}
              disabled={loadingQR || isConnected}
            >
              {loadingQR ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <QrCodeIcon className="h-4 w-4 mr-2" />}
              {provider === 'uazapi' && !uazapiToken ? 'Gerar QR Code' : 'Gerar novo QR Code'}
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Config */}
      {/* Configuração manual: Z-API (legado) ou uazapi (avançado, recolhida) */}
      {provider === 'zapi' ? (
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center gap-2 mb-6">
              <Zap className="h-5 w-5 text-primary" />
              <h2 className="text-lg font-semibold">Configurações Z-API</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
              <div className="space-y-2">
                <Label htmlFor="client-token">Client Token</Label>
                <div className="relative">
                  <Input id="client-token" type={showClientToken ? 'text' : 'password'} value={clientToken} onChange={(e) => setClientToken(e.target.value)} placeholder="••••••••••" className="pr-10" />
                  <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0 h-full px-3" onClick={() => setShowClientToken(v => !v)}>
                    {showClientToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="instance-id">Instance ID</Label>
                <Input id="instance-id" value={instanceId} onChange={(e) => setInstanceId(e.target.value)} placeholder="3DF82A-XXXX" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="security-token">Security Token</Label>
                <div className="relative">
                  <Input id="security-token" type={showToken ? 'text' : 'password'} value={token} onChange={(e) => setToken(e.target.value)} placeholder="••••••••••" className="pr-10" />
                  <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0 h-full px-3" onClick={() => setShowToken(v => !v)}>
                    {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div className="space-y-2">
                <Label>Webhook URL</Label>
                <Input value={`${SUPABASE_URL}/functions/v1/zapi-webhook`} readOnly className="font-mono text-xs" />
              </div>
              <div className="space-y-2">
                <Label>Modo de Envio</Label>
                <Input value="Direto" readOnly />
              </div>
              <Button onClick={saveZapiCredentials} disabled={savingConfig} className="h-10">
                {savingConfig ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                Salvar configurações
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <details className="group">
          <summary className="cursor-pointer text-sm text-muted-foreground mb-3">Configuração manual da uazapi (avançado)</summary>
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center gap-2 mb-2">
              <Shield className="h-5 w-5 text-violet-500" />
              <h2 className="text-lg font-semibold">Configurações uazapi</h2>
            </div>
            <p className="text-sm text-muted-foreground mb-6">
              Configure a URL do seu servidor uazapi e o token da instância. O webhook é configurado automaticamente ao salvar.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="uaz-url">URL do servidor uazapi</Label>
                <Input id="uaz-url" value={uazapiUrl} onChange={(e) => setUazapiUrl(e.target.value)} placeholder="https://seu-subdominio.uazapi.com" className="font-mono text-xs" />
                <p className="text-xs text-muted-foreground">Exemplo: https://minhaempresa.uazapi.com</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="uaz-token">Token da Instância</Label>
                <div className="relative">
                  <Input id="uaz-token" type={showUazToken ? 'text' : 'password'} value={uazapiToken} onChange={(e) => setUazapiToken(e.target.value)} placeholder="••••••••••" className="pr-10 font-mono text-xs" />
                  <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0 h-full px-3" onClick={() => setShowUazToken(v => !v)}>
                    {showUazToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="uaz-admin-token">Admin Token (opcional)</Label>
                <div className="relative">
                  <Input id="uaz-admin-token" type={showUazAdminToken ? 'text' : 'password'} value={uazapiAdminToken} onChange={(e) => setUazapiAdminToken(e.target.value)} placeholder="••••••••••" className="pr-10 font-mono text-xs" />
                  <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0 h-full px-3" onClick={() => setShowUazAdminToken(v => !v)}>
                    {showUazAdminToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">Necessário apenas para criar novas instâncias</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
              <div className="space-y-2">
                <Label>Webhook URL (configurado automaticamente)</Label>
                <Input value={`${SUPABASE_URL}/functions/v1/uazapi-webhook`} readOnly className="font-mono text-xs" />
              </div>
              <Button onClick={saveUazapiCredentials} disabled={savingUazapi} className="h-10 bg-violet-600 hover:bg-violet-700 text-white">
                {savingUazapi ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                Salvar e configurar webhook
              </Button>
            </div>
          </CardContent>
        </Card>
        </details>
      )}

      {/* Configurações avançadas da Z-API */}
      {!restrictToUazapi && <ZAPIAdvancedSettings />}
    </div>
  );
}
