// Aplicativo do Bling usado por uma integração.
// - app_mode = 'cartzy': a loja conectou com um clique pelo aplicativo único do Cartzy
//   (segredos BLING_APP_CLIENT_ID / BLING_APP_CLIENT_SECRET; nunca ficam na tabela, que a loja consegue ler).
// - app_mode = 'proprio' (padrão, como sempre foi): a loja criou o próprio aplicativo e salvou client_id/secret.
// Quem usa: bling-oauth, bling-oauth-callback, bling-refresh-tokens, bling-sync-orders, bling-sync-products, bling-webhook,
// bling-import-products, sync-address-bling, sync-bling-tracking e bling-product-sync.ts.
// deno-lint-ignore-file no-explicit-any

/** Par de credenciais de um aplicativo do Bling. */
export type BlingAppCreds = { client_id: string; client_secret: string };

/** Aplicativo único do Cartzy no Bling, ou null se os segredos não estão configurados. */
export function cartzyBlingApp(): BlingAppCreds | null {
  const id = (Deno.env.get("BLING_APP_CLIENT_ID") || "").trim();
  const secret = (Deno.env.get("BLING_APP_CLIENT_SECRET") || "").trim();
  return id && secret ? { client_id: id, client_secret: secret } : null;
}

// Fase de teste: o botão "Conectar com Bling" (aplicativo do Cartzy) só aparece para estas lojas.
// Para liberar para todas, esvazie a lista.
export const CARTZY_APP_PILOT_TENANTS: string[] = [
  "b82a01c9-dbab-4f4d-b412-bb29fca58ffd", // Cartzy (cartzy-e5fde2)
  "d5671cfb-9c42-4c44-8f94-0a19a39473d8", // Cartzy (orderzap)
];

/** A loja pode usar a conexão com um clique? (segredos configurados + liberada na fase de teste) */
export function cartzyAppAllowedFor(tenantId: string): boolean {
  if (!cartzyBlingApp()) return false;
  return CARTZY_APP_PILOT_TENANTS.length === 0 || CARTZY_APP_PILOT_TENANTS.includes(String(tenantId));
}

/** A integração usa o aplicativo do Cartzy (conexão com um clique)? */
export function usesCartzyApp(integ: any): boolean {
  return String(integ?.app_mode || "") === "cartzy";
}

/** Credenciais certas para renovar o token / trocar o código desta integração. */
export function blingAppCreds(integ: any): BlingAppCreds | null {
  if (usesCartzyApp(integ)) return cartzyBlingApp();
  if (integ?.client_id && integ?.client_secret) return { client_id: String(integ.client_id), client_secret: String(integ.client_secret) };
  return null;
}

/** Cabeçalho Basic para o endpoint de token do Bling (ou null sem credenciais). */
export function blingBasicAuth(integ: any): string | null {
  const c = blingAppCreds(integ);
  return c ? `Basic ${btoa(`${c.client_id}:${c.client_secret}`)}` : null;
}
