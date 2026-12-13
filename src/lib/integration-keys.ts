// Quem usa: página de Integrações (TenantIntegrationsPage) e cadastro de empresas (TenantsManager).
// Chaves canônicas das integrações exibidas na página /integrações.
// Controle de visibilidade fica em tenants.enabled_integrations (JSONB).
// Se a chave estiver ausente ou = true, a integração aparece; se = false, é ocultada.

/** Lista de integrações que podem aparecer na página /integracoes (chave + nome). */
export const INTEGRATION_KEYS = [
  { key: 'instagram', label: 'Instagram' },
  { key: 'bagy', label: 'Bagy' },
  { key: 'bling', label: 'Bling ERP' },
  { key: 'olist', label: 'Olist ERP' },
  { key: 'omie', label: 'Omie ERP' },
  { key: 'mercadopago', label: 'Mercado Pago' },
  { key: 'pagarme', label: 'Pagar.me' },
  { key: 'infinitepay', label: 'InfinitePay' },
  { key: 'melhorenvio', label: 'Melhor Envio' },
  { key: 'mandae', label: 'Mandaê' },
  { key: 'mandabem', label: 'Manda Bem' },
  { key: 'superfrete', label: 'SuperFrete' },
  { key: 'correios', label: 'Correios' },
  { key: 'meuscorreios', label: 'Meus Correios' },
  { key: 'fretebarato', label: 'Frete Barato' },
  { key: 'frenet', label: 'Frenet' },
  { key: 'zapi', label: 'WhatsApp Z-API' },
  { key: 'uazapi', label: 'WhatsApp uazapi' },
  { key: 'whatsapp_oficial', label: 'WhatsApp Oficial' },
] as const;

/** Tipo com as chaves válidas acima. */
export type IntegrationKey = typeof INTEGRATION_KEYS[number]['key'];

// Integrações em construção: ficam ocultas até o super admin ligar para a empresa (valor explícito = true).
export const DEFAULT_OFF_INTEGRATIONS: string[] = ['olist'];

/** Diz se a integração aparece para a empresa, conforme o mapa enabled_integrations. */
export function isIntegrationEnabled(
  map: Record<string, boolean> | null | undefined,
  key: IntegrationKey | string
): boolean {
  if (DEFAULT_OFF_INTEGRATIONS.includes(key)) return map?.[key] === true;
  if (!map) return true; // default: tudo visível
  return map[key] !== false;
}
