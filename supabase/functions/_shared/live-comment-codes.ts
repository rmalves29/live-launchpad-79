// Leitura do código de produto num comentário de live / grupo de WhatsApp — é o que decide se o comentário vira pedido.
// Saiu de dentro do zapi-webhook na etapa 4.2 (código movido sem mudar a lógica) para ter teste próprio.
//
// Formatos aceitos: C76126x2, C76126 x2, 2xC76126, 2x C76126, C76126X2, C76126 (qtd 1),
// variantes com "/" ou "-" (C370/24, C014-1, T002-01) e prefixo de 1 a 3 letras (C, T, P, SKU...).
// Na live NÃO lançam nada: "C123 10x" (quantidade com x depois do código) e "10x 48834" (quantidade antes do número sem letra).

/**
 * Mensagens de DIVULGAÇÃO de produto (SendFlow) mencionam o código no texto informativo
 * (ex.: "📱 Para comprar, digite apenas o código: C890"). Se ecoarem no grupo, não podem virar pedido.
 */
export function isProductBroadcastMessage(messageText: string): boolean {
  return /🛍️/.test(messageText)
    && /(para\s+(comprar|adquirir)[^\n]{0,40}(digite|responda)|digite\s+apenas\s+o\s+c[oó]digo)/i.test(messageText);
}

export interface ExtractOptions {
  /**
   * Comentário de live (Instagram): aceita também "C 48834" (espaço entre a letra e o número, com 4+ dígitos)
   * e o número puro de 5 ou 6 dígitos ("48834"), devolvido com `bare: true` — quem chama só aceita se existir
   * na loja um produto com prefixo de letra e esse número (C48834). Com 3 ou 4 dígitos ("476"), só se o
   * comentário inteiro for o número. Sem esta opção, nada muda (grupos de WhatsApp).
   */
  live?: boolean;
}

export interface ProductEntry { code: string; qty: number; bare?: boolean; spaced?: boolean }

