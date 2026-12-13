// Telefones e datas do webhook do WhatsApp (saídas do zapi-webhook na etapa 3 para poderem ser testadas).
// Funções puras: não acessam banco nem WhatsApp.
// Quem usa: Edge Function zapi-webhook.

// Função para obter a data atual no timezone de Brasília (America/Sao_Paulo)
/** Devolve a data de hoje em Brasília no formato AAAA-MM-DD. */
export function getBrasiliaDateISO(): string {
  const now = new Date();
  // Brasília é UTC-3, então subtraímos 3 horas do UTC
  const brasiliaOffset = -3 * 60; // -180 minutos
  const utcOffset = now.getTimezoneOffset(); // minutos de diferença do UTC
  const brasiliaTime = new Date(now.getTime() + (utcOffset + brasiliaOffset) * 60 * 1000);
  
  const year = brasiliaTime.getFullYear();
  const month = String(brasiliaTime.getMonth() + 1).padStart(2, '0');
  const day = String(brasiliaTime.getDate()).padStart(2, '0');
  
  return `${year}-${month}-${day}`;
}

/** Deixa só os dígitos (vazio se não vier nada). */
export function normalizeDigits(value?: string | null): string {
  return (value || '').replace(/\D/g, '');
}

/** Parece telefone brasileiro? (10–11 dígitos, ou 12–13 com 55, e DDD entre 11 e 99) */
export function looksLikeBrazilianPhone(value?: string | null): boolean {
  let digits = normalizeDigits(value);
  if (!digits) return false;
  if (digits.startsWith('55') && digits.length >= 12 && digits.length <= 13) {
    digits = digits.slice(2);
  } else if (digits.length > 11) {
    return false;
  }
  if (digits.length < 10 || digits.length > 11) return false;
  const ddd = Number(digits.slice(0, 2));
  return !Number.isNaN(ddd) && ddd >= 11 && ddd <= 99;
}

/** Devolve o primeiro valor que parece telefone brasileiro (ou vazio). */
export function firstValidPhone(...values: Array<string | undefined | null>): string {
  for (const value of values) {
    if (looksLikeBrazilianPhone(value)) return value || '';
  }
  return '';
}

/** Normaliza o telefone de um participante de grupo: tira o 55; ids longos (LID do WhatsApp) ficam como estão. */
export function normalizeParticipantPhone(value?: string | null): string {
  const digits = normalizeDigits(value);

  if (!digits) return '';

  // Telefones BR reais têm 10-11 dígitos sem DDI e 12-13 com DDI.
  // Identificadores maiores costumam ser LIDs do WhatsApp e não devem ser truncados.
  if (digits.length > 13) {
    return digits;
  }

  if (digits.startsWith('55') && digits.length >= 12 && digits.length <= 13) {
    return digits.slice(2);
  }

  return digits;
}

/** Gera um código curto (hash simples, base 36) de um texto, para reconhecer mensagens repetidas. */
export function hashMessage(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return hash.toString(36);
}

/**
 * Normaliza telefone para o padrão DDD + número (sem 55). Ids de grupo/LID e números inválidos viram vazio.
 * Com 10 dígitos, acrescenta o 9 (considera celular).
 */
export function normalizePhone(phone: string): string {
  if (!phone) return '';

  // Remove all non-digit characters
  let clean = phone.replace(/\D/g, '');

  // IDs de grupo e LIDs do WhatsApp não são telefones reais.
  if (clean.length > 13) return '';

  // Remove country code 55 if present
  if (clean.startsWith('55') && clean.length > 11) {
    clean = clean.substring(2);
  }

  if (clean.length > 11) return '';

  // Expect DDD + number
  if (clean.length < 10) return '';

  const ddd = Number(clean.substring(0, 2));
  if (Number.isNaN(ddd) || ddd < 11 || ddd > 99) return '';

  // If WhatsApp sends DDD + 8 digits (10 total), assume mobile and add the 9th digit
  // (landlines typically don't use WhatsApp).
  if (clean.length === 10) {
    clean = clean.substring(0, 2) + '9' + clean.substring(2);
  }

  return clean;
}
