/**
 * Arquivo: supabase-tenant.ts
 * "supabaseTenant": embrulho do cliente Supabase que coloca sozinho o filtro tenant_id (empresa atual)
 * em select/update/delete e preenche tenant_id em insert/upsert. Assim uma loja não vê dados de outra.
 * Quem usa: dezenas de telas e componentes (pedidos, produtos, cupons, categorias, empresa...).
 * O tenant atual é definido pelo TenantProvider (setTenantId). Tabelas globais e RPC não são filtradas.
 */
import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';

// Cliente Supabase com filtragem automática por tenant, reutilizando o singleton oficial
// para evitar múltiplas instâncias de auth concorrendo pelo mesmo storage/sessão.
class TenantSupabaseClient {
  private client = supabase;
  private currentTenantId: string | null = null;

  // Definir tenant atual (chamado pelo TenantProvider)
  setTenantId(tenantId: string | null) {
    if (this.currentTenantId !== tenantId) {
      console.log('🏢 [supabaseTenant] Tenant ID alterado:', this.currentTenantId, '→', tenantId);
    }
    this.currentTenantId = tenantId;
  }

  // Obter tenant atual (útil para inserts no preview ou simulação)
  getTenantId() {
    return this.currentTenantId;
  }

  // Getter para acessar o cliente original (para casos especiais)
  get raw() {
    return this.client;
  }

  // Auth (sem filtro de tenant)
  get auth() {
    return this.client.auth;
  }

  // Functions (sem filtro de tenant)
  get functions() {
    return this.client.functions;
  }

  // Storage (sem filtro de tenant)
  get storage() {
    return this.client.storage;
  }

  // RPC (sem filtro automático, deve ser tratado na função SQL)
  get rpc() {
    return this.client.rpc.bind(this.client);
  }

