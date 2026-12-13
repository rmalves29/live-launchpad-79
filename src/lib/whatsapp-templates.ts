/**
 * Arquivo: whatsapp-templates.ts
 * Lê, salva e apaga os modelos de mensagem do WhatsApp da loja (tabela whatsapp_templates).
 * Quem usa: tela de Templates (src/pages/whatsapp/Templates.tsx) e tela do SendFlow (src/pages/sendflow/Index.tsx).
 * Regra: só pode existir UM modelo por tipo em cada loja; ao salvar, os repetidos do mesmo tipo são apagados.
 */
import type { Database } from '@/integrations/supabase/types';
import { getBrasiliaDateTimeISO } from '@/lib/date-utils';
import { supabaseTenant } from '@/lib/supabase-tenant';

/** Tipos de modelo (enum whatsapp_template_type do banco) e a linha da tabela. */
export type WhatsAppTemplateType = Database['public']['Enums']['whatsapp_template_type'];
type WhatsAppTemplateRow = Database['public']['Tables']['whatsapp_templates']['Row'];

/** Dados para salvar um modelo (com editingId = editar um existente). */
type SaveWhatsAppTemplateInput = {
  content: string;
  editingId?: number | null;
  isActive?: boolean;
  originalType?: WhatsAppTemplateType;
  tenantId?: string;
  title?: string | null;
  type: WhatsAppTemplateType;
};

/** Descobre a loja (a informada ou a atual do supabaseTenant) e abre a tabela sem filtro automático. Erro se não houver loja. */
const getTenantTemplateContext = (explicitTenantId?: string) => {
  const tenantId = explicitTenantId || supabaseTenant.getTenantId();

  if (!tenantId) {
    throw new Error('Tenant ID não encontrado.');
  }

  return {
    tenantId,
    table: supabaseTenant.raw.from('whatsapp_templates'),
  };
};

/** Modelo mais recente de um tipo (ou null se não houver). */
export async function getLatestWhatsAppTemplate(type: WhatsAppTemplateType, explicitTenantId?: string) {
  const { tenantId, table } = getTenantTemplateContext(explicitTenantId);

  const { data, error } = await table
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('type', type)
    .order('updated_at', { ascending: false, nullsFirst: false })
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data;
}

/** Lista os modelos da loja, só o mais recente de cada tipo. */
export async function listLatestWhatsAppTemplates(explicitTenantId?: string) {
  const { tenantId, table } = getTenantTemplateContext(explicitTenantId);

  const { data, error } = await table
    .select('*')
    .eq('tenant_id', tenantId)
    .order('type', { ascending: true })
    .order('updated_at', { ascending: false, nullsFirst: false })
    .order('id', { ascending: false });

  if (error) throw error;

  // Fica só com o primeiro (mais recente) de cada tipo
  const latestByType = new Map<WhatsAppTemplateType, WhatsAppTemplateRow>();

  for (const template of data ?? []) {
    if (!latestByType.has(template.type)) {
      latestByType.set(template.type, template);
    }
  }

  return Array.from(latestByType.values());
}

/**
 * Salva um modelo: edita o informado, ou atualiza o já existente do mesmo tipo, ou cria um novo.
 * Depois apaga os repetidos do mesmo tipo e, se o tipo mudou, os do tipo antigo. Devolve o id que ficou.
 */
export async function saveWhatsAppTemplate({
  content,
  editingId,
  isActive,
  originalType,
  tenantId: explicitTenantId,
  title,
  type,
}: SaveWhatsAppTemplateInput) {
  const { tenantId, table } = getTenantTemplateContext(explicitTenantId);
  const updatedAt = getBrasiliaDateTimeISO();
  let keptId = editingId ?? null;
  const activeFlag = isActive ?? true;

  // Editando: atualiza direto pelo id
  if (editingId) {
    const { error: updateError } = await table
      .update({ content, title: title ?? null, type, is_active: activeFlag, updated_at: updatedAt })
      .eq('tenant_id', tenantId)
      .eq('id', editingId);

    if (updateError) throw updateError;
  } else {
    // Novo: se já existe modelo desse tipo, reaproveita o mais recente; senão cria
    const { data: existingTemplates, error: existingError } = await table
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('type', type)
      .order('updated_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false });

    if (existingError) throw existingError;

    if (existingTemplates && existingTemplates.length > 0) {
      keptId = existingTemplates[0].id;

      const { error: updateError } = await table
        .update({ content, title: title ?? null, is_active: activeFlag, updated_at: updatedAt })
        .eq('tenant_id', tenantId)
        .eq('id', keptId);

      if (updateError) throw updateError;
    } else {
      const { data: insertedTemplate, error: insertError } = await table
        .insert({
          content,
          tenant_id: tenantId,
          title: title ?? null,
          type,
          is_active: activeFlag,
          updated_at: updatedAt,
        })
        .select('id')
        .single();

      if (insertError) throw insertError;
      keptId = insertedTemplate.id;
    }
  }

  if (!keptId) {
    throw new Error('Não foi possível identificar o template salvo.');
  }

  // Limpeza: apaga os outros modelos do mesmo tipo (fica só um por tipo)
  const { data: sameTypeTemplates, error: sameTypeError } = await table
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('type', type);

  if (sameTypeError) throw sameTypeError;

  const duplicateIds = (sameTypeTemplates ?? [])
    .map((template) => template.id)
    .filter((id) => id !== keptId);

  if (duplicateIds.length > 0) {
    const { error: deleteDuplicatesError } = await table
      .delete()
      .eq('tenant_id', tenantId)
      .in('id', duplicateIds);

    if (deleteDuplicatesError) throw deleteDuplicatesError;
  }

  // Se mudou o tipo na edição, apaga os modelos do tipo antigo
  if (originalType && originalType !== type) {
    const { error: deleteOldTypeError } = await table
      .delete()
      .eq('tenant_id', tenantId)
      .eq('type', originalType);

    if (deleteOldTypeError) throw deleteOldTypeError;
  }

  return keptId;
}

/** Apaga todos os modelos de um tipo da loja. */
export async function deleteWhatsAppTemplate(type: WhatsAppTemplateType, explicitTenantId?: string) {
  const { tenantId, table } = getTenantTemplateContext(explicitTenantId);

  const { error } = await table
    .delete()
    .eq('tenant_id', tenantId)
    .eq('type', type);

  if (error) throw error;
}