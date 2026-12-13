/**
 * Anti-Block Delay Helper v2.1
 * Sistema avançado de proteção contra bloqueio do WhatsApp
 * UPDATED: Removed auto-greetings (Olá!, Ei!, etc) - now strictly follows registered template
 *
 * Estratégias implementadas:
 * 1. Delays aleatórios entre mensagens (5-15 segundos para automáticas)
 * 2. Variações dinâmicas no texto para evitar mensagens idênticas
 * 3. Throttling para múltiplas mensagens ao mesmo número
 * 4. Rate limiting por tenant
 */
// Resumo em português: funções de "esperar um pouco" e de variar o texto para o WhatsApp não bloquear o número.
// Quem usa: zapi-send-item-added, zapi-send-paid-order, zapi-send-product-canceled, zapi-send-tracking,
// zapi-send-message, zapi-webhook e sendflow-process. Os contadores ficam só na memória da função
// (zeram quando ela reinicia). A pausa anti-bloqueio de 30 min do item adicionado fica em zapi-send-item-added.
// ATENÇÃO: o cabeçalho acima está desatualizado: fala em 5-15s (os valores abaixo são 3-8s e 8-20s) e em saudações
// removidas, mas a variação de mensagem em massa ainda põe uma saudação aleatória no começo.

// ===== Seção: Tempos de espera =====
// Faixas de espera: rápida (3-8s), mensagens automáticas de live (8-20s) e espera extra para o mesmo número (15-45s).
// Delay ranges in milliseconds
const FAST_MIN_DELAY_MS = 3000;   // 3 seconds
const FAST_MAX_DELAY_MS = 8000;   // 8 seconds
const LIVE_MIN_DELAY_MS = 8000;   // 8 seconds  
const LIVE_MAX_DELAY_MS = 20000;  // 20 seconds
const THROTTLE_MIN_MS = 15000;    // 15 seconds extra
const THROTTLE_MAX_MS = 45000;    // 45 seconds extra

// Guarda, por telefone, os horários das últimas mensagens (janela de 2 minutos).
// In-memory cache for tracking recent messages (resets on function cold start)
const recentMessages: Map<string, number[]> = new Map();
const MESSAGE_WINDOW_MS = 120000; // 2 minute window for throttling

// Sorteia um tempo em milissegundos entre o mínimo e o máximo.
/**
 * Generates a random delay between min and max milliseconds
 */
export function getRandomDelay(
  minMs: number = FAST_MIN_DELAY_MS,
  maxMs: number = FAST_MAX_DELAY_MS
): number {
  return Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
}

// Espera um tempo aleatório (padrão 3 a 8s) e devolve quanto esperou.
/**
 * Standard anti-block delay (3-8 seconds)
 * Use for: batch operations, less critical messages
 */
export async function antiBlockDelay(
  minMs: number = FAST_MIN_DELAY_MS,
  maxMs: number = FAST_MAX_DELAY_MS
): Promise<number> {
  const delay = getRandomDelay(minMs, maxMs);
  await new Promise(resolve => setTimeout(resolve, delay));
  return delay;
}

// Espera um tempo aleatório maior (padrão 8 a 20s), para mensagens disparadas por ação na live/pedido.
/**
 * Extended anti-block delay for live/automatic messages (8-20 seconds)
 * Use for: item_added, paid_order, tracking - messages triggered by user actions
 */
export async function antiBlockDelayLive(
  minMs: number = LIVE_MIN_DELAY_MS,
  maxMs: number = LIVE_MAX_DELAY_MS
): Promise<number> {
  const delay = getRandomDelay(minMs, maxMs);
  await new Promise(resolve => setTimeout(resolve, delay));
  return delay;
}

// Se o mesmo número recebeu mensagem nos últimos 2 minutos, espera mais 15 a 45s; devolve a espera feita (0 se nenhuma).
/**
 * Check if phone has received messages recently and return extra throttle delay
 * This prevents sending multiple messages to the same phone in quick succession
 */
export async function getThrottleDelay(phone: string): Promise<number> {
  const now = Date.now();
  const phoneKey = phone.replace(/\D/g, '');
  
  // Get recent messages for this phone
  const timestamps = recentMessages.get(phoneKey) || [];
  
  // Clean old entries
  const recentOnly = timestamps.filter(ts => now - ts < MESSAGE_WINDOW_MS);
  
  // If there are recent messages, apply throttle
  if (recentOnly.length > 0) {
    const delay = getRandomDelay(THROTTLE_MIN_MS, THROTTLE_MAX_MS);
    // Record this message attempt
    recentOnly.push(now);
    recentMessages.set(phoneKey, recentOnly);
    await new Promise(resolve => setTimeout(resolve, delay));
    return delay;
  }
  
  // Record this message
  recentMessages.set(phoneKey, [now]);
  return 0;
}

// Escreve no log quanto tempo esperou.
/**
 * Logs the delay for debugging purposes
 */
export function logAntiBlockDelay(functionName: string, delayMs: number): void {
  console.log(`[${functionName}] 🛡️ Anti-block delay: ${(delayMs / 1000).toFixed(1)}s`);
}

// ===== Seção: Variação do texto (anti-spam) =====
// Emojis que podem ser trocados por um parecido.
// Emoji variations for different contexts
const EMOJI_VARIATIONS: Record<string, string[]> = {
  '✅': ['☑️', '✔️', '👍', '💚'],
  '🎉': ['🥳', '✨', '🎊', '💫'],
  '🛒': ['🛍️', '📦', '🛍', '🧺'],
  '💰': ['💵', '💲', '💸', '🤑'],
  '❌': ['🚫', '⛔', '✖️', '🔴'],
  '📦': ['🎁', '📬', '📭', '🗳️'],
};

// Saudações sorteadas no começo das mensagens em massa.
// Greeting variations for bulk/mass messages to avoid identical content
const BULK_GREETINGS: string[] = [
  'Olá tudo bem ? ',
  'Oi, tudo bem ? ',
  'Olá como vai ? ',
];

// Sufixos: desligados (todos vazios); não são usados no código abaixo.
// Suffix variations (subtle, don't change message meaning)
const SUFFIXES = ['', '', '', '', '']; // Disabled - use only registered template

// Opções da variação de mensagem (o bloco de comentário abaixo descreve a função de variação, mais adiante).
/**
 * Adds subtle variations to message to avoid identical messages
 * This helps prevent automated message detection by WhatsApp
 * 
 * Adds variations to message to avoid identical messages being flagged as spam.
 * For bulk/mass messages: always prepends a random greeting.
 * Also adds invisible characters and minor emoji swaps.
 */
export interface MessageVariationOptions {
  /** Prepend a random greeting (default: follows isBulk) */
  prependGreeting?: boolean;
  /** Randomly swap emojis (default: follows isBulk) */
  swapEmojis?: boolean;
  /** Insert invisible zero-width space (default: true) */
  invisibleVariation?: boolean;
}

// Onde o caractere invisível anti-spam pode entrar sem quebrar nada: só entre dois espaços/quebras de linha
// ou no começo da mensagem. Nunca dentro (nem colado) de link, código de produto, valor ou telefone.
function invisibleCharPosition(text: string): number {
  const options = [0];
  for (let i = 1; i < text.length; i++) {
    if (/\s/.test(text[i - 1]) && /\s/.test(text[i])) options.push(i);
  }
  return options[Math.floor(Math.random() * options.length)];
}

// Varia a mensagem: em massa põe saudação aleatória e às vezes troca um emoji; em 60% das vezes põe um caractere
// invisível num lugar seguro. Devolve o texto final.
export function addMessageVariation(
  message: string,
  isBulk: boolean = true,
  options?: MessageVariationOptions
): string {
  let result = message;

  const prependGreeting = options?.prependGreeting ?? isBulk;
  const swapEmojis = options?.swapEmojis ?? isBulk;
  const invisibleVariation = options?.invisibleVariation ?? true;

  // For bulk/mass messages, optionally prepend a random greeting
  if (prependGreeting && BULK_GREETINGS.length > 0) {
    const greeting = BULK_GREETINGS[Math.floor(Math.random() * BULK_GREETINGS.length)];
    result = greeting + '\n' + result;
  }

  // 30% chance: Swap emojis with alternatives (subtle anti-spam)
  if (swapEmojis && Math.random() < 0.30) {
    for (const [original, alternatives] of Object.entries(EMOJI_VARIATIONS)) {
      if (result.includes(original) && Math.random() < 0.5) {
        const replacement = alternatives[Math.floor(Math.random() * alternatives.length)];
        result = result.replace(original, replacement);
        break; // Only replace one emoji per message
      }
    }
  }

  // 60% chance: Add invisible variation (zero-width space) - anti-spam technique
  if (invisibleVariation && Math.random() < 0.60) {
    const pos = invisibleCharPosition(result);
    result = result.slice(0, pos) + '\u200B' + result.slice(pos);
  }

  return result;
}