  // Tabelas COM filtro automático por tenant (aplica filtro após select/update/delete)
  /**
   * Abre uma tabela já filtrada pela empresa atual.
   * Tabelas globais voltam sem filtro; sem empresa definida, tenta o tenant do login salvo e, se não achar,
   * devolve um "embrulho seguro" que não lê nem grava nada de verdade.
   */
  from(table: keyof Database['public']['Tables']) {
    const base = this.client.from(table);

    // Tabelas que NÃO devem ser filtradas por tenant (tabelas globais sem tenant_id)
    // NOTA: 'coupons' e 'gifts' foram REMOVIDOS desta lista - agora são filtrados por tenant_id
    const globalTables = ['tenants', 'profiles', 'app_settings', 'audit_logs', 'webhook_logs', 'mkt_mm', 'phone_fix_jobs', 'phone_fix_changes', 'whatsapp_active_sessions', 'whatsapp_session_conflicts'];

    // Tabela global: sem filtro
    if (globalTables.includes(table)) {
      return base;
    }

    // Sem empresa definida: tenta recuperar ou bloqueia
    const tenantId = this.currentTenantId;
    if (!tenantId) {
      console.warn(`⚠️ [supabaseTenant] Query na tabela ${table} sem tenant_id definido.`);
      // Tentar recuperar do perfil no localStorage como fallback extremo
      const profile = JSON.parse(localStorage.getItem('sb-hxtbsieodbtzgcvvkeqx-auth-token') || '{}')?.user?.user_metadata?.tenant_id;
      // ATENÇÃO: o tenant recuperado do login é gravado com setTenantId, mas esta consulta continua usando a variável tenantId lida antes (null).
      if (profile) {
        console.log('💡 [supabaseTenant] Recuperado tenant_id do storage:', profile);
        this.setTenantId(profile);
      } else {
        // "Embrulho seguro": select busca um tenant inexistente (volta vazio) e as gravações devolvem erro
        const safeWrapper: any = {
          select: (columns?: any, options?: any) => (base as any).select(columns ?? '*', options).eq('tenant_id', '00000000-0000-0000-0000-000000000000'),
          update: () => ({ eq: () => Promise.resolve({ data: null, error: { message: 'tenant_id não definido' } }) }),
          delete: () => ({ eq: () => Promise.resolve({ data: null, error: { message: 'tenant_id não definido' } }) }),
          insert: () => Promise.resolve({ data: null, error: { message: 'tenant_id não definido' } }),
          upsert: () => Promise.resolve({ data: null, error: { message: 'tenant_id não definido' } }),
        };
        return safeWrapper;
      }
    }

    console.log(`🔍 [supabaseTenant] Filtrando ${table} por tenant_id=${tenantId}`);

    // ===== Seção: operações com filtro automático por tenant =====
    const wrapped: any = {
      // Leitura: sempre filtra pela empresa atual
      select: (columns?: any, options?: any) => {
        return (base as any).select(columns ?? '*', options).eq('tenant_id', tenantId);
      },
      // Atualização: o filtro da empresa é somado ao filtro que a tela usar (eq, in, neq) ou ao executar direto
      update: (values: any) => {
        const query = (base as any).update(values);

        // Retornar objeto que adiciona tenant_id no final de qualquer cadeia
        return {
          eq: (column: string, value: any) => {
            // Adiciona o filtro de tenant junto com a condição
            const combined = query.eq(column, value).eq('tenant_id', tenantId);
            return combined;
          },
          in: (column: string, values: any[]) => {
            return query.in(column, values).eq('tenant_id', tenantId);
          },
          neq: (column: string, value: any) => {
            return query.neq(column, value).eq('tenant_id', tenantId);
          },
          select: (cols?: string) => query.eq('tenant_id', tenantId).select(cols),
          then: (resolve?: any, reject?: any) => {
            return query.eq('tenant_id', tenantId).then(resolve, reject);
          },
          catch: (reject: any) => {
            return query.eq('tenant_id', tenantId).catch(reject);
          }
        };
      },
      // Exclusão: cada filtro encadeado (eq, in, neq) recebe também o filtro da empresa
      delete: () => {
        const query = (base as any).delete();

        const createChainableDelete = (currentQuery: any): any => {
          return {
            eq: (column: string, value: any) => {
              const newQuery = currentQuery.eq(column, value);
              // Always add tenant filter if not already filtering by tenant_id
              if (column === 'tenant_id') {
                return createChainableDelete(newQuery);
              }
              return createChainableDelete(newQuery.eq('tenant_id', tenantId));
            },
            in: (column: string, values: any[]) => {
              return createChainableDelete(currentQuery.in(column, values).eq('tenant_id', tenantId));
            },
            neq: (column: string, value: any) => {
              return createChainableDelete(currentQuery.neq(column, value).eq('tenant_id', tenantId));
            },
            select: (cols?: string) => currentQuery.eq('tenant_id', tenantId).select(cols),
            // ATENÇÃO: aqui (then/catch) o filtro da empresa não é somado; delete() executado sem eq/in/neq não fica restrito à empresa (sobra só o RLS do banco).
            then: (resolve?: any, reject?: any) => {
              return currentQuery.then(resolve, reject);
            },
            catch: (reject: any) => {
              return currentQuery.catch(reject);
            }
          };
        };

        return createChainableDelete(query);
      },
      // Inserção/upsert: coloca tenant_id em cada linha (se a linha já tiver tenant_id, o valor dela prevalece)
      upsert: (values: any) => {
        const arr = Array.isArray(values) ? values : [values];
        const withTenant = arr.map((v) => ({ tenant_id: tenantId, ...v }));
        return (base as any).upsert(withTenant);
      },
      insert: (values: any) => {
        const arr = Array.isArray(values) ? values : [values];
        const withTenant = arr.map((v) => ({ tenant_id: tenantId, ...v }));
        return (base as any).insert(withTenant);
      },
    };

    return wrapped;
  }

  // Método para queries que precisam ignorar o filtro de tenant
  fromGlobal(table: keyof Database['public']['Tables']) {
    return this.client.from(table);
  }
}

// Instância única do cliente tenant, reaproveitando o cliente Supabase principal
export const supabaseTenant = new TenantSupabaseClient();
