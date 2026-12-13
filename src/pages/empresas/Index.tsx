/**
 * EXPLICAÇÃO RÁPIDA (tela /empresas, só super_admin):
 * Lista todas as empresas (lojas/tenants) do Cartzy e do Fluxo de Envio, com estatísticas de faturamento,
 * filtros de situação e prazo, e as ações: criar, editar, enviar boas-vindas, bloquear e excluir.
 * Tabelas: `tenants`, `tenant_credentials` (e-mail do login; a senha NÃO é gravada), `profiles` (papel do admin
 * e quem é do Fluxo de Envio), `platform_affiliates` (nome de quem indicou), storage `tenant-logos` (logo).
 * Edge Functions: `create-tenant-admin` (cria/atualiza o login do admin) e, via WelcomeSend.tsx, `tenant-welcome`.
 * RPC: `platform_affiliate_attach_tenant` (liga a empresa nova ao afiliado que indicou).
 * Janelas auxiliares na mesma pasta: OnboardingRequestsDialog (pré-cadastros), RecurringLinksDialog (links Pagar.me),
 * WelcomeSend (boas-vindas) e admin-password (padrão da senha inicial).
 */
/**
 * Página de Administração de Empresas (Tenants)
 * Apenas para super_admin
 * Permite criar, editar, bloquear e gerenciar tenants
 */

import { useState, useEffect, useRef } from 'react';
import { useConfirmDialog } from '@/hooks/useConfirmDialog';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { 
  Loader2, 
  Plus, 
  Edit, 
  Ban, 
  CheckCircle, 
  XCircle,
  Calendar,
  Users,
  Eye,
  EyeOff,
  Key,
  Search,
  Upload,
  Image,
  Trash2,
  Building2,
  AlertTriangle,
  Clock,
  RefreshCw,
  Copy,
  Send
} from 'lucide-react';
import { WELCOME_PRODUCTS, WelcomeResendDialog, sendWelcome, type WelcomeResult } from './WelcomeSend';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/useAuth';
import { differenceInDays } from 'date-fns';
import { RecurringLinksDialog } from './RecurringLinksDialog';
import { OnboardingRequestsDialog } from './OnboardingRequestsDialog';
import { generateAdminPassword } from './admin-password';
import { AffiliateSelect } from '@/components/affiliates/AffiliateSelect';

// ===== Seção: Tipos e configuração =====
/** Empresa (linha da tabela `tenants`) com os campos que a tela usa. */
interface Tenant {
  id: string;
  name: string;
  slug: string;
  email: string | null;
  logo_url: string | null;
  is_active: boolean;
  is_blocked: boolean | null;
  trial_ends_at: string | null;
  subscription_ends_at: string | null;
  plan_type: string | null;
  monthly_fee?: number | null;
  enable_live?: boolean | null;
  enable_sendflow?: boolean | null;
  admin_email: string | null;
  created_at: string;
  affiliate_id?: string | null;
}

/** Login do administrador da empresa (tabela `tenant_credentials`). `password_hash` hoje é gravado vazio. */
interface TenantCredential {
  id: string;
  tenant_id: string;
  email: string;
  password_hash: string;
  is_active: boolean;
}

// Configuração de dias por plano
const PLAN_DAYS: Record<string, number> = {
  trial_teste: 7,
  basic: 31,
  pro: 185,
  enterprise: 368,
};

