// CPF obrigatório para marcar pedido como pago à mão: sem ele a nota fiscal não sai no ERP (Bling/Olist).
// No checkout e na Loja da Live o CPF já é exigido; este é o caminho do painel, que não passa por lá.
import { supabaseTenant } from '@/lib/supabase-tenant';
import { normalizeForStorage } from '@/lib/phone-utils';
import { validCpf } from '@/lib/live-shop';

export const AVISO_SEM_CPF = {
  title: 'Falta o CPF da cliente',
  description: 'Para marcar como pago, preencha o CPF no cadastro da cliente (menu Clientes). Sem CPF a nota fiscal não é gerada.',
  variant: 'destructive' as const,
};

/** true quando o cadastro da cliente (pelo telefone do pedido) tem CPF válido ou CNPJ. Se a consulta falhar, não trava. */
export async function clienteTemCpf(phone: string | null | undefined): Promise<boolean> {
  const raw = String(phone || '').trim();
  if (!raw) return false;
  const phones = [...new Set([raw, normalizeForStorage(raw)].filter(Boolean))];
  const { data, error } = await supabaseTenant.from('customers').select('cpf').in('phone', phones);
  if (error) return true;
  return ((data || []) as Array<{ cpf: string | null }>).some((c) => {
    const d = String(c.cpf || '').replace(/\D/g, '');
    return d.length === 14 || validCpf(d);
  });
}
