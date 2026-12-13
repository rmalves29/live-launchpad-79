/**
 * Arquivo: tenant-share-metadata.ts
 * Troca as tags de compartilhamento (título, og:*, twitter:*) da página para mostrar o nome e o logo da LOJA
 * quando o link de cadastro é compartilhado (WhatsApp, Instagram...).
 * Quem usa: página de cadastro pelo Instagram (src/pages/tenant/CadastroInstagram.tsx). Não acessa banco.
 */
/** Dados da loja usados no compartilhamento. */
interface ShareTenant {
  name: string;
  slug: string;
  logo_url: string | null;
}

/** Lovable pre-renders these tags for verified social-preview crawlers. */
/**
 * Aplica as tags da loja no documento e devolve uma função que desfaz tudo (volta as tags originais).
 */
export function applyTenantShareMetadata(doc: Document, tenant: ShareTenant | null) {
  const previousTitle = doc.title;
  const changed: Array<{ selector: string; originals: Element[] }> = [];
  const title = tenant?.name || 'Cadastro';
  let image: string | null = null;
  // Só usa o logo se for um link https válido
  try {
    const url = new URL(tenant?.logo_url || '');
    if (url.protocol === 'https:') image = url.href;
  } catch { /* A store without a logo must never inherit the platform image. */ }

  /** Remove a meta tag atual (guardando a original) e, se "content" não for null, cria a nova. */
  function meta(attribute: 'name' | 'property', key: string, content: string | null) {
    const selector = `meta[${attribute}="${key}"]`;
    const originals = Array.from(doc.head.querySelectorAll(selector));
    changed.push({ selector, originals });
    originals.forEach(node => node.remove());
    if (content === null) return;
    const node = doc.createElement('meta');
    node.setAttribute(attribute, key);
    node.setAttribute('content', content);
    doc.head.appendChild(node);
  }

  // ===== Seção: tags trocadas =====
  doc.title = title;
  meta('name', 'description', '');
  meta('name', 'author', null);
  meta('property', 'og:title', title);
  meta('property', 'og:site_name', title);
  meta('property', 'og:type', 'website');
  meta('property', 'og:url', tenant
    ? `https://app.cartzy.com.br/t/${encodeURIComponent(tenant.slug)}/cadastro-instagram`
    : null);
  meta('property', 'og:description', '');
  meta('property', 'og:image', image);
  meta('property', 'og:image:alt', image ? title : null);
  // The platform's fixed 512x512 dimensions do not describe the store's logo.
  for (const key of ['og:image:width', 'og:image:height', 'og:image:secure_url', 'og:image:type']) {
    meta('property', key, null);
  }
  meta('name', 'twitter:card', 'summary');
  meta('name', 'twitter:title', title);
  meta('name', 'twitter:description', '');
  meta('name', 'twitter:image', image);

  // Função de limpeza: restaura o título e as tags originais
  return () => {
    doc.title = previousTitle;
    for (const { selector, originals } of changed) {
      doc.head.querySelectorAll(selector).forEach(node => node.remove());
      originals.forEach(node => doc.head.appendChild(node));
    }
  };
}
