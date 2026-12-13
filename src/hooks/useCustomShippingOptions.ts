/**
 * Fretes personalizados da loja (tabela `custom_shipping_options`): retirada, motoboy, frete fixo etc.
 * - fetchCustomShippingOptions(): a função realmente usada — pelo checkout público (pages/pedidos/PublicCheckout.tsx)
 *   e pela Loja da Live (lib/live-shop.ts). Filtra por cobertura (nacional, estados, cidade, capital, interior, faixa de CEP)
 *   e aplica a regra de frete grátis por pedido mínimo.
 * - useCustomShippingOptions(): versão em hook, que só lista as opções ativas (sem filtros de cobertura nem de pedido mínimo).
 * Os fretes personalizados valem em todos os checkouts da loja (o parâmetro `channel` é ignorado).
 */
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { cepInRanges } from '@/lib/cep-ranges';

/** Uma opção de frete no formato que o checkout mostra (preços em texto com 2 casas, ex.: "9.90"). */
export interface CustomShippingOption {
  id: string;
  name: string;
  company: string;
  price: string;
  delivery_time: string;
  custom_price: string;
}

// ATENÇÃO: este hook não é usado por nenhuma tela hoje (só a função fetchCustomShippingOptions abaixo é usada).
/**
 * Hook para buscar opções de frete customizadas de um tenant
 */
