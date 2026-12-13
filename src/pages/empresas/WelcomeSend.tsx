/**
 * Envio das boas-vindas para uma empresa (loja) nova ou já criada, pela atendente "Manuela" no WhatsApp.
 * Quem usa: a tela de Empresas (src/pages/empresas/Index.tsx) — ao criar a empresa e no botão de reenviar.
 * Chama a Edge Function `tenant-welcome`, que manda a 1ª mensagem com o acesso e agenda o link de pagamento
 * do produto escolhido para 5 minutos depois. A senha só passa direto para a mensagem; não é gravada aqui.
 */
// Boas-vindas pela Manuela: 1ª mensagem com o acesso na hora e o link de pagamento do produto 5 min depois.
import { useEffect, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/** Produtos que podem ir no link de pagamento das boas-vindas (o valor é a chave do plano). */
export const WELCOME_PRODUCTS = [
  { value: 'live', label: 'Sistema Live (R$ 299)' },
  { value: 'grupos_vip', label: 'Sistema de Grupos VIP (R$ 299)' },
  { value: 'completo', label: 'Pacote Completo (R$ 499)' },
] as const;

/** Resultado do envio para mostrar na tela: deu certo ou não + texto explicando. */
export type WelcomeResult = { ok: boolean; text: string };

// Formata um horário ISO como "HH:MM" no fuso de Brasília.
const hora = (iso: string) =>
  new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

/** Chama o servidor; a senha só passa direto para a mensagem, nunca é gravada. */
export async function sendWelcome(body: {
  tenant_id: string; phone: string; contact_name: string; plan_key: string | null;
  password?: string; regenerate?: boolean;
}): Promise<WelcomeResult> {
  // Chama a função; se ela devolver erro HTTP, tenta ler a mensagem de erro do corpo da resposta.
  const { data, error } = await supabase.functions.invoke('tenant-welcome', { body });
  let detail: any = data;
  if (error) {
    detail = null;
    try {
      const ctx: any = (error as any).context;
      if (ctx && typeof ctx.json === 'function') detail = await ctx.json();
    } catch { /* ignore */ }
    return { ok: false, text: `Boas-vindas não enviadas: ${detail?.error || error.message}` };
  }
  // Não enviou: avisa e, se a senha já foi trocada, orienta a enviar de novo.
  if (!detail?.sent) {
    const extra = detail?.password_changed ? ' A senha já foi trocada; use "Enviar boas-vindas" de novo.' : '';
    return { ok: false, text: `Boas-vindas não enviadas: ${detail?.error || 'erro desconhecido'}.${extra}` };
  }
  // Enviou a mensagem, mas o link de pagamento falhou ou não foi pedido.
  if (detail.payment_error) return { ok: false, text: `Boas-vindas enviadas pela Manuela, mas o link de pagamento não foi agendado: ${detail.payment_error}` };
  return {
    ok: true,
    text: detail.payment_at
      ? `Boas-vindas enviadas pela Manuela. O link de pagamento sai às ${hora(detail.payment_at)}.`
      : 'Boas-vindas enviadas pela Manuela (sem link de pagamento).',
  };
}

/** Reenvio para empresa já criada: gera senha nova no padrão e manda as duas mensagens. */
/** Janela "Enviar boas-vindas" para empresa já existente. Recebe a empresa (ou null = fechada) e onClose. */
export function WelcomeResendDialog({ tenant, onClose }: {
  tenant: { id: string; name: string; billing_phone?: string | null } | null; onClose: () => void;
}) {
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [plan, setPlan] = useState('live');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<WelcomeResult | null>(null);

  // Ao abrir para uma empresa, limpa o formulário e preenche o WhatsApp de cobrança dela.
  useEffect(() => {
    if (!tenant) return;
    setContactName('');
    setPhone(tenant.billing_phone || '');
    setPlan('live');
    setResult(null);
  }, [tenant]);

  // Botão Enviar: sempre gera senha nova (regenerate: true) e manda as boas-vindas.
  const enviar = async () => {
    if (!tenant) return;
    setSending(true);
    setResult(await sendWelcome({
      tenant_id: tenant.id, phone, contact_name: contactName, plan_key: plan || null, regenerate: true,
    }));
    setSending(false);
  };

  return (
    <Dialog open={tenant !== null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Enviar boas-vindas</DialogTitle>
          <DialogDescription>
            {tenant?.name}: gera uma senha nova no padrão (a atual deixa de valer) e a Manuela manda o acesso na hora e o link de pagamento 5 minutos depois.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="wr-name">Nome do responsável</Label>
            <Input id="wr-name" value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="João Silva" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="wr-phone">WhatsApp</Label>
            <Input id="wr-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(11) 99999-9999" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="wr-plan">Link de pagamento</Label>
            <select id="wr-plan" value={plan} onChange={(e) => setPlan(e.target.value)}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
              {WELCOME_PRODUCTS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              <option value="">Não mandar link de pagamento</option>
            </select>
          </div>
          {result && <Alert variant={result.ok ? 'default' : 'destructive'}><AlertDescription>{result.text}</AlertDescription></Alert>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>Fechar</Button>
            <Button onClick={enviar} disabled={sending || !contactName.trim() || phone.replace(/\D/g, '').length < 10 || result?.ok}>
              {sending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
              Enviar
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
