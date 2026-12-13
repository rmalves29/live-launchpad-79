/**
 * Arquivo: phone-utils.ts
 * Padroniza telefones brasileiros. No banco: DDD + número (sem 55). Para enviar (WhatsApp): 55 + DDD + número.
 * Também coloca o 9 na frente de celular com 8 dígitos e formata para mostrar na tela.
 * Quem usa: pedidos, clientes, checkout público, recibo, relatórios, junção de pedidos (useOrderMerge) e outras telas.
 */
/**
 * Utilities for normalising Brazilian phone numbers.
 *
 * Storage: DDD + number (no country code 55)
 * Sending: 55 + DDD + number
 */

/** Menor e maior DDD aceitos. */
const MIN_BRAZILIAN_DDD = 11;
const MAX_BRAZILIAN_DDD = 99;

/** Deixa só os números. */
function removeNonDigits(value: string): string {
  return value.replace(/\D/g, '');
}

/** Tira o 55 do começo quando o resto tem 10 ou 11 dígitos. */
function stripBrazilCountryCode(clean: string): string {
  // Remove 55 only if the total length would result in a valid Brazilian number (10 or 11 digits)
  if (clean.startsWith('55') && (clean.length === 12 || clean.length === 13)) {
    return clean.slice(2);
  }
  return clean;
}

/** Se o número depois do DDD tem 8 dígitos, coloca o 9 na frente (regra do celular). */
function applyRegionalNinthDigitRule(clean: string): string {
  if (clean.length < 10) {
    return clean;
  }

  const ddd = Number(clean.slice(0, 2));
  if (Number.isNaN(ddd) || ddd < MIN_BRAZILIAN_DDD || ddd > MAX_BRAZILIAN_DDD) {
    return clean;
  }

  const prefix = clean.slice(0, 2);
  let number = clean.slice(2);

  // Se o número tem apenas 8 dígitos, adiciona o 9 na frente (celular)
  if (number.length === 8) {
    number = `9${number}`;
  }

  return `${prefix}${number}`;
}

/**
 * Normalises a phone number for storage in the database.
 * Removes the country code and guarantees the ninth digit for mobiles.
 */
export function normalizeForStorage(phone: string): string {
  if (!phone) return phone;

  const cleaned = stripBrazilCountryCode(removeNonDigits(phone));
  return applyRegionalNinthDigitRule(cleaned);
}

/**
 * Normalises a phone number for sending (e.g., WhatsApp).
 * Ensures the ninth digit and prefixes the Brazil country code.
 */
export function normalizeForSending(phone: string): string {
  if (!phone) return phone;

  let clean = stripBrazilCountryCode(removeNonDigits(phone));

  if (clean.length < 10) {
    console.warn('[phone-utils] Invalid phone length for sending', { phone, clean });
    return `55${clean}`;
  }

  clean = applyRegionalNinthDigitRule(clean);

  // ATENÇÃO: com DDD inválido ou válido o retorno é o mesmo (`55${clean}`); o if só serve para registrar o aviso no console.
  const ddd = Number(clean.slice(0, 2));
  if (Number.isNaN(ddd) || ddd < MIN_BRAZILIAN_DDD || ddd > MAX_BRAZILIAN_DDD) {
    console.warn('[phone-utils] Invalid DDD detected', { phone, ddd });
    return `55${clean}`;
  }

  return `55${clean}`;
}

/**
 * Formats a phone number for display.
 * Shows it exactly as stored (DDD + number) with a friendly mask.
 */
/** Formata para mostrar: (31) 99999-9999 ou (31) 3333-4444; se não conseguir, devolve como veio. */
export function formatPhoneForDisplay(phone: string): string {
  if (!phone) return phone;

  const cleanPhone = removeNonDigits(phone);
  const phoneWithoutDDI = applyRegionalNinthDigitRule(stripBrazilCountryCode(cleanPhone));

  if (phoneWithoutDDI.length >= 10) {
    const ddd = phoneWithoutDDI.slice(0, 2);
    const number = phoneWithoutDDI.slice(2);

    if (number.length === 9) {
      return `(${ddd}) ${number.slice(0, 5)}-${number.slice(5)}`;
    }

    if (number.length === 8) {
      return `(${ddd}) ${number.slice(0, 4)}-${number.slice(4)}`;
    }
  }

  return phone;
}
