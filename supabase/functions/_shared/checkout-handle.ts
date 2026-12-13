// Chave gravada em customer_phone quando o pedido da live entra antes do cadastro.
// Instagram (instagram-webhook): "@usuario". TikTok (tiktok-live-comment): "@tiktok:usuario".
// O checkout por @ usa esta chave para achar esses pedidos mesmo depois que a
// cliente se cadastra com telefone (o pedido continua gravado no @).

export type HandleLookup = "instagram" | "tiktok";

export function cleanHandle(value: unknown): string {
  return String(value ?? "").trim().replace(/^@+/, "").replace(/\s+/g, "");
}

export function handleOrderKey(lookupType: HandleLookup, handle: unknown): string {
  const h = cleanHandle(handle);
  if (!h) return "";
  return lookupType === "tiktok" ? `@tiktok:${h}` : `@${h}`;
}

/** Junta duas listas de pedidos sem repetir o mesmo id (mantém a ordem da primeira). */
export function mergeOrdersById<T extends { id: unknown }>(first: T[], second: T[]): T[] {
  const seen = new Set(first.map((o) => o.id));
  const out = [...first];
  for (const o of second) {
    if (!seen.has(o.id)) {
      seen.add(o.id);
      out.push(o);
    }
  }
  return out;
}
