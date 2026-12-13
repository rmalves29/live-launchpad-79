/**
 * Página pública de cadastro pelo Instagram (rota /t/:slug/cadastro-instagram).
 * A cliente informa o @ do Instagram + telefone (WhatsApp) e opcionalmente o nome; com isso os
 * comentários dela nas Lives do Instagram passam a ser reconhecidos como pedidos automaticamente.
 * Usa: visão pública "tenants_public" (dados da loja pelo slug) e a função do banco "public_register_instagram".
 * Não exige login. A marca da loja (logo/cor) também vira a prévia do link compartilhado.
 */
import { useState, useEffect, useLayoutEffect } from 'react';
import { useParams } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, Instagram, CheckCircle2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { Toaster as Sonner } from '@/components/ui/sonner';
import { applyTenantShareMetadata } from '@/lib/tenant-share-metadata';

/** Dados públicos da loja que a página precisa para mostrar logo/nome. */
interface Tenant {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  primary_color: string | null;
}

/** Componente da página: carrega a loja pelo slug da URL e mostra o formulário de cadastro. */
export default function CadastroInstagram() {
  const { slug } = useParams<{ slug: string }>();
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loadingTenant, setLoadingTenant] = useState(true);
  const [tenantError, setTenantError] = useState<string | null>(null);

  const [instagram, setInstagram] = useState('');
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);

  // Do not show the previous store's branding while a different slug is loading.
  const currentTenant = tenant?.slug === (slug || '').trim().toLowerCase() ? tenant : null;
  useLayoutEffect(() => applyTenantShareMetadata(document, currentTenant), [currentTenant]);

  // ===== Seção: Carregar a loja pelo slug da URL =====
  // Busca a loja ativa; "cancelled" evita gravar resultado de um slug antigo se a URL mudar no meio.
  useEffect(() => {
    let cancelled = false;
    const loadTenant = async () => {
      setTenant(null);
      setTenantError(null);
      setLoadingTenant(true);
      let normalizedSlug = '';
      try { normalizedSlug = decodeURIComponent(slug || '').trim().toLowerCase(); } catch {}

      // ATENÇÃO: vários textos desta tela (ex.: "Loja não especificada", "válido", "serão") estão gravados com o caractere
      // de letra quebrada no lugar do "ã"/"á"; a cliente vê o símbolo estranho na tela.
      if (!normalizedSlug) {
        setTenantError('Loja n�o especificada');
        setLoadingTenant(false);
        return;
      }
      try {
        const { data: tenantData, error } = await supabase
          .from('tenants_public')
          .select('id, name, slug, logo_url, primary_color')
          .eq('slug', normalizedSlug)
          .eq('is_active', true)
          .maybeSingle();

        if (cancelled) return;
        if (error) throw error;

        if (!tenantData) {
          setTenantError('Loja n�o encontrada');
        } else {
          setTenant({
            id: tenantData.id,
            name: tenantData.name,
            slug: tenantData.slug,
            logo_url: tenantData.logo_url,
            primary_color: tenantData.primary_color,
          });
        }
      } catch {
        if (cancelled) return;
        setTenantError('Erro ao carregar dados da loja');
      } finally {
        if (!cancelled) setLoadingTenant(false);
      }
    };
    loadTenant();
    return () => { cancelled = true; };
  }, [slug]);

  // ===== Seção: Envio do cadastro =====
  /** Valida @ e telefone, chama a função do banco que vincula Instagram ao telefone e mostra o resultado. */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Limpa o @ e deixa só os dígitos do telefone antes de validar.
    const cleanInstagram = instagram.replace(/^@/, '').trim();
    const cleanPhone = phone.replace(/\D/g, '').trim();

    if (!cleanInstagram) {
      toast.error('Informe seu @ do Instagram');
      return;
    }
    if (!cleanPhone || cleanPhone.length < 10) {
      toast.error('Informe um telefone v�lido');
      return;
    }

    setSubmitting(true);
    // Grava (ou atualiza) o vínculo @ -> telefone desta loja no banco.
    try {
      const { data, error } = await supabase.rpc('public_register_instagram' as any, {
        p_tenant_slug: decodeURIComponent(slug || '').trim().toLowerCase(),
        p_instagram: cleanInstagram,
        p_phone: cleanPhone,
        p_name: name.trim() || null,
      });

      if (error) throw error;

      const result = data as any;
      if (result && !result.success) {
        throw new Error(result.error || 'Erro ao cadastrar');
      }

      if (result?.updated) {
        setSuccess(true);
        toast.success('Cadastro atualizado!');
      } else {
        setSuccess(true);
        toast.success('Cadastro realizado com sucesso!');
      }
    } catch (err: any) {
      console.error('Erro ao cadastrar:', err);
      toast.error(err?.message || 'Erro ao realizar cadastro. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  };

  // ===== Seção: Tela =====
  // Enquanto carrega a loja, mostra só o carregando.
  if (loadingTenant) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Loja não achada ou inativa: mostra a mensagem de erro.
  if (tenantError || !tenant) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-background">
        <p className="text-muted-foreground">{tenantError || 'Loja n�o encontrada'}</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
      <Sonner />
      <div className="w-full max-w-md space-y-6">
        {/* Logo da loja; se não tiver logo, mostra o nome */}
        {tenant.logo_url && (
          <div className="flex justify-center">
            <img
              src={tenant.logo_url}
              alt={tenant.name}
              className="h-20 w-auto object-contain drop-shadow-md"
            />
          </div>
        )}

        {!tenant.logo_url && (
          <h1 className="text-2xl font-bold text-center text-foreground">{tenant.name}</h1>
        )}

        {/* Depois de cadastrar mostra a confirmação; antes, o formulário */}
        {success ? (
          <Card>
            <CardContent className="pt-6 text-center space-y-4">
              <CheckCircle2 className="h-16 w-16 text-primary mx-auto" />
              <div>
                <h2 className="text-xl font-semibold text-foreground">Cadastro realizado!</h2>
                <p className="text-sm text-muted-foreground mt-2">
                  Seu Instagram foi vinculado ao seu telefone com sucesso. Agora seus pedidos da Live ser�o identificados automaticamente.
                </p>
              </div>
              <Button variant="outline" onClick={() => { setSuccess(false); setInstagram(''); setPhone(''); setName(''); }}>
                Cadastrar outro
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader className="text-center">
              <div className="flex justify-center mb-2">
                <div className="p-2 rounded-lg bg-gradient-to-br from-purple-500 to-pink-500">
                  <Instagram className="h-6 w-6 text-white" />
                </div>
              </div>
              <CardTitle>Cadastro Instagram</CardTitle>
              <p className="text-sm text-muted-foreground">
                Vincule seu @ do Instagram ao seu telefone para agilizar seus pedidos nas Lives.
              </p>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
                {/* Campo @ do Instagram */}
                <div className="space-y-2">
                  <Label htmlFor="instagram">@ do Instagram *</Label>
                  <Input
                    id="instagram"
                    placeholder="@seuusuario"
                    value={instagram}
                    onChange={(e) => setInstagram(e.target.value)}
                    required
                  />
                </div>

                {/* Campo telefone (WhatsApp) */}
                <div className="space-y-2">
                  <Label htmlFor="phone">Telefone (WhatsApp) *</Label>
                  <Input
                    id="phone"
                    placeholder="(11) 99999-9999"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </div>

                {/* Campo nome (opcional) */}
                <div className="space-y-2">
                  <Label htmlFor="name">Nome (opcional)</Label>
                  <Input
                    id="name"
                    placeholder="Seu nome"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>

                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  Cadastrar
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