export function extractProductEntries(messageText: string, opts: ExtractOptions = {}): ProductEntry[] {
  const productEntries: ProductEntry[] = [];
  // "o 48838" / "C 48834": código lido com espaço entre letra e número (só na live).
  const isSpaced = (raw: string) => !!opts.live && /[A-Za-z]\s+\d/.test(raw);
  const spacedCodes = new Set<string>();
  // Com espaço, só 1 ou 2 letras ("C 48834", "o 48838"): "cep 01310-100" ou "tem 4883" não viram código.
  const badSpaced = (raw: string, letters: string) => isSpaced(raw) && letters.length > 2;
  // Live aceita um espaço entre a letra e o número ("C 48834"), só com 4+ dígitos para "tem 2" não virar código.
  const CODE = opts.live
    ? '([A-Za-z]{1,3})(?:\\s?(?=\\d{4})|)(\\d{1,6}(?:[\\/\\-]\\d{1,3})?)(?!\\d)'
    : '([A-Za-z]{1,3})(\\d{1,6}(?:[\\/\\-]\\d{1,3})?)';

  // Pattern 1: code first, then optional quantity — C76126x2, T002-01x2, C370/24 x2, C 48834 x2 (live)
  const codeFirstRegex = new RegExp(`\\b${CODE}\\s*[xX]\\s*(\\d{1,3})\\b`, 'g');
  // Pattern 2: quantity first, then code — 2xC76126, 2xT002-01
  const qtyFirstRegex = new RegExp(`\\b(\\d{1,3})\\s*[xX]\\s*${CODE}\\b`, 'g');
  // Pattern 3: plain code without quantity — C76126, T002-01, C370/24
  const plainCodeRegex = new RegExp(`\\b${CODE}`, 'g');

  const processedCodes = new Set<string>();
  let match;
  // Trechos já lidos com quantidade são apagados antes da leitura simples: em "C 48834 x2" o "x2" não vira o código "X2".
  let rest = messageText;
  const mask = (m: RegExpExecArray) => {
    rest = rest.slice(0, m.index) + ' '.repeat(m[0].length) + rest.slice(m.index + m[0].length);
  };

  // First pass: "C76126x2" / "T002-01x2" style
  while ((match = codeFirstRegex.exec(messageText)) !== null) {
    const normalized = `${match[1].toUpperCase()}${match[2]}`;
    const qty = Math.max(1, Math.min(parseInt(match[3], 10), 99));
    mask(match);
    if (badSpaced(match[0], match[1])) continue;
    if (!processedCodes.has(normalized)) {
      processedCodes.add(normalized);
      productEntries.push(isSpaced(match[0]) ? { code: normalized, qty, spaced: true } : { code: normalized, qty });
    }
  }

  // Second pass: "2xC76126" / "2xT002-01" style
  while ((match = qtyFirstRegex.exec(messageText)) !== null) {
    const normalized = `${match[2].toUpperCase()}${match[3]}`;
    const qty = Math.max(1, Math.min(parseInt(match[1], 10), 99));
    mask(match);
    if (badSpaced(match[0], match[2])) continue;
    if (!processedCodes.has(normalized)) {
      processedCodes.add(normalized);
      productEntries.push(isSpaced(match[0]) ? { code: normalized, qty, spaced: true } : { code: normalized, qty });
    }
  }

  // Live: quantidade em formato que não aceitamos ("C123 10x" — número + x DEPOIS do código) não lança nada,
  // nem 1 unidade: a cliente queria 10 e levaria 1 por engano. O trecho é apagado e o código não é lido.
  if (opts.live) {
    const badQtyAfter = new RegExp(`\\b${CODE}\\s+\\d{1,3}\\s*[xX]\\b`, 'g');
    let bad;
    while ((bad = badQtyAfter.exec(rest)) !== null) {
      rest = rest.slice(0, bad.index) + ' '.repeat(bad[0].length) + rest.slice(bad.index + bad[0].length);
    }
  }

  // Third pass: plain "C76126" / "T002-01" (only if not already matched with quantity)
  // Prefer the longer/more specific match: if "C370/24" was captured, don't also add "C370".
  const plainMatches: string[] = [];
  while ((match = plainCodeRegex.exec(rest)) !== null) {
    const code = `${match[1].toUpperCase()}${match[2]}`;
    // Live: "x2" solto é quantidade ("48834 x2"), não o código X2.
    if (opts.live && /^X\d{1,2}$/.test(code)) continue;
    if (badSpaced(match[0], match[1])) continue;
    if (isSpaced(match[0])) spacedCodes.add(code);
    plainMatches.push(code);
  }
  // Sort by length DESC so variants come first (T002-01 before T002)
  plainMatches.sort((a, b) => b.length - a.length);
  for (const normalized of plainMatches) {
    // Skip if a more specific variant of this code was already added
    const hasMoreSpecific = Array.from(processedCodes).some(
      (c) => c !== normalized && c.startsWith(normalized) && (c[normalized.length] === '/' || c[normalized.length] === '-'),
    );
    if (!processedCodes.has(normalized) && !hasMoreSpecific) {
      processedCodes.add(normalized);
      productEntries.push(spacedCodes.has(normalized) ? { code: normalized, qty: 1, spaced: true } : { code: normalized, qty: 1 });
    }
  }

  // Live, sem nenhum código com letra: número puro de 5 ou 6 dígitos ("48834", "48834 x2").
  if (opts.live && productEntries.length === 0) {
    const bareRegex = /(?<![\d\/\-.,])\b(\d{5,6})\b(?![\/\-.,]?\d)(?:\s*[xX]\s*(\d{1,3})\b)?/g;
    while ((match = bareRegex.exec(messageText)) !== null) {
      const code = match[1];
      // "10x 48834": quantidade antes do número sem letra não é formato aceito — não lança nada.
      if (/\d{1,3}\s*[xX]\s*$/.test(messageText.slice(0, match.index))) continue;
      if (processedCodes.has(code)) continue;
      processedCodes.add(code);
      const qty = match[2] ? Math.max(1, Math.min(parseInt(match[2], 10), 99)) : 1;
      productEntries.push({ code, qty, bare: true });
    }
    // 3 ou 4 dígitos ("476", "476 x2"): só quando o comentário é APENAS isso ("tenho 100 reais" é conversa).
    const only = productEntries.length === 0
      ? messageText.match(/^\s*(\d{3,4})(?:\s*[xX]\s*(\d{1,3}))?[\s.!]*$/)
      : null;
    if (only) {
      const qty = only[2] ? Math.max(1, Math.min(parseInt(only[2], 10), 99)) : 1;
      productEntries.push({ code: only[1], qty, bare: true });
    }
  }

  return productEntries;
}