// ===== Seção: Componente da tela =====
/** Tela de administração das empresas. Só renderiza o conteúdo para quem tem role super_admin. */
export default function EmpresasIndex() {
  const { profile } = useAuth();
  const { confirm, confirmDialogElement } = useConfirmDialog();
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [credentials, setCredentials] = useState<TenantCredential[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTenant, setEditingTenant] = useState<Tenant | null>(null);
  const [showPasswords, setShowPasswords] = useState<{[key: string]: boolean}>({});
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'inactive' | 'blocked' | 'expired' | 'awaiting'>('active');
  const [filterPrazo, setFilterPrazo] = useState<'all' | 'expired' | 'critical' | 'warning' | 'ok' | 'unlimited'>('all');
  const [activeTab, setActiveTab] = useState<'cartzy' | 'fluxo'>('cartzy');
  const [fluxoTenantIds, setFluxoTenantIds] = useState<Set<string>>(new Set());

  // --- Estados do formulário "Nova/Editar Empresa" ---
  // Form states
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formAdminEmail, setFormAdminEmail] = useState('');
  const [formAdminPassword, setFormAdminPassword] = useState('');
  // Senha no padrão nome + 2 símbolos + 2 números: acompanha o nome digitado até alguém editar a senha à mão.
  const [passwordAuto, setPasswordAuto] = useState(true);
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [welcomeMessage, setWelcomeMessage] = useState<string | null>(null);
  const [welcomeCopied, setWelcomeCopied] = useState(false);
  const [welcomeCopyError, setWelcomeCopyError] = useState<string | null>(null);
  // Produto do link de pagamento que a Manuela manda 5 min depois das boas-vindas ('' = não enviar)
  const [formWelcomePlan, setFormWelcomePlan] = useState('live');
  const [welcomeStatus, setWelcomeStatus] = useState<WelcomeResult | null>(null);
  const [resendTenant, setResendTenant] = useState<any>(null);
  const [formContactName, setFormContactName] = useState('');
  const [formContactPhone, setFormContactPhone] = useState('');
  const [formTrialDays, setFormTrialDays] = useState('7');
  const [formPlan, setFormPlan] = useState('trial_teste');
  const [formMonthlyFee, setFormMonthlyFee] = useState('');
  // Faturamento mensal: começa oculto e lembra a escolha neste navegador
  const lerVisivel = (chave: string) => { try { return localStorage.getItem(chave) === '1'; } catch { return false; } };
  const salvarVisivel = (chave: string, v: boolean) => { try { localStorage.setItem(chave, v ? '1' : '0'); } catch { /* sem armazenamento */ } };
  const [showRevenue, setShowRevenue] = useState<boolean>(() => lerVisivel('empresas_mostrar_faturamento'));
  const toggleRevenue = () => setShowRevenue((v) => { salvarVisivel('empresas_mostrar_faturamento', !v); return !v; });
  const [showForecast, setShowForecast] = useState<boolean>(() => lerVisivel('empresas_mostrar_previsao'));
  const toggleForecast = () => setShowForecast((v) => { salvarVisivel('empresas_mostrar_previsao', !v); return !v; });
  const [formIsActive, setFormIsActive] = useState(true);
  const [formIsBlocked, setFormIsBlocked] = useState(false);
  const [formBlockedReason, setFormBlockedReason] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formAccessType, setFormAccessType] = useState<'tenant_admin' | 'super_admin'>('tenant_admin');
  const [formAffiliateId, setFormAffiliateId] = useState<string | null>(null);
  const [affKey, setAffKey] = useState(0);
  const [affiliateNames, setAffiliateNames] = useState<Record<string, string>>({});
  const [formInstagram, setFormInstagram] = useState('');
  
  // Logo upload states
  const [formLogoUrl, setFormLogoUrl] = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  /** Envia a logo escolhida (imagem até 2MB) para o storage `tenant-logos` e guarda a URL pública no formulário. */
  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validar tipo de arquivo
    if (!file.type.startsWith('image/')) {
      setError('Por favor, selecione apenas arquivos de imagem');
      return;
    }

    // Validar tamanho (max 2MB)
    if (file.size > 2 * 1024 * 1024) {
      setError('A imagem deve ter no máximo 2MB');
      return;
    }

    setUploadingLogo(true);
    setError(null);

    try {
      const fileExt = file.name.split('.').pop();
      const fileName = `${editingTenant?.id || 'new'}-${Date.now()}.${fileExt}`;
      const filePath = `logos/${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from('tenant-logos')
        .upload(filePath, file, { upsert: true });

      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = supabase.storage
        .from('tenant-logos')
        .getPublicUrl(filePath);

      setFormLogoUrl(publicUrl);
    } catch (err: any) {
      console.error('Erro ao fazer upload:', err);
      setError('Erro ao fazer upload da logo: ' + err.message);
    } finally {
      setUploadingLogo(false);
    }
  };

  /** Tira a logo do formulário e limpa o campo de arquivo. */
  const removeLogo = () => {
    setFormLogoUrl(null);
    if (logoInputRef.current) {
      logoInputRef.current.value = '';
    }
  };

  // Padrão de senha: enquanto ninguém editar a senha à mão, ela acompanha o nome da responsável / da loja.
  useEffect(() => {
    if (editingTenant || !passwordAuto) return;
    if (!formContactName.trim() && !formName.trim()) return;
    setFormAdminPassword(generateAdminPassword(formContactName, formName));
  }, [formContactName, formName, editingTenant, passwordAuto]);

  // Ao abrir a tela, carrega a lista de empresas.
  useEffect(() => {
    loadTenants();
  }, []);

  // ===== Seção: Carregar dados =====
  /**
   * Carrega empresas, nomes dos afiliados, credenciais de login e quais empresas são do "Fluxo de Envio"
   * (perfis com access_scope = 'fluxo_envio'). Mostra o erro na tela se algo falhar.
   */
  const loadTenants = async () => {
    try {
      setLoading(true);
      setError(null);

      const { data, error: fetchError } = await supabase
        .from('tenants')
        .select('id, name, slug, email, logo_url, is_active, is_blocked, trial_ends_at, subscription_ends_at, plan_type, monthly_fee, enable_live, enable_sendflow, admin_email, created_at, signup_status, signup_created_at, billing_phone, affiliate_id')
        .order('name');

      if (fetchError) throw fetchError;

      setTenants(data || []);

      const { data: affData } = await supabase.from('platform_affiliates' as any).select('id, nome');
      setAffiliateNames(Object.fromEntries(((affData as any[]) || []).map((a) => [a.id, a.nome])));

      // Carregar credenciais
      const { data: credentialsData, error: credentialsError } = await supabase
        .from('tenant_credentials')
        .select('*');

      if (credentialsError) throw credentialsError;
      setCredentials(credentialsData || []);

      // Identificar tenants "Fluxo de Envio" via profiles.access_scope
      const { data: fluxoProfiles } = await supabase
        .from('profiles')
        .select('tenant_id')
        .eq('access_scope', 'fluxo_envio');
      const ids = new Set<string>();
      (fluxoProfiles || []).forEach((p: any) => {
        if (p.tenant_id) ids.add(p.tenant_id);
      });
      setFluxoTenantIds(ids);


    } catch (err: any) {
      console.error('Erro ao carregar empresas:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  /** Devolve o login (credencial) da empresa, se existir. */
  const getTenantCredential = (tenantId: string) => {
    return credentials.find(c => c.tenant_id === tenantId);
  };

  /** Mostra/esconde a senha de uma empresa na tabela. */
  const togglePassword = (tenantId: string) => {
    setShowPasswords(prev => ({
      ...prev,
      [tenantId]: !prev[tenantId]
    }));
  };

  // Atualizar dias automaticamente quando o plano muda
  const handlePlanChange = (newPlan: string) => {
    setFormPlan(newPlan);
    // Atualizar dias de acordo com o plano selecionado
    if (PLAN_DAYS[newPlan]) {
      setFormTrialDays(PLAN_DAYS[newPlan].toString());
    }
  };

  // ===== Seção: Abrir o formulário (nova ou editar) =====
  /**
   * Abre a janela do formulário. Com `tenant`: preenche com os dados atuais (e busca o papel do admin em `profiles`
   * e os dias que faltam). Sem `tenant`: limpa tudo para uma empresa nova, já com senha gerada no padrão.
   */
  const handleOpenDialog = async (tenant?: Tenant) => {
    setShowAdminPassword(false);
    if (tenant) {
      setEditingTenant(tenant);
      setFormName(tenant.name);
      setFormEmail(tenant.email || '');
      setFormLogoUrl(tenant.logo_url || null);
      const credential = getTenantCredential(tenant.id);
      setFormAdminEmail(credential?.email || '');
      setFormAdminPassword('');
      setFormContactName('');
      setFormContactPhone('');
      setFormPlan(tenant.plan_type || 'trial_teste');
      setFormMonthlyFee(tenant.monthly_fee != null ? String(tenant.monthly_fee).replace('.', ',') : '');
      setFormIsActive(tenant.is_active);
      setFormIsBlocked(tenant.is_blocked || false);
      setFormBlockedReason('');
      setFormAffiliateId(tenant.affiliate_id ?? null);
      setAffKey((k) => k + 1);
      
      // Verificar o tipo de acesso do usuário admin
      if (credential?.email) {
        const { data: profileData } = await supabase
          .from('profiles')
          .select('role')
          .eq('email', credential.email)
          .single();
        setFormAccessType(profileData?.role === 'super_admin' ? 'super_admin' : 'tenant_admin');
      } else {
        setFormAccessType('tenant_admin');
      }
      
      // Calcular dias restantes
      if (tenant.subscription_ends_at) {
        const subEnd = new Date(tenant.subscription_ends_at);
        const now = new Date();
        const daysRemaining = Math.ceil((subEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        setFormTrialDays(Math.max(0, daysRemaining).toString());
      } else if (tenant.trial_ends_at) {
        const trialEnd = new Date(tenant.trial_ends_at);
        const now = new Date();
        const daysRemaining = Math.ceil((trialEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        setFormTrialDays(Math.max(0, daysRemaining).toString());
      }
    } else {
      setEditingTenant(null);
      setFormName('');
      setFormEmail('');
      setFormLogoUrl(null);
      setFormAdminEmail('');
      setFormAdminPassword(generateAdminPassword());
      setPasswordAuto(true);
      setFormContactName('');
      setFormContactPhone('');
      setFormInstagram('');
      setFormTrialDays('7');
      setFormPlan('trial_teste');
      setFormMonthlyFee('');
      setFormWelcomePlan('live');
      setFormIsActive(true);
      setFormIsBlocked(false);
      setFormBlockedReason('');
      setFormNotes('');
      setFormAccessType('tenant_admin');
      setFormAffiliateId(null);
      setAffKey((k) => k + 1);
    }
    setDialogOpen(true);
  };

  // ===== Seção: Salvar empresa =====
  /**
   * Salva o formulário. Editando: atualiza `tenants`, o papel do admin em `profiles` e, se veio senha, recria o login
   * pela função `create-tenant-admin`. Nova empresa: cria em `tenants`, liga ao afiliado, cria a credencial, cria o login
   * e manda as boas-vindas (se houver WhatsApp), mostrando a mensagem pronta para copiar.
   */
  const handleSave = async () => {
    try {
      setLoading(true);
      setError(null);

      // Validar campos obrigatórios para nova empresa
      if (!editingTenant && (!formAdminEmail || !formAdminPassword)) {
        setError('Email e senha do administrador são obrigatórios para nova empresa');
        setLoading(false);
        return;
      }

      // Calcular data de término baseado no plano/dias informados
      const daysToAdd = parseInt(formTrialDays || '7');
      const endDate = new Date();
      endDate.setDate(endDate.getDate() + daysToAdd);

      // Para super_admin, não definir data de expiração
      const isSuperAdmin = formAccessType === 'super_admin';

      // Dados que vão para a tabela `tenants`. O valor mensal aceita "1.234,56"; vazio = null (vale o preço do produto).
      // ATENÇÃO: os campos "Motivo do Bloqueio" e "Observações" do formulário não entram aqui, então nunca são salvos.
      const tenantData: any = {
        name: formName,
        email: formEmail || null,
        logo_url: formLogoUrl || null,
        plan_type: formPlan,
        monthly_fee: (() => {
          if (!formMonthlyFee.trim()) return null;
          const v = Number(formMonthlyFee.replace(/\./g, '').replace(',', '.'));
          return Number.isFinite(v) && v >= 0 ? v : null;
        })(),
        is_active: formIsActive,
        is_blocked: formIsBlocked,
        // Para super_admin, não definir data de expiração
        subscription_ends_at: isSuperAdmin ? null : endDate.toISOString(),
        trial_ends_at: isSuperAdmin ? null : (formPlan === 'trial_teste' ? endDate.toISOString() : null),
      };

      // Gerar slug apenas para novos tenants
      if (!editingTenant) {
        tenantData.billing_phone = formContactPhone.replace(/\D/g, '') || null;
        tenantData.billing_email = formAdminEmail.trim().toLowerCase() || null;
        tenantData.slug = formName
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]/g, "")
          .substring(0, 20);
      }

      let tenantId: string;

      // --- Editando empresa existente ---
      if (editingTenant) {
        // Indicação: só grava se mudou (comissão passa a sair nos próximos pagamentos)
        if ((formAffiliateId ?? null) !== (editingTenant.affiliate_id ?? null)) {
          tenantData.affiliate_id = formAffiliateId;
          tenantData.affiliate_attributed_at = formAffiliateId ? new Date().toISOString() : null;
        }
        // Atualizar tenant
        const { error: updateError } = await supabase
          .from('tenants')
          .update(tenantData)
          .eq('id', editingTenant.id);

        if (updateError) throw updateError;
        tenantId = editingTenant.id;

        // Atualizar role do usuário admin se mudou o tipo de acesso
        const existingCredential = getTenantCredential(editingTenant.id);
        if (existingCredential?.email) {
          const { data: profileData } = await supabase
            .from('profiles')
            .select('id')
            .eq('email', existingCredential.email)
            .single();

          if (profileData) {
            const { error: profileError } = await supabase
              .from('profiles')
              .update({ role: formAccessType })
              .eq('id', profileData.id);

            if (profileError) throw profileError;
          }
        }

        // Atualizar ou criar credencial se email/senha foram fornecidos
        if (formAdminEmail) {
          if (formAdminPassword) {
            // Cria (ou recria) o login de verdade e liga à empresa; a senha não fica salva no banco.
            const { data: adminData, error: adminError } = await supabase.functions.invoke('create-tenant-admin', {
              body: { tenant_id: editingTenant.id, email: formAdminEmail, password: formAdminPassword, role: formAccessType },
            });
            let adminMsg: string | null = null;
            if (adminError) {
              adminMsg = adminError.message;
              try {
                const ctx: any = (adminError as any).context;
                if (ctx && typeof ctx.json === 'function') { const body = await ctx.json(); if (body?.error) adminMsg = body.error; }
              } catch { /* ignore */ }
            } else if (adminData && (adminData as any).error) {
              adminMsg = (adminData as any).error;
            }
            if (adminMsg) throw new Error(`Não foi possível criar/atualizar o login do administrador: ${adminMsg}`);

            if (existingCredential) {
              const { error: credentialError } = await supabase
                .from('tenant_credentials')
                .update({ email: formAdminEmail, password_hash: '' })
                .eq('tenant_id', editingTenant.id);
              if (credentialError) throw credentialError;
            } else {
              const { error: credentialError } = await supabase
                .from('tenant_credentials')
                .insert({ tenant_id: editingTenant.id, email: formAdminEmail, password_hash: '', is_active: true });
              if (credentialError) throw credentialError;
            }
          } else if (existingCredential && formAdminEmail !== existingCredential.email) {
            const { error: credentialError } = await supabase
              .from('tenant_credentials')
              .update({ email: formAdminEmail })
              .eq('tenant_id', editingTenant.id);

            if (credentialError) throw credentialError;
          }
        }
      // --- Criando empresa nova ---
      } else {
        // Criar novo tenant
        const { data: newTenant, error: insertError } = await supabase
          .from('tenants')
          .insert(tenantData)
          .select()
          .single();

        if (insertError) throw insertError;
        tenantId = newTenant.id;

        if (formAffiliateId) {
          const { error: affErr } = await supabase.rpc('platform_affiliate_attach_tenant' as any, {
            _tenant_id: tenantId, _affiliate_id: formAffiliateId, _phone: formContactPhone || null, _instagram: formInstagram || null,
          });
          if (affErr) console.error('Erro ao vincular afiliado:', affErr);
        }

        // Manter o registro de login sem persistir a senha do formulário.
        const { error: credentialError } = await supabase
          .from('tenant_credentials')
          .insert({
            tenant_id: tenantId,
            email: formAdminEmail,
            password_hash: '',
            is_active: true
          });

        if (credentialError) throw credentialError;

        // Chamar Edge Function para criar o usuário admin com o role correto
        const { data: adminData, error: adminError } = await supabase.functions.invoke('create-tenant-admin', {
          body: {
            tenant_id: tenantId,
            email: formAdminEmail,
            password: formAdminPassword,
            role: formAccessType,
          }
        });

        let adminMsg: string | null = null;
        if (adminError) {
          console.error('Erro ao criar admin:', adminError);
          adminMsg = adminError.message;
          try {
            const ctx: any = (adminError as any).context;
            if (ctx && typeof ctx.json === 'function') {
              const body = await ctx.json();
              if (body?.error) adminMsg = body.error;
            }
          } catch { /* ignore */ }
        } else if (adminData && (adminData as any).error) {
          adminMsg = (adminData as any).error;
        }
        if (adminMsg) {
          await loadTenants();
          setError(`Empresa salva, mas o login do administrador não foi criado: ${adminMsg}`);
          return;
        }
        // Login criado: manda as boas-vindas pela Manuela (se tiver WhatsApp com DDD) e monta a mensagem para copiar.
        setWelcomeCopied(false);
        setWelcomeCopyError(null);
        setWelcomeStatus(null);
        if (formContactPhone.replace(/\D/g, '').length >= 10) {
          setWelcomeStatus(await sendWelcome({
            tenant_id: tenantId, phone: formContactPhone, contact_name: formContactName,
            password: formAdminPassword, plan_key: formWelcomePlan || null,
          }));
        } else {
          setWelcomeStatus({ ok: false, text: 'Sem WhatsApp do responsável: as boas-vindas não foram enviadas. Copie a mensagem abaixo.' });
        }
        setWelcomeMessage(`Olá, ${formContactName}! 👋 Seja bem-vinda ao Cartzy!

A conta da *${formName}* já está criada.

🌐 Site: https://app.cartzy.com.br
👤 Login: ${formAdminEmail}
🔑 Senha: ${formAdminPassword}

Vamos agendar nossa reunião de integração para configurar pagamento, frete e ERP. Qual o melhor dia e horário para você?`);
        setFormAdminPassword('');
      }

      setDialogOpen(false);
      await loadTenants();
    } catch (err: any) {
      console.error('Erro ao salvar tenant:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // ===== Seção: Ações da tabela (bloquear e excluir) =====
  /** Liga/desliga o bloqueio da empresa em `tenants.is_blocked` e recarrega a lista. */
  const handleToggleBlock = async (tenant: Tenant) => {
    try {
      const { error: updateError } = await supabase
        .from('tenants')
        .update({ 
          is_blocked: !tenant.is_blocked
        })
        .eq('id', tenant.id);

      if (updateError) throw updateError;

      await loadTenants();
    } catch (err: any) {
      console.error('Erro ao bloquear/desbloquear tenant:', err);
      setError(err.message);
    }
  };

  /**
   * Exclui a empresa depois de confirmar: apaga credenciais, perfis e o tenant (nessa ordem).
   * ATENÇÃO: erros ao apagar credenciais e perfis são ignorados; os usuários de login (auth) não são apagados aqui.
   */
  const handleDeleteTenant = async (tenant: Tenant) => {
    const confirmed = await confirm({
      title: 'Excluir Empresa',
      description: `Tem certeza que deseja excluir a empresa "${tenant.name}"? Esta ação é irreversível e todos os dados associados serão perdidos.`,
      confirmText: 'Excluir',
      cancelText: 'Cancelar',
      variant: 'destructive',
    });

    if (!confirmed) return;

    try {
      setLoading(true);
      setError(null);

      // 1. Deletar credenciais do tenant
      await supabase
        .from('tenant_credentials')
        .delete()
        .eq('tenant_id', tenant.id);

      // 2. Deletar profiles associados
      await supabase
        .from('profiles')
        .delete()
        .eq('tenant_id', tenant.id);

      // 3. Deletar o tenant
      const { error: deleteError } = await supabase
        .from('tenants')
        .delete()
        .eq('id', tenant.id);

      if (deleteError) throw deleteError;

      // Limpar localStorage se era o tenant preview ativo
      const previewTenantId = localStorage.getItem('previewTenantId');
      if (previewTenantId === tenant.id) {
        localStorage.removeItem('previewTenantId');
      }

      await loadTenants();
    } catch (err: any) {
      console.error('Erro ao excluir tenant:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // ===== Seção: Selos e cálculos de situação/prazo =====
  /** Situação de acesso da empresa: bloqueada, inativa, assinatura/teste ativo ou expirado, ou ativa sem prazo. */
  const getAccessStatus = (tenant: Tenant): string => {
    if (tenant.is_blocked) return 'blocked';
    if (!tenant.is_active) return 'inactive';
    
    const now = new Date();
    if (tenant.subscription_ends_at) {
      const subEnd = new Date(tenant.subscription_ends_at);
      if (subEnd > now) return 'subscription_active';
      return 'subscription_expired';
    }
    if (tenant.trial_ends_at) {
      const trialEnd = new Date(tenant.trial_ends_at);
      if (trialEnd > now) return 'trial_active';
      return 'trial_expired';
    }
    return 'active';
  };

  /** Dias que faltam até a data informada (null = sem prazo). */
  const getDaysRemaining = (subscriptionEndsAt: string | null): number | null => {
    if (!subscriptionEndsAt) return null;
    const endDate = new Date(subscriptionEndsAt);
    const now = new Date();
    return differenceInDays(endDate, now);
  };

  /** Selo colorido da situação de acesso. */
  const getStatusBadge = (status: string) => {
    const variants: Record<string, { variant: any; label: string; icon: any }> = {
      'active': { variant: 'default', label: 'Ativo', icon: CheckCircle },
      'trial_active': { variant: 'secondary', label: 'Trial', icon: Calendar },
      'subscription_active': { variant: 'default', label: 'Pago', icon: CheckCircle },
      'trial_expired': { variant: 'destructive', label: 'Trial Expirado', icon: XCircle },
      'subscription_expired': { variant: 'destructive', label: 'Assinatura Expirada', icon: XCircle },
      'blocked': { variant: 'destructive', label: 'Bloqueado', icon: Ban },
      'inactive': { variant: 'outline', label: 'Inativo', icon: XCircle },
    };

    const config = variants[status] || variants['active'];
    const Icon = config.icon;

    return (
      <Badge variant={config.variant} className="gap-1">
        <Icon className="h-3 w-3" />
        {config.label}
      </Badge>
    );
  };

  /** Selo colorido do plano (trial, basic, pro, enterprise). */
  const getPlanBadge = (planType: string | null) => {
    const plan = planType || 'trial';
    const planColors: Record<string, string> = {
      trial_teste: 'bg-blue-100 text-blue-800 border-blue-200',
      trial: 'bg-blue-100 text-blue-800 border-blue-200',
      basic: 'bg-gray-100 text-gray-800 border-gray-200',
      pro: 'bg-purple-100 text-purple-800 border-purple-200',
      enterprise: 'bg-amber-100 text-amber-800 border-amber-200',
    };
    return (
      <Badge variant="outline" className={planColors[plan] || planColors.trial}>
        {plan}
      </Badge>
    );
  };

  /** Selo do prazo: ilimitado, expirado, crítico (até 5 dias), atenção (até 10) ou ok. */
  const getPrazoBadge = (tenant: Tenant) => {
    // Super admin (trial ilimitado)
    if (tenant.plan_type === 'trial' && !tenant.subscription_ends_at && !tenant.trial_ends_at) {
      return (
        <Badge variant="secondary" className="gap-1">
          <CheckCircle className="h-3 w-3" />
          Ilimitado
        </Badge>
      );
    }

    const daysRemaining = getDaysRemaining(tenant.subscription_ends_at || tenant.trial_ends_at);

    if (daysRemaining === null) {
      return (
        <Badge variant="secondary" className="gap-1">
          <CheckCircle className="h-3 w-3" />
          Ilimitado
        </Badge>
      );
    }

    if (daysRemaining <= 0) {
      return (
        <Badge variant="destructive" className="gap-1">
          <XCircle className="h-3 w-3" />
          Expirado
        </Badge>
      );
    }

    if (daysRemaining <= 5) {
      return (
        <Badge variant="destructive" className="gap-1">
          <AlertTriangle className="h-3 w-3" />
          {daysRemaining} {daysRemaining === 1 ? 'dia' : 'dias'}
        </Badge>
      );
    }

    if (daysRemaining <= 10) {
      return (
        <Badge variant="outline" className="gap-1 bg-amber-50 text-amber-700 border-amber-200">
          <Clock className="h-3 w-3" />
          {daysRemaining} dias
        </Badge>
      );
    }

    return (
      <Badge variant="outline" className="gap-1 bg-emerald-50 text-emerald-700 border-emerald-200">
        <CheckCircle className="h-3 w-3" />
        {daysRemaining} dias
      </Badge>
    );
  };

  // ===== Seção: Filtros da lista =====
  // Aplica a aba (Cartzy x Fluxo de Envio), a busca por texto e os filtros de situação e prazo.
  const filteredTenants = tenants.filter(tenant => {
    // Filtro por aba (Cartzy x Fluxo de Envio)
    const isFluxo = fluxoTenantIds.has(tenant.id);
    if (activeTab === 'fluxo' && !isFluxo) return false;
    if (activeTab === 'cartzy' && isFluxo) return false;

    // Filtro de busca por texto
    if (searchTerm) {
      const search = searchTerm.toLowerCase();
      const credential = getTenantCredential(tenant.id);
      const matchesSearch = (
        tenant.name.toLowerCase().includes(search) ||
        tenant.slug.toLowerCase().includes(search) ||
        (tenant.email && tenant.email.toLowerCase().includes(search)) ||
        (tenant.admin_email && tenant.admin_email.toLowerCase().includes(search)) ||
        (credential && credential.email.toLowerCase().includes(search))
      );
      if (!matchesSearch) return false;
    }

    // Filtro de status
    if (filterStatus !== 'all') {
      const isBlocked = tenant.is_blocked === true;
      const isActive = tenant.is_active && !isBlocked;
      const days = getDaysRemaining(tenant.subscription_ends_at || tenant.trial_ends_at);
      const isExpired = days !== null && days <= 0;

      switch (filterStatus) {
        case 'active':
          if (!isActive || isExpired) return false;
          break;
        case 'inactive':
          if (isActive || isBlocked) return false;
          break;
        case 'blocked':
          if (!isBlocked) return false;
          break;
        case 'expired':
          if (!isExpired) return false;
          break;
        case 'awaiting':
          // Contratação direta sem pagamento (inclui expiradas após 7 dias, que nunca são apagadas)
          if (!['aguardando_pagamento', 'expirado'].includes((tenant as any).signup_status)) return false;
          break;
      }
    }

    // Filtro de prazo (dias)
    if (filterPrazo !== 'all') {
      const days = getDaysRemaining(tenant.subscription_ends_at || tenant.trial_ends_at);
      
      switch (filterPrazo) {
        case 'expired':
          if (days === null || days > 0) return false;
          break;
        case 'critical':
          if (days === null || days <= 0 || days > 5) return false;
          break;
        case 'warning':
          if (days === null || days <= 5 || days > 10) return false;
          break;
        case 'ok':
          if (days === null || days <= 10) return false;
          break;
        case 'unlimited':
          if (days !== null) return false;
          break;
      }
    }

    return true;
  });

  // ===== Seção: Estatísticas e faturamento =====
  // Estatísticas
  const cartzyTenants = tenants.filter(t => !fluxoTenantIds.has(t.id));
  const fluxoTenants = tenants.filter(t => fluxoTenantIds.has(t.id));

  const getTenantStats = (list: Tenant[]) => ({
    total: list.length,
    active: list.filter(t => t.is_active && !t.is_blocked).length,
    inactive: list.filter(t => !t.is_active || t.is_blocked).length,
    expired: list.filter(t => {
      const days = getDaysRemaining(t.subscription_ends_at || t.trial_ends_at);
      return days !== null && days <= 0;
    }).length,
  });

  const totalStats = getTenantStats(tenants);

  // Valor mensal de cada assinatura: o cadastrado na empresa ou, sem ele, o preço do produto
  // (Combo Live + Grupos = R$ 499; só Live ou só Grupos de WhatsApp = R$ 299).
  const valorMensal = (t: Tenant) => {
    // valor cadastrado vale sempre, inclusive 0 (conta da casa / cortesia)
    if (t.monthly_fee !== null && t.monthly_fee !== undefined && !Number.isNaN(Number(t.monthly_fee))) return Number(t.monthly_fee);
    const live = !!t.enable_live;
    const grupos = !!t.enable_sendflow;
    if (live && grupos) return 499;
    if (live || grupos) return 299;
    return 0;
  };
  const produtoDe = (t: Tenant) => (t.enable_live && t.enable_sendflow ? 'combo' : t.enable_live ? 'live' : t.enable_sendflow ? 'grupos' : 'nenhum');
  // Assinaturas ativas: empresa ativa, sem bloqueio, fora do teste e com prazo em dia (sem prazo = conta interna, fica de fora)
  const pagantes = tenants.filter(t => {
    if (!t.is_active || t.is_blocked) return false;
    if (!t.plan_type || t.plan_type === 'trial_teste' || t.plan_type === 'trial') return false;
    const days = getDaysRemaining(t.subscription_ends_at || t.trial_ends_at);
    return days !== null && days > 0;
  });
  const PLANOS_MENSAIS = new Set(['basic']); // Pro (semestral) e Enterprise (anual) já foram pagos adiantado
  const mensais = pagantes.filter(t => PLANOS_MENSAIS.has(t.plan_type || ''));
  // Total mensal de assinaturas: todas as ativas (mensais + semestrais/anuais pelo valor do mês)
  const faturamentoMensal = pagantes.reduce((s, t) => s + valorMensal(t), 0);
  // Previsto no mês: só as mensais; semestrais e anuais já foram recebidos e não entram
  const faturamentoPrevistoMes = mensais.reduce((s, t) => s + valorMensal(t), 0);
  const contaProduto = (lista: Tenant[]) => {
    const c = { combo: 0, live: 0, grupos: 0 };
    lista.forEach(t => { const p = produtoDe(t); if (p !== 'nenhum') c[p] += 1; });
    return `${c.combo} combo · ${c.live} live · ${c.grupos} grupos`;
  };
  const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const hoje = new Date();
  const nomeMes = hoje.toLocaleDateString('pt-BR', { month: 'long' });
  const cartzyStats = getTenantStats(cartzyTenants);
  const fluxoStats = getTenantStats(fluxoTenants);

  // Mantém compatibilidade com variáveis anteriores
  const totalEmpresas = totalStats.total;
  const empresasAtivas = totalStats.active;
  const empresasInativas = totalStats.inactive;
  const empresasExpiradas = totalStats.expired;

  // Quem não é super_admin vê só o aviso de acesso restrito.
  if (profile?.role !== 'super_admin') {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Card className="w-full max-w-md">
          <CardContent className="pt-6 text-center">
            <AlertTriangle className="h-12 w-12 mx-auto text-destructive mb-4" />
            <h2 className="text-lg font-semibold mb-2">Acesso Restrito</h2>
            <p className="text-muted-foreground">
              Esta página é restrita a administradores do sistema.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Building2 className="h-6 w-6" />
            Empresas Cadastradas
          </h1>
          <p className="text-muted-foreground">Gerencie todas as empresas do sistema</p>
        </div>
        {/* Botões do topo: atualizar, pré-cadastros, links recorrentes e nova empresa */}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={loadTenants} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
          <OnboardingRequestsDialog onTenantCreated={loadTenants} />
          <RecurringLinksDialog />
          <Dialog open={dialogOpen} onOpenChange={(open) => {
            setDialogOpen(open);
            if (!open) {
              setFormAdminPassword('');
              setShowAdminPassword(false);
            }
          }}>
            <DialogTrigger asChild>
              <Button onClick={() => handleOpenDialog()}>
                <Plus className="h-4 w-4 mr-2" />
                Nova Empresa
              </Button>
            </DialogTrigger>
            {/* Janela do formulário: não fecha clicando fora nem com Esc */}
            <DialogContent
              className="max-w-2xl max-h-[90vh] overflow-y-auto"
              onInteractOutside={(e) => e.preventDefault()}
              onPointerDownOutside={(e) => e.preventDefault()}
              onEscapeKeyDown={(e) => e.preventDefault()}
            >
              <DialogHeader>
                <DialogTitle>
                  {editingTenant ? 'Editar Empresa' : 'Nova Empresa'}
                </DialogTitle>
                <DialogDescription>
                  Preencha os dados da empresa e defina o prazo de acesso
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label htmlFor="name">Nome da Empresa *</Label>
                  <Input
                    id="name"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Loja da Maria"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="email">E-mail da Empresa</Label>
                  <Input
                    id="email"
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="contato@empresa.com"
                  />
                </div>

                {/* Upload de Logo */}
                <div className="border rounded-lg p-4 space-y-4 bg-muted/30">
                  <div className="flex items-center gap-2">
                    <Image className="h-4 w-4 text-primary" />
                    <Label className="font-semibold">Logo da Empresa</Label>
                  </div>
                  
                  {formLogoUrl ? (
                    <div className="flex items-center gap-4">
                      <img 
                        src={formLogoUrl} 
                        alt="Logo" 
                        className="h-16 w-16 object-contain border rounded"
                      />
                      <div className="flex flex-col gap-2">
                        <p className="text-sm text-muted-foreground">Logo atual</p>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          onClick={removeLogo}
                        >
                          <Trash2 className="h-4 w-4 mr-1" />
                          Remover
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Input
                        ref={logoInputRef}
                        id="logo"
                        type="file"
                        accept="image/*"
                        onChange={handleLogoUpload}
                        disabled={uploadingLogo}
                        className="flex-1"
                      />
                      {uploadingLogo && <Loader2 className="h-4 w-4 animate-spin" />}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    A logo aparecerá no checkout público. Tamanho máximo: 2MB
                  </p>
                </div>

                {/* Credenciais de Acesso */}
                <div className="border rounded-lg p-4 space-y-4 bg-muted/30">
                  <div className="flex items-center gap-2">
                    <Key className="h-4 w-4 text-primary" />
                    <Label className="font-semibold">Credenciais de Acesso</Label>
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="admin_email">Email do Administrador *</Label>
                    <Input
                      id="admin_email"
                      name="tenant-admin-email"
                      type="email"
                      autoComplete="off"
                      value={formAdminEmail}
                      onChange={(e) => setFormAdminEmail(e.target.value)}
                      placeholder="admin@empresa.com"
                    />
                    <p className="text-xs text-muted-foreground">
                      Este será o usuário para login no sistema
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="admin_password">
                      Senha do Administrador {!editingTenant && '*'}
                    </Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        id="admin_password"
                        type={showAdminPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={formAdminPassword}
                        onChange={(e) => { setPasswordAuto(false); setFormAdminPassword(e.target.value); }}
                        placeholder={editingTenant ? "Deixe em branco para manter a atual" : "Senha de acesso"}
                        className="flex-1 min-w-32"
                      />
                      {!editingTenant && (
                        <Button type="button" variant="outline" onClick={() => { setPasswordAuto(true); setFormAdminPassword(generateAdminPassword(formContactName, formName)); }}>
                          <RefreshCw className="h-4 w-4 mr-2" />
                          Gerar nova
                        </Button>
                      )}
                      <Button type="button" variant="outline" size="icon" aria-label={showAdminPassword ? 'Ocultar senha' : 'Mostrar senha'} title={showAdminPassword ? 'Ocultar senha' : 'Mostrar senha'} onClick={() => setShowAdminPassword((shown) => !shown)}>
                        {showAdminPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                    </div>
                    {editingTenant && (
                      <p className="text-xs text-muted-foreground">
                        Deixe em branco para manter a senha atual
                      </p>
                    )}
                  </div>
                </div>

                {/* Tipo de Acesso */}
                <div className="border rounded-lg p-4 space-y-4 bg-primary/5">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-primary" />
                    <Label className="font-semibold">Tipo de Acesso</Label>
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="access_type">Nível de Permissão</Label>
                    <select
                      id="access_type"
                      value={formAccessType}
                      onChange={(e) => setFormAccessType(e.target.value as 'tenant_admin' | 'super_admin')}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    >
                      <option value="tenant_admin">Empresa (tenant_admin) - Acesso limitado</option>
                      <option value="super_admin">Super Admin - Acesso total</option>
                    </select>
                    <p className="text-xs text-muted-foreground">
                      {formAccessType === 'super_admin' 
                        ? '⚠️ Super Admin tem acesso total ao sistema e não possui limite de tempo'
                        : 'Empresa terá acesso apenas aos dados do próprio tenant com contagem de dias'
                      }
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="contact_name">Nome do Responsável</Label>
                    <Input
                      id="contact_name"
                      value={formContactName}
                      onChange={(e) => setFormContactName(e.target.value)}
                      placeholder="João Silva"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="contact_phone">Telefone</Label>
                    <Input
                      id="contact_phone"
                      value={formContactPhone}
                      onChange={(e) => setFormContactPhone(e.target.value)}
                      placeholder="(11) 99999-9999"
                    />
                  </div>
                </div>

                {!editingTenant && (
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="instagram_lookup">@ do Instagram</Label>
                      <Input id="instagram_lookup" value={formInstagram} onChange={(e) => setFormInstagram(e.target.value)} placeholder="@loja" />
                    </div>
                    <AffiliateSelect key={affKey} value={formAffiliateId} onChange={setFormAffiliateId} phone={formContactPhone} instagram={formInstagram} />
                  </div>
                )}

                {editingTenant && (
                  <AffiliateSelect key={affKey} value={formAffiliateId} onChange={setFormAffiliateId} />
                )}

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="trial_days">Prazo de Acesso (dias)</Label>
                    <Input
                      id="trial_days"
                      type="number"
                      value={formTrialDays}
                      onChange={(e) => setFormTrialDays(e.target.value)}
                      placeholder="30"
                    />
                    <p className="text-xs text-muted-foreground">
                      Quantos dias a empresa terá acesso ao sistema
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="plan">Plano</Label>
                    <select
                      id="plan"
                      value={formPlan}
                      onChange={(e) => handlePlanChange(e.target.value)}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    >
                      <option value="trial_teste">Trial Teste (7 dias)</option>
                      <option value="basic">Basic (31 dias)</option>
                      <option value="pro">Pro (185 dias)</option>
                      <option value="enterprise">Enterprise (368 dias)</option>
                    </select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="monthly_fee">Valor mensal (R$)</Label>
                    <Input
                      id="monthly_fee"
                      inputMode="decimal"
                      placeholder="Ex.: 299,00"
                      value={formMonthlyFee}
                      onChange={(e) => setFormMonthlyFee(e.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">
                      Quanto a empresa paga por mês. Em branco, vale o preço do produto: Combo R$ 499, só Live ou só Grupos R$ 299. Use 0 para conta sem cobrança.
                    </p>
                  </div>

                  {!editingTenant && (
                    <div className="space-y-2">
                      <Label htmlFor="welcome_plan">Boas-vindas pela Manuela</Label>
                      <select
                        id="welcome_plan"
                        value={formWelcomePlan}
                        onChange={(e) => setFormWelcomePlan(e.target.value)}
                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      >
                        {WELCOME_PRODUCTS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                        <option value="">Só o acesso, sem link de pagamento</option>
                      </select>
                      <p className="text-xs text-muted-foreground">
                        Ao criar, a Manuela manda o acesso pelo WhatsApp do responsável e, 5 minutos depois, o link de pagamento deste produto.
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="is_active">Empresa Ativa</Label>
                    <p className="text-xs text-muted-foreground">
                      Se desativada, ninguém poderá acessar
                    </p>
                  </div>
                  <Switch
                    id="is_active"
                    checked={formIsActive}
                    onCheckedChange={setFormIsActive}
                  />
                </div>

                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="is_blocked">Bloquear Empresa</Label>
                    <p className="text-xs text-muted-foreground">
                      Bloqueio manual do sistema
                    </p>
                  </div>
                  <Switch
                    id="is_blocked"
                    checked={formIsBlocked}
                    onCheckedChange={setFormIsBlocked}
                  />
                </div>

                {formIsBlocked && (
                  <div className="space-y-2">
                    <Label htmlFor="blocked_reason">Motivo do Bloqueio</Label>
                    <Textarea
                      id="blocked_reason"
                      value={formBlockedReason}
                      onChange={(e) => setFormBlockedReason(e.target.value)}
                      placeholder="Informe o motivo do bloqueio..."
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="notes">Observações</Label>
                  <Textarea
                    id="notes"
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="Observações internas sobre essa empresa..."
                  />
                </div>
              </div>

              {/* Erro ao salvar */}
              {error && (
                <Alert variant="destructive" className="mb-4">
                  <XCircle className="h-4 w-4" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              {/* Botões Cancelar / Salvar */}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => {
                  setDialogOpen(false);
                  setFormAdminPassword('');
                  setShowAdminPassword(false);
                }}>
                  Cancelar
                </Button>
                <Button onClick={handleSave} disabled={!formName || loading}>
                  {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  {editingTenant ? 'Salvar Alterações' : 'Criar Empresa'}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          {/* Janela "Empresa criada com sucesso": resultado das boas-vindas e mensagem para copiar */}
          <Dialog open={welcomeMessage !== null} onOpenChange={(open) => {
            if (!open) {
              setWelcomeMessage(null);
              setWelcomeCopied(false);
              setWelcomeCopyError(null);
            }
          }}>
            <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto" onInteractOutside={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
              <DialogHeader>
                <DialogTitle>Empresa criada com sucesso</DialogTitle>
                <DialogDescription>Mensagem de boas-vindas</DialogDescription>
              </DialogHeader>
              {welcomeStatus && <Alert variant={welcomeStatus.ok ? 'default' : 'destructive'}><AlertDescription>{welcomeStatus.text}</AlertDescription></Alert>}
              <Textarea aria-label="Mensagem de boas-vindas" value={welcomeMessage ?? ''} readOnly className="min-h-72" />
              {welcomeCopyError && <Alert variant="destructive"><AlertDescription>{welcomeCopyError}</AlertDescription></Alert>}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setWelcomeMessage(null)}>Fechar</Button>
                <Button onClick={async () => {
                  if (!welcomeMessage) return;
                  try {
                    await navigator.clipboard.writeText(welcomeMessage);
                    setWelcomeCopied(true);
                    setWelcomeCopyError(null);
                  } catch {
                    setWelcomeCopyError('Não foi possível copiar a mensagem. Selecione o texto e copie manualmente.');
                  }
                }}>
                  <Copy className="h-4 w-4 mr-2" />
                  {welcomeCopied ? 'Mensagem copiada' : 'Copiar mensagem'}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          {/* Janela de reenvio das boas-vindas (botão de avião na tabela) */}
          <WelcomeResendDialog tenant={resendTenant} onClose={() => setResendTenant(null)} />
        </div>
      </div>

      {/* Estatísticas */}
      {/* Cartões: previsto no mês, assinaturas, total, ativas, inativas e expiradas (os de valores começam ocultos) */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Previsto em {nomeMes}</p>
                <p className="text-2xl font-bold tabular-nums">{showForecast ? brl(faturamentoPrevistoMes) : 'R$ •••••'}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  {mensais.length} mensais · {contaProduto(mensais)}
                </p>
              </div>
              <button
                type="button"
                onClick={toggleForecast}
                className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                aria-label={showForecast ? 'Ocultar previsão do mês' : 'Mostrar previsão do mês'}
                title={showForecast ? 'Ocultar previsão do mês' : 'Mostrar previsão do mês'}
              >
                {showForecast ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Assinaturas (mensal)</p>
                <p className="text-2xl font-bold tabular-nums">{showRevenue ? brl(faturamentoMensal) : 'R$ •••••'}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  {pagantes.length} ativas · {pagantes.length - mensais.length} semestrais/anuais
                </p>
              </div>
              <button
                type="button"
                onClick={toggleRevenue}
                className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                aria-label={showRevenue ? 'Ocultar faturamento' : 'Mostrar faturamento'}
                title={showRevenue ? 'Ocultar faturamento' : 'Mostrar faturamento'}
              >
                {showRevenue ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total</p>
                <p className="text-2xl font-bold">{totalEmpresas}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Cartzy {cartzyStats.total} · Fluxo {fluxoStats.total}
                </p>
              </div>
              <Building2 className="h-8 w-8 text-primary/30" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Ativas</p>
                <p className="text-2xl font-bold text-emerald-600">{empresasAtivas}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Cartzy {cartzyStats.active} · Fluxo {fluxoStats.active}
                </p>
              </div>
              <CheckCircle className="h-8 w-8 text-emerald-500/30" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Inativas</p>
                <p className="text-2xl font-bold text-gray-500">{empresasInativas}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Cartzy {cartzyStats.inactive} · Fluxo {fluxoStats.inactive}
                </p>
              </div>
              <XCircle className="h-8 w-8 text-gray-400/30" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Expiradas</p>
                <p className="text-2xl font-bold text-destructive">{empresasExpiradas}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Cartzy {cartzyStats.expired} · Fluxo {fluxoStats.expired}
                </p>
              </div>
              <AlertTriangle className="h-8 w-8 text-destructive/30" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Lista de Empresas */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-4">
            {/* Abas Cartzy x Fluxo de Envio */}
            <div className="inline-flex items-center rounded-lg border border-border bg-muted p-1 self-start">
              {([
                { key: 'cartzy', label: 'Cartzy', count: tenants.filter(t => !fluxoTenantIds.has(t.id)).length },
                { key: 'fluxo', label: 'Fluxo de Envio', count: tenants.filter(t => fluxoTenantIds.has(t.id)).length },
              ] as const).map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors ${
                    activeTab === tab.key
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tab.label}
                  <span className="ml-2 text-xs opacity-70">({tab.count})</span>
                </button>
              ))}
            </div>

            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div>
                <CardTitle>Lista de Empresas</CardTitle>
                <CardDescription>
                  {filteredTenants.length} empresa{filteredTenants.length !== 1 ? 's' : ''} encontrada{filteredTenants.length !== 1 ? 's' : ''}
                </CardDescription>
              </div>
              <div className="relative w-full md:w-64">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Buscar empresa..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9"
                />
              </div>
            </div>
            
            {/* Filtros */}
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="flex items-center gap-2">
                <Label htmlFor="filter-status" className="text-sm whitespace-nowrap">Status:</Label>
                <select
                  id="filter-status"
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
                  className="flex h-9 w-full sm:w-40 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                >
                  <option value="all">Todos</option>
                  <option value="active">Ativas</option>
                  <option value="inactive">Inativas</option>
                  <option value="blocked">Bloqueadas</option>
                  <option value="expired">Expiradas</option>
                  <option value="awaiting">Aguardando pagamento</option>
                </select>
              </div>
              
              <div className="flex items-center gap-2">
                <Label htmlFor="filter-prazo" className="text-sm whitespace-nowrap">Prazo:</Label>
                <select
                  id="filter-prazo"
                  value={filterPrazo}
                  onChange={(e) => setFilterPrazo(e.target.value as typeof filterPrazo)}
                  className="flex h-9 w-full sm:w-44 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                >
                  <option value="all">Todos</option>
                  <option value="expired">Expirado (0 dias)</option>
                  <option value="critical">Crítico (1-5 dias)</option>
                  <option value="warning">Atenção (6-10 dias)</option>
                  <option value="ok">OK (+10 dias)</option>
                  <option value="unlimited">Ilimitado</option>
                </select>
              </div>

              {(filterStatus !== 'active' || filterPrazo !== 'all') && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setFilterStatus('active');
                    setFilterPrazo('all');
                  }}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <XCircle className="h-4 w-4 mr-1" />
                  Limpar filtros
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {error && (
            <Alert variant="destructive" className="mb-4">
              <XCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {/* Carregando / lista vazia / tabela de empresas */}
          {loading && tenants.length === 0 ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : filteredTenants.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              Nenhuma empresa encontrada
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Empresa</TableHead>
                    <TableHead>Credenciais</TableHead>
                    <TableHead className="text-center">Status</TableHead>
                    <TableHead className="text-center">Plano</TableHead>
                    <TableHead className="text-center">Prazo</TableHead>
                    <TableHead className="text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredTenants.map((tenant) => {
                    const accessStatus = getAccessStatus(tenant);
                    const credential = getTenantCredential(tenant.id);
                    const showPassword = showPasswords[tenant.id];
                    
                    return (
                      <TableRow key={tenant.id}>
                        <TableCell>
                          <div>
                            <p className="font-medium">{tenant.name}</p>
                            {['aguardando_pagamento', 'expirado'].includes((tenant as any).signup_status) && (
                              <Badge variant={(tenant as any).signup_status === 'expirado' ? 'destructive' : 'outline'} className="mt-1">
                                {(tenant as any).signup_status === 'expirado' ? 'Contratação expirada' : 'Aguardando pagamento'}
                              </Badge>
                            )}
                            <p className="text-xs text-muted-foreground">{tenant.slug}</p>
                            {tenant.affiliate_id && (
                              <p className="text-xs font-medium text-primary mt-1">
                                Indicado por {affiliateNames[tenant.affiliate_id] || 'afiliado'}
                              </p>
                            )}
                            {tenant.email && (
                              <p className="text-xs text-muted-foreground mt-1">{tenant.email}</p>
                            )}
                          </div>
                        </TableCell>
                        {/* Coluna Credenciais: e-mail do login e "senha" */}
                        <TableCell>
                          {credential ? (
                            <div className="space-y-1">
                              <div className="text-sm font-medium flex items-center gap-1">
                                <Key className="h-3 w-3 text-muted-foreground" />
                                {credential.email}
                              </div>
                              <div className="flex items-center gap-1">
                                {/* ATENÇÃO: password_hash hoje é sempre gravado vazio, então o botão de olho não mostra senha nenhuma */}
                                <span className="text-xs font-mono bg-muted px-1 py-0.5 rounded">
                                  {showPassword ? credential.password_hash : '••••••••'}
                                </span>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-5 w-5 p-0"
                                  onClick={() => togglePassword(tenant.id)}
                                >
                                  {showPassword ? (
                                    <EyeOff className="h-3 w-3" />
                                  ) : (
                                    <Eye className="h-3 w-3" />
                                  )}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <span className="text-muted-foreground text-sm">
                              {tenant.admin_email || 'Sem credencial'}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-center">
                          {getStatusBadge(accessStatus)}
                        </TableCell>
                        <TableCell className="text-center">
                          {getPlanBadge(tenant.plan_type)}
                        </TableCell>
                        <TableCell className="text-center">
                          {getPrazoBadge(tenant)}
                        </TableCell>
                        {/* Ações: editar, enviar boas-vindas, bloquear/desbloquear e excluir */}
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleOpenDialog(tenant)}
                            >
                              <Edit className="h-3 w-3" />
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              title="Enviar boas-vindas pela Manuela"
                              onClick={() => setResendTenant(tenant)}
                            >
                              <Send className="h-3 w-3" />
                            </Button>
                            <Button
                              size="sm"
                              variant={tenant.is_blocked ? 'default' : 'destructive'}
                              onClick={() => handleToggleBlock(tenant)}
                            >
                              {tenant.is_blocked ? (
                                <CheckCircle className="h-3 w-3" />
                              ) : (
                                <Ban className="h-3 w-3" />
                              )}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive hover:text-destructive hover:bg-destructive/10"
                              onClick={() => handleDeleteTenant(tenant)}
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {confirmDialogElement}
    </div>
  );
}