// ===== Seção: Limite por loja e tempo de "digitação" =====
// Limite de 15 mensagens por minuto por loja (contagem só em memória). Devolve true se pode enviar.
/**
 * Check rate limit for tenant (max messages per minute)
 * Returns true if should proceed, false if rate limited
 */
const tenantMessageCounts: Map<string, { count: number; resetAt: number }> = new Map();
const MAX_MESSAGES_PER_MINUTE = 15;

export function checkTenantRateLimit(tenantId: string): boolean {
  const now = Date.now();
  const entry = tenantMessageCounts.get(tenantId);
  
  if (!entry || now > entry.resetAt) {
    // Reset counter
    tenantMessageCounts.set(tenantId, { count: 1, resetAt: now + 60000 });
    return true;
  }
  
  if (entry.count >= MAX_MESSAGES_PER_MINUTE) {
    console.log(`[rate-limit] Tenant ${tenantId} exceeded ${MAX_MESSAGES_PER_MINUTE} msgs/min`);
    return false;
  }
  
  entry.count++;
  return true;
}

// Tempo de "digitação" pelo tamanho do texto (cerca de 40 letras por segundo), entre 1 e 8 segundos.
/**
 * Get a human-like typing delay based on message length
 * Longer messages = longer "typing" time
 */
export function getTypingDelay(messageLength: number): number {
  // Average human types ~40 chars per second
  const baseTime = (messageLength / 40) * 1000;
  // Add some randomness (0.5x to 1.5x)
  const multiplier = 0.5 + Math.random();
  return Math.min(Math.max(baseTime * multiplier, 1000), 8000); // 1-8 seconds
}

// Espera antes de enviar como se estivesse digitando. Não chama a Z-API (ela não tem "digitando").
// Com o tamanho da mensagem: 0,06s por letra + 1s a cada 300 letras, mínimo 1,5s; sem ele, 3 a 6s.
/**
 * NOTE: Z-API does NOT support sending typing indicators (COMPOSING status)
 * The /typing endpoint does not exist. Z-API only provides a webhook to RECEIVE
 * typing status from other users, not to SEND it.
 * 
 * This function now only adds a human-like delay before sending messages,
 * without calling any Z-API endpoint.
 * 
 * @param _instanceId Z-API instance ID (unused)
 * @param _token Z-API token (unused)
 * @param _clientToken Z-API client token (unused)
 * @param phone Target phone number (for logging)
 * @param durationSeconds Delay duration (default 3-5s random)
 * @returns Promise that resolves after delay
 */
export async function simulateTyping(
  _instanceId: string,
  _token: string,
  _clientToken: string | null | undefined,
  phone: string,
  durationSecondsOrMessageLength?: number,
  treatAsMessageLength: boolean = false,
): Promise<void> {
  // Nova regra: se `messageLength` for informado (via treatAsMessageLength=true),
  // usar 0,06s por caractere + 1s por múltiplo de 300 caracteres.
  let waitMs: number;
  if (treatAsMessageLength && typeof durationSecondsOrMessageLength === "number") {
    const len = Math.max(0, durationSecondsOrMessageLength | 0);
    waitMs = len * 60 + Math.floor(len / 300) * 1000;
    // Piso mínimo para não parecer instantâneo em mensagens muito curtas
    waitMs = Math.max(waitMs, 1500);
  } else {
    const duration = durationSecondsOrMessageLength ?? (3 + Math.floor(Math.random() * 3));
    waitMs = duration * 1000 + Math.random() * 1000;
  }
  console.log(`[simulateTyping] ⏱️ Human-like delay for ${phone}: ${(waitMs/1000).toFixed(1)}s (Note: Z-API does not support typing indicators)`);
  await new Promise(resolve => setTimeout(resolve, waitMs));
}
