const UPPERCASE = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWERCASE = 'abcdefghijkmnpqrstuvwxyz';
const DIGITS = '23456789';
const ALPHABET = UPPERCASE + LOWERCASE + DIGITS;

function randomIndex(length: number): number {
  const bytes = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / length) * length;
  do {
    crypto.getRandomValues(bytes);
  } while (bytes[0] >= limit);
  return bytes[0] % length;
}

function generateRandomPassword(): string {
  const characters = [
    UPPERCASE[randomIndex(UPPERCASE.length)],
    LOWERCASE[randomIndex(LOWERCASE.length)],
    DIGITS[randomIndex(DIGITS.length)],
  ];
  while (characters.length < 12) {
    characters.push(ALPHABET[randomIndex(ALPHABET.length)]);
  }
  for (let index = characters.length - 1; index > 0; index--) {
    const other = randomIndex(index + 1);
    [characters[index], characters[other]] = [characters[other], characters[index]];
  }
  return characters.join('');
}
const SYMBOLS = '@#$%*+';

/** Primeira palavra, só letras (sem acento), com a inicial maiúscula. */
function baseWord(text: string | undefined | null): string {
  const first = (text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().split(/\s+/)[0] || '';
  const letters = first.replace(/[^A-Za-z]/g, '');
  if (!letters) return '';
  return letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
}

/**
 * Padrão do Rafael (01/12/2026): primeiro nome da responsável (ou, sem ele, o nome da loja)
 * + 2 caracteres especiais entre @ # $ % * + + 2 números. Ex.: "Juliana#$58".
 * Sem nenhum nome, cai na senha aleatória de 12 caracteres.
 */
export function generateAdminPassword(contactName?: string | null, storeName?: string | null): string {
  const base = baseWord(contactName) || baseWord(storeName);
  if (!base) return generateRandomPassword();
  const sym = () => SYMBOLS[randomIndex(SYMBOLS.length)];
  const dig = () => String(randomIndex(10));
  return `${base}${sym()}${sym()}${dig()}${dig()}`;
}
