/**
 * Rótulos em português dos códigos usados no programa de afiliados da plataforma (leads e reuniões).
 * Quem usa: src/components/affiliates/AdminLeadsTab.tsx e src/pages/afiliados/Painel.tsx.
 * Os códigos vêm das tabelas platform_* do banco; aqui só traduz para mostrar na tela.
 */
// Status de cada lead (código do banco -> texto na tela).
export const LEAD_STATUS: Record<string, string> = {
  indicado: 'Indicado',
  reuniao_agendada: 'Reunião agendada',
  reuniao_feita: 'Reunião feita',
  aguardando_pagamento: 'Aguardando pagamento',
  expirado: 'Expirado',
  fechado: 'Fechado',
  pagando: 'Pagando',
  perdido: 'Perdido',
};
// Ordem em que os status aparecem nas listas e filtros.
export const LEAD_STATUS_ORDER = ['indicado', 'reuniao_agendada', 'reuniao_feita', 'aguardando_pagamento', 'expirado', 'fechado', 'pagando', 'perdido'] as const;
// De onde veio o lead.
export const LEAD_ORIGEM: Record<string, string> = { landing: 'Indicação (landing)', afiliado: 'Indicação (afiliada)', manual: 'Manual', self_signup: 'Contratação direta' };
// Tipo de reunião agendada com o lead.
export const MEETING_TYPE: Record<string, string> = { apresentacao: 'Apresentação', onboarding: 'Onboarding' };
// Status da contratação direta (cadastro pago pelo site).
export const SIGNUP_STATUS: Record<string, string> = { aguardando_pagamento: 'Aguardando pagamento', pago: 'Pago', expirado: 'Expirado' };
