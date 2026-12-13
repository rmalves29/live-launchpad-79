// Boas-vindas automáticas da nova empresa pelo WhatsApp da Manuela (01/12/2026).
// Regras puras (senha no padrão, texto do link de pagamento, número com DDI).
// Quem usa: Edge Function tenant-welcome (que envia pelo WhatsApp da Manuela via _shared/manuela-send.ts).
// Não acessa banco nem rede.

/** Espera de 5 minutos entre a mensagem de boas-vindas e a do link de pagamento. */
export const PAYMENT_DELAY_MS = 5 * 60 * 1000;

/** Símbolos usados na senha no padrão. */
const SYMBOLS = "@#$%*+";

/** Número aleatório seguro de 0 até n−1. */
function secureInt(n: number): number {
  const b = new Uint32Array(1);
  crypto.getRandomValues(b);
  return b[0] % n;
}

/** Primeira palavra, sem acento, só letras, com inicial maiúscula (igual à tela Empresas). */
export function baseWord(text: string | null | undefined): string {
  const first = String(text || "").trim().split(/\s+/)[0] || "";
  const letters = first.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z]/g, "");
  if (!letters) return "";
  return letters[0].toUpperCase() + letters.slice(1).toLowerCase();
}

/** Padrão do Rafael: primeiro nome (ou nome da loja) + 2 símbolos + 2 números. Ex.: Juliana#$58 */
export function patternPassword(
  contactName: string | null | undefined,
  storeName: string | null | undefined,
  rand: (n: number) => number = secureInt,
): string {
  const base = baseWord(contactName) || baseWord(storeName) || "Cartzy";
  return base + SYMBOLS[rand(SYMBOLS.length)] + SYMBOLS[rand(SYMBOLS.length)] + String(rand(10)) + String(rand(10));
}

/** Primeiro nome (primeira palavra) ou vazio. */
export function firstName(name: string | null | undefined): string {
  return String(name || "").trim().split(/\s+/)[0] || "";
}

/** Formata o preço com 2 casas e vírgula (ex.: 299,00). */
export function formatPrice(price: number): string {
  return Number(price).toFixed(2).replace(".", ",");
}

/** Segunda mensagem: link de pagamento do 1º mês (texto aprovado pelo Rafael em 01/12/2026). */
export function paymentMessage(p: { contactName?: string | null; companyName: string; planName: string; price: number; url: string }): string {
  const nome = firstName(p.contactName);
  return `Oi${nome ? `, ${nome}` : ""}! Tudo certo por aí? 😊
A conta da *${p.companyName}* no Cartzy já está criada e pronta pra começar!

Pra ativar o seu *${p.planName}*, é só fazer o pagamento do primeiro mês:
💳 *R$ ${formatPrice(p.price)}*
👉 ${p.url}

Assim que o pagamento cair, eu te confirmo por aqui e a gente já marca a integração. Qualquer dúvida, é só me chamar!`;
}

/** Deixa só os dígitos do telefone. */
export function onlyDigits(phone: string | null | undefined): string {
  return String(phone || "").replace(/\D/g, "");
}

/** Número para o WhatsApp: só dígitos, com DDI 55 quando vier só DDD + número. */
export function waNumber(phone: string | null | undefined): string {
  const d = onlyDigits(phone);
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
}
