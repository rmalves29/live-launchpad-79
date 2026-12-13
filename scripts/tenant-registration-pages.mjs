/**
 * Plugin do Vite (roda só no build) que gera páginas HTML estáticas de cadastro por loja:
 *   /t/<slug>/cadastro-instagram/index.html  e  /t/<slug>/cadastro-instagram.html
 * Para que serve: quando o link de cadastro é compartilhado (WhatsApp, Instagram), a prévia mostra
 * o nome e o logo da LOJA, e não da plataforma. As tags <meta> precisam estar no HTML, antes do JavaScript.
 * Quem usa: vite.config (plugin tenantRegistrationPages) no build de produção.
 * Dados: lê a view pública `tenants_public` do Supabase (slug, name, logo_url) usando só a chave pública.
 */
import { readFile } from 'node:fs/promises';

// Endereço oficial do app; usado no og:url das páginas geradas.
const origin = 'https://app.cartzy.com.br';
// Troca caracteres especiais por entidades HTML (evita quebrar/injetar HTML com o nome da loja).
const escapeHtml = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

/**
 * Monta o HTML de cadastro de UMA loja a partir do index.html do build.
 * Recebe: o HTML modelo e a loja ({ slug, name, logo_url }). Devolve: o HTML com título e meta tags da loja.
 * Lança erro se o slug for inválido ou a loja não tiver nome.
 */
export function renderTenantRegistrationHtml(template, tenant) {
  // Validação: slug só com letras minúsculas, números, "_" e "-"; nome obrigatório.
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(tenant.slug) || !tenant.name?.trim()) {
    throw new Error('Invalid public store branding');
  }
  const name = escapeHtml(tenant.name.trim());
  const route = `/t/${tenant.slug}/cadastro-instagram`;
  // Logo só entra na prévia se for um endereço https válido.
  let image = '';
  try {
    const url = new URL(tenant.logo_url);
    if (url.protocol === 'https:') image = url.href;
  } catch { /* No platform logo fallback for stores without a logo. */ }

  // These tags must be in the HTTP response, before any JavaScript runs.
  const metadata = `<title>${name}</title>
    <meta name="cartzy:share-rendering" content="static" />
    <meta name="description" content="" />
    <meta property="og:title" content="${name}" />
    <meta property="og:site_name" content="${name}" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${origin}${route}.html" />
    <meta property="og:description" content="" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${name}" />
    <meta name="twitter:description" content="" />
    ${image ? `<meta property="og:image" content="${escapeHtml(image)}" />
    <meta property="og:image:alt" content="${name}" />
    <meta name="twitter:image" content="${escapeHtml(image)}" />` : ''}
    <script>
      // The explicit .html share link opens the existing React registration route.
      if (location.pathname.endsWith('/cadastro-instagram.html')) {
        history.replaceState(null, '', ${JSON.stringify(route)} + location.search + location.hash);
      }
    </script>`;

  // Remove título e meta tags de descrição/og/twitter do modelo e injeta as da loja antes do </head>.
  return template
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\b[^>]*>/gi, tag =>
      /\b(?:name|property)\s*=\s*["'](?:description|author|og:[^"']+|twitter:[^"']+)["']/i.test(tag) ? '' : tag)
    .replace('</head>', `${metadata}\n</head>`);
}

/**
 * Busca todas as lojas ativas na view pública `tenants_public`, de 1000 em 1000 (paginação).
 * Devolve a lista de lojas { slug, name, logo_url }.
 */
async function loadActiveBrands() {
  // Reuse only the public client configuration, never server-side credentials.
  const client = await readFile(new URL('../src/integrations/supabase/client.ts', import.meta.url), 'utf8');
  const url = client.match(/const SUPABASE_URL\s*=\s*"([^"]+)"/)?.[1];
  const key = client.match(/const SUPABASE_PUBLISHABLE_KEY\s*=\s*"([^"]+)"/)?.[1];
  if (!url || !key) throw new Error('Public Supabase configuration not found');
  // Paginação: pede blocos de 1000 até vir uma página menor que 1000 (fim da lista).
  const stores = [];
  for (let offset = 0; ; offset += 1000) {
    const endpoint = new URL('/rest/v1/tenants_public', url);
    endpoint.search = new URLSearchParams({ select: 'slug,name,logo_url', is_active: 'eq.true', order: 'slug.asc', limit: '1000', offset: String(offset) }).toString();
    const response = await fetch(endpoint, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Public store branding unavailable (${response.status})`);
    const page = await response.json();
    if (!Array.isArray(page)) throw new Error('Invalid public store branding response');
    stores.push(...page);
    if (page.length < 1000) return stores;
  }
}

/**
 * Plugin do Vite. No fim do build, para cada loja ativa, grava as duas versões da página de cadastro.
 * Recebe (opcional) a função que carrega as lojas — útil para testes.
 */
export function tenantRegistrationPages(loadBrands = loadActiveBrands) {
  return {
    name: 'tenant-registration-pages',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_options, bundle) {
      const template = bundle['index.html'];
      if (!template || template.type !== 'asset') throw new Error('Built index.html not found');
      const brands = await loadBrands();
      for (const tenant of brands) {
        const source = renderTenantRegistrationHtml(String(template.source), tenant);
        // Directory index supports clean URLs; .html also works on SPA-only hosts.
        for (const fileName of [
          `t/${tenant.slug}/cadastro-instagram/index.html`,
          `t/${tenant.slug}/cadastro-instagram.html`,
        ]) {
          this.emitFile({ type: 'asset', fileName, source });
        }
      }
    },
  };
}
