/// <reference types="vite/client" />

/**
 * Tipos das variáveis de ambiente do Vite (lidas com import.meta.env):
 * endereço e chave pública do Supabase, URL base de API e versão do app (estas duas opcionais).
 */
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_APP_VERSION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