/**
 * Letra inicial repetida por erro de digitação: "Cc48780" vira "CC48780", que não existe; o produto é "C48780".
 * Devolve o código sem a letra duplicada (CC48780 → C48780) ou null quando não se aplica (C48780, AB123, CD48780).
 * Só sugere: quem chama só usa a alternativa se o código original NÃO existir na loja e a alternativa existir.
 */
export function repeatedLetterFallback(code: string): string | null {
  const m = String(code || '').toUpperCase().match(/^([A-Z])\1+(\d.*)$/);
  return m ? `${m[1]}${m[2]}` : null;
}

/**
 * Escolhe o código a buscar: o extraído, ou — se ele não existir na loja e tiver a letra inicial repetida —
 * o mesmo código sem a letra duplicada, desde que esse exista. Nunca troca um código que já existe.
 * `exists` consulta a loja (produto ativo com o código, qualquer tipo de venda).
 */
export async function resolveTypoCodeOnly(code: string, exists: (c: string) => Promise<boolean>): Promise<string> {
  const alt = repeatedLetterFallback(code);
  if (!alt || alt === code) return code;
  if (await exists(code)) return code;
  return (await exists(alt)) ? alt : code;
}

/**
 * Código final a buscar na loja. Junta as regras da live:
 *  - número puro ("48834", `bare`): vira o código com prefixo de letra que existir na loja (C48834) — só se for um só;
 *  - letra inicial repetida ("CC48780"): ver resolveTypoCodeOnly.
 * `exists(c)`: produto ativo com o código exato. `findPrefixed(d)`: códigos da loja no formato LETRAS+d.
 */
export async function resolveLiveCode(
  entry: ProductEntry,
  exists: (c: string) => Promise<boolean>,
  findPrefixed?: (digits: string) => Promise<string[]>,
): Promise<string> {
  const byDigits = async (digits: string): Promise<string | null> => {
    if (!findPrefixed || !/^\d{3,6}$/.test(digits)) return null;
    const re = new RegExp(`^[A-Z]{1,3}${digits}$`);
    const found = [...new Set((await findPrefixed(digits)).map((c) => String(c || '').toUpperCase()).filter((c) => re.test(c)))];
    return found.length === 1 ? found[0] : null;
  };
  if (entry.bare) return (await byDigits(entry.code)) || entry.code;
  const code = await resolveTypoCodeOnly(entry.code, exists);
  // "o 48838": a palavra antes do número não é prefixo de código. Se o código lido não existe e a palavra
  // é artigo/preposição comum, vale o número puro (C48838), pela mesma regra do número sozinho.
  if (entry.spaced) {
    const m = code.match(/^([A-Z]{1,3})(\d{5,6})$/);
    if (m && SPACED_FILLER_WORDS.has(m[1]) && !(await exists(code))) return (await byDigits(m[2])) || code;
  }
  return code;
}

const SPACED_FILLER_WORDS = new Set(['O', 'A', 'E', 'OS', 'AS', 'DE', 'DO', 'DA', 'EM', 'NO', 'NA', 'UM', 'EU', 'OI']);

/** Compatível com quem já usava: só a regra da letra repetida. */
export const resolveTypoCode = resolveTypoCodeOnly;