export function useCustomShippingOptions(tenantId: string | null) {
  const [customOptions, setCustomOptions] = useState<CustomShippingOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Busca as opções ativas da loja e converte para o formato do checkout. */
  const fetchCustomOptions = useCallback(async () => {
    if (!tenantId) {
      setCustomOptions([]);
      return [];
    }

    setLoading(true);
    setError(null);

    try {
      const { data, error: fetchError } = await supabase
        .from('custom_shipping_options' as any)
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('is_active', true)
        // Fretes personalizados valem em todos os checkouts (bazar, grupos e Loja da Live), não importa onde foram criados.
        .order('created_at', { ascending: true });

      if (fetchError) {
        console.error('Erro ao buscar opções de frete customizadas:', fetchError);
        setError(fetchError.message);
        setCustomOptions([]);
        return [];
      }

      if (data && data.length > 0) {
        // delivery_days = 0 é tratado como retirada; sem descrição, monta o prazo a partir dos dias de postagem
        const options: CustomShippingOption[] = data.map((opt: any, index: number) => ({
          id: `custom_${opt.id}`,
          name: opt.name,
          company: opt.delivery_days === 0 ? 'Retirada' : 'Envio',
          price: parseFloat(opt.price).toFixed(2),
          delivery_time: opt.description 
            ? opt.description
            : opt.delivery_days === 0 
              ? 'Imediato' 
              : `${opt.delivery_days} dias para postagem + 5-10 dias úteis`,
          custom_price: parseFloat(opt.price).toFixed(2)
        }));

        console.log('📦 Opções de frete customizadas carregadas:', options);
        setCustomOptions(options);
        return options;
      }

      setCustomOptions([]);
      return [];
    } catch (err: any) {
      console.error('Erro ao buscar opções de frete:', err);
      setError(err.message);
      setCustomOptions([]);
      return [];
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    fetchCustomOptions();
  }, [fetchCustomOptions]);

  return {
    customOptions,
    loading,
    error,
    refetch: fetchCustomOptions
  };
}

// ===== Seção: Filtro por cobertura geográfica =====
/**
 * Filtra opções de frete customizadas com base na cobertura geográfica
 */
function filterByGeographicCoverage(options: any[], customerState?: string, customerCity?: string, customerCep?: string): any[] {
  // Frete por CEP/faixa de CEP: só vale quando o CEP da cliente está numa das faixas (sem CEP completo, nunca aparece)
  const byCep = (opt: any) => cepInRanges(customerCep, opt.coverage_cep_ranges);
  if (!customerState) return options.filter((opt: any) => (opt.coverage_type === 'cep' ? byCep(opt) : true)); // Sem estado, retorna as demais (será refiltrado depois)

  // Capitais por estado (MT inclui Várzea Grande), usadas nas coberturas "capital" e "interior"
  const CAPITAIS: Record<string, string[]> = {
    AC: ['Rio Branco'], AL: ['Maceió'], AM: ['Manaus'], AP: ['Macapá'],
    BA: ['Salvador'], CE: ['Fortaleza'], DF: ['Brasília'], ES: ['Vitória'],
    GO: ['Goiânia'], MA: ['São Luís'], MG: ['Belo Horizonte'], MS: ['Campo Grande'],
    MT: ['Cuiabá', 'Várzea Grande'], PA: ['Belém'], PB: ['João Pessoa'],
    PE: ['Recife'], PI: ['Teresina'], PR: ['Curitiba'], RJ: ['Rio de Janeiro'],
    RN: ['Natal'], RO: ['Porto Velho'], RR: ['Boa Vista'], RS: ['Porto Alegre'],
    SC: ['Florianópolis'], SE: ['Aracaju'], SP: ['São Paulo'], TO: ['Palmas']
  };

  // Compara cidades sem acento e sem maiúsculas
  return options.filter((opt: any) => {
    const coverageType = opt.coverage_type || 'national';

    switch (coverageType) {
      case 'national':
        return true;

      case 'cep':
        return byCep(opt);

      case 'states':
        const allowedStates: string[] = opt.coverage_states || [];
        return allowedStates.includes(customerState);

      case 'city':
        const targetCity = (opt.coverage_city || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const custCity = (customerCity || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const targetState = opt.coverage_state || '';
        return custCity === targetCity && customerState === targetState;

      case 'capital':
        const capitalState = opt.coverage_state || '';
        const capitals = CAPITAIS[capitalState] || [];
        const normalizedCustCity = (customerCity || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return customerState === capitalState && capitals.some(c =>
          c.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') === normalizedCustCity
        );

      case 'interior':
        const interiorState = opt.coverage_state || '';
        const interiorCapitals = CAPITAIS[interiorState] || [];
        const normCity = (customerCity || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const isCapital = interiorCapitals.some(c =>
          c.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') === normCity
        );
        return customerState === interiorState && !isCapital;

      default:
        return true;
    }
  });
}

// ===== Seção: Busca usada pelos checkouts =====
/**
 * Função standalone para buscar opções de frete customizadas (para uso fora de componentes React)
 * Aceita estado e cidade do cliente para filtrar por cobertura geográfica,
 * e cartTotal para filtrar frete grátis por valor mínimo de pedido.
 */
export async function fetchCustomShippingOptions(
  tenantId: string,
  customerState?: string,
  customerCity?: string,
  cartTotal?: number,
  channel: 'bazar' | 'live' = 'bazar',
  customerCep?: string
): Promise<CustomShippingOption[]> {
  if (!tenantId) return [];

  // 1) Busca as opções ativas da loja
  try {
    // Fretes personalizados são únicos para a loja: aparecem no checkout normal e na Loja da Live.
    void channel;
    const base = supabase
      .from('custom_shipping_options' as any)
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('is_active', true);
    const { data, error } = await base
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Erro ao buscar opções de frete customizadas:', error);
      return [];
    }

    if (data && data.length > 0) {
      // Filtrar por cobertura geográfica
      let filtered = filterByGeographicCoverage(data, customerState, customerCity, customerCep);

      // Filtrar frete grátis por valor mínimo de pedido
      // Pedido mínimo do frete grátis:
      //  - opção GRÁTIS (R$ 0,00): só aparece quando o pedido chega ao mínimo;
      //  - opção PAGA (ex.: R$ 9,90): aparece sempre e fica grátis quando o pedido chega ao mínimo.
      const freeAbove = (opt: any) => {
        const minOrder = opt.free_shipping_min_order != null ? Number(opt.free_shipping_min_order) : null;
        return minOrder !== null && cartTotal !== undefined && cartTotal >= minOrder;
      };
      if (cartTotal !== undefined) {
        filtered = filtered.filter((opt: any) => {
          const minOrder = opt.free_shipping_min_order != null ? Number(opt.free_shipping_min_order) : null;
          if (minOrder !== null && Number(opt.price) <= 0 && cartTotal < minOrder) return false;
          return true;
        });
      }

      console.log(`📦 Frete customizado: ${data.length} total, ${filtered.length} após filtros (estado: ${customerState}, cidade: ${customerCity}, total: ${cartTotal})`);

      // 2) Converte para o formato do checkout, zerando o preço quando o pedido atingiu o mínimo do frete grátis
      return filtered.map((opt: any) => {
        const price = freeAbove(opt) ? 0 : parseFloat(opt.price);
        return {
        id: `custom_${opt.id}`,
        name: opt.name,
        company: opt.delivery_days === 0 ? 'Retirada' : 'Envio',
        price: price.toFixed(2),
        delivery_time: opt.description
          ? opt.description
          : opt.delivery_days === 0
            ? 'Imediato'
            : `${opt.delivery_days} dias para postagem + 5-10 dias úteis`,
        custom_price: price.toFixed(2)
        };
      });
    }

    return [];
  } catch (err) {
    console.error('Erro ao buscar opções de frete:', err);
    return [];
  }
}

// ATENÇÃO: DEFAULT_SHIPPING_OPTION não é usado em nenhum lugar do src (código sem uso).
/**
 * Opção padrão de frete (retirada grátis) quando não há opções customizadas
 */
export const DEFAULT_SHIPPING_OPTION: CustomShippingOption = {
  id: 'retirada',
  name: 'Retirada - Retirar na Fábrica',
  company: 'Retirada',
  price: '0.00',
  delivery_time: 'Imediato',
  custom_price: '0.00'
};
