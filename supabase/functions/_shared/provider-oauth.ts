// Conexão com um clique do Mercado Pago e do Melhor Envio (OAuth 2).
// Regras puras (montar o link, trocar o código, renovar e ler a resposta), sem banco nem rede:
// as edge functions provider-oauth, provider-oauth-callback e provider-oauth-refresh só chamam isto.
// O aplicativo do Cartzy em cada serviço é um só (segredos MP_OAUTH_CLIENT_ID/SECRET e ME_CLIENT_ID/SECRET);
// o token de cada loja é gravado no mesmo campo que o token colado à mão já usava, então cobrança e frete não mudam.
// Também usado por bling-oauth.

/** Serviços com conexão por OAuth e a lista deles. */

export type OAuthProvider = "mercado_pago" | "melhor_envio";
export const OAUTH_PROVIDERS: OAuthProvider[] = ["mercado_pago", "melhor_envio"];

/** Credenciais do aplicativo do Cartzy no serviço (id e segredo). */
export type OAuthApp = { clientId: string; clientSecret: string };

/** Nome amigável de cada serviço (para mensagens na tela). */
export const PROVIDER_LABEL: Record<OAuthProvider, string> = {
  mercado_pago: "Mercado Pago",
  melhor_envio: "Melhor Envio",
};

/** Permissões pedidas ao Melhor Envio: cotar, comprar, gerar, imprimir e rastrear etiqueta, ler a conta. */
export const ME_SCOPES = [
  "shipping-calculate", "cart-read", "cart-write", "shipping-checkout", "shipping-generate",
  "shipping-print", "shipping-tracking", "shipping-cancel", "shipping-companies", "orders-read",
  "users-read", "companies-read",
];

/** Endereços de autorização (tela do serviço) e de troca/renovação de token. */
const AUTH_URL: Record<OAuthProvider, string> = {
  mercado_pago: "https://auth.mercadopago.com/authorization",
  melhor_envio: "https://melhorenvio.com.br/oauth/authorize",
};
const TOKEN_URL: Record<OAuthProvider, string> = {
  mercado_pago: "https://api.mercadopago.com/oauth/token",
  melhor_envio: "https://melhorenvio.com.br/oauth/token",
};
/** validade usada quando o serviço não informa (MP ~180 dias, ME 30 dias) */
const DEFAULT_TTL_S: Record<OAuthProvider, number> = { mercado_pago: 15_552_000, melhor_envio: 2_592_000 };
/** renova quando faltar menos que isto para vencer */
export const RENEW_BEFORE_MS: Record<OAuthProvider, number> = {
  mercado_pago: 30 * 86_400_000,
  melhor_envio: 10 * 86_400_000,
};
/** o state (código de uso único do botão) vale 10 minutos */
export const STATE_TTL_MS = 10 * 60_000;

/** O Melhor Envio pede "Aplicação (e-mail de contato técnico)" em cada chamada; o e-mail vem do segredo ME_CONTACT_EMAIL. */
export function meUserAgent(env: (k: string) => string | undefined): string {
  const email = (env("ME_CONTACT_EMAIL") || "").trim();
  return `Cartzy (${email || "app.cartzy.com.br"})`;
}

/** Confere se o valor é um dos serviços aceitos (mercado_pago ou melhor_envio). */
export function isProvider(v: unknown): v is OAuthProvider {
  return v === "mercado_pago" || v === "melhor_envio";
}

/** Lê o aplicativo do Cartzy no serviço a partir das variáveis de ambiente; null = conexão automática ainda não liberada. */
export function oauthApp(provider: OAuthProvider, env: (k: string) => string | undefined): OAuthApp | null {
  const pick = (...keys: string[]) => keys.map((k) => (env(k) || "").trim()).find(Boolean) || "";
  const clientId = provider === "mercado_pago"
    ? pick("MP_OAUTH_CLIENT_ID")
    : pick("ME_CLIENT_ID", "MELHOR_ENVIO_CLIENT_ID");
  const clientSecret = provider === "mercado_pago"
    ? pick("MP_OAUTH_CLIENT_SECRET")
    : pick("ME_CLIENT_SECRET", "MELHOR_ENVIO_CLIENT_SECRET");
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Endereço de volta (o mesmo cadastrado nos dois aplicativos). */
export function callbackUrl(supabaseUrl: string): string {
  return `${String(supabaseUrl).replace(/\/+$/, "")}/functions/v1/provider-oauth-callback`;
}

/** Converte bytes em base64 seguro para URL (sem +, / e =). */
const b64url = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** Código aleatório (state e code_verifier): 64 caracteres seguros para URL. */
export function randomCode(): string {
  const b = new Uint8Array(48);
  crypto.getRandomValues(b);
  return b64url(b);
}

/** PKCE S256: o desafio enviado no link; o verificador fica só no banco. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

/**
 * Monta o link da tela de autorização do serviço. Mercado Pago leva o identificador da plataforma e o desafio PKCE;
 * Melhor Envio leva a lista de permissões (escopos).
 */
export function authorizationUrl(provider: OAuthProvider, opts: { clientId: string; redirectUri: string; state: string; codeChallenge?: string }): string {
  const q = new URLSearchParams();
  q.set("client_id", opts.clientId);
  q.set("response_type", "code");
  q.set("redirect_uri", opts.redirectUri);
  q.set("state", opts.state);
  if (provider === "mercado_pago") {
    q.set("platform_id", "mp");
    if (opts.codeChallenge) {
      q.set("code_challenge", opts.codeChallenge);
      q.set("code_challenge_method", "S256");
    }
  } else {
    q.set("scope", ME_SCOPES.join(" "));
  }
  return `${AUTH_URL[provider]}?${q.toString()}`;
}

/** Pedido HTTP pronto (endereço, cabeçalhos e corpo JSON) para trocar ou renovar o token. */
export type TokenRequest = { url: string; headers: Record<string, string>; body: string };

/** Pedido que troca o código da volta pelo token (ou renova com o refresh_token). */
export function tokenRequest(
  provider: OAuthProvider,
  app: OAuthApp,
  grant: { type: "authorization_code"; code: string; redirectUri: string; codeVerifier?: string } | { type: "refresh_token"; refreshToken: string },
  userAgent = "Cartzy (app.cartzy.com.br)",
): TokenRequest {
  const body: Record<string, string> = { client_id: app.clientId, client_secret: app.clientSecret, grant_type: grant.type };
  if (grant.type === "authorization_code") {
    body.code = grant.code;
    body.redirect_uri = grant.redirectUri;
    if (provider === "mercado_pago" && grant.codeVerifier) body.code_verifier = grant.codeVerifier;
  } else {
    body.refresh_token = grant.refreshToken;
  }
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (provider === "melhor_envio") headers["User-Agent"] = userAgent;
  return { url: TOKEN_URL[provider], headers, body: JSON.stringify(body) };
}

/** Resultado da leitura do token: sucesso com os dados, ou erro dizendo se o acesso foi revogado/expirou (invalidGrant). */
export type TokenResult =
  | { ok: true; accessToken: string; refreshToken: string | null; expiresAt: string; publicKey: string | null; accountId: string | null; scope: string | null }
  | { ok: false; error: string; invalidGrant: boolean };

/** Lê a resposta do serviço. `now` em ms (para teste). */
export function parseTokenResponse(provider: OAuthProvider, status: number, raw: string, now = Date.now()): TokenResult {
  let data: any = null;
  try { data = JSON.parse(raw); } catch { data = null; }
  // Texto do erro e se é "acesso inválido" (precisa reconectar)
  const errText = String(data?.error_description || data?.message || data?.error || "").slice(0, 200);
  const invalidGrant = /invalid_grant|invalid_token|expired|revoked/i.test(`${data?.error || ""} ${errText}`);
  if (status < 200 || status >= 300 || !data?.access_token) {
    return { ok: false, error: errText || `O ${PROVIDER_LABEL[provider]} recusou (HTTP ${status})`, invalidGrant };
  }
  // Validade: a informada pelo serviço ou a padrão de cada um
  const ttl = Number(data.expires_in) > 0 ? Number(data.expires_in) : DEFAULT_TTL_S[provider];
  return {
    ok: true,
    accessToken: String(data.access_token),
    refreshToken: data.refresh_token ? String(data.refresh_token) : null,
    expiresAt: new Date(now + ttl * 1000).toISOString(),
    publicKey: data.public_key ? String(data.public_key) : null,
    accountId: data.user_id != null ? String(data.user_id) : null,
    scope: data.scope ? String(data.scope) : null,
  };
}

/** Precisa renovar agora? (tem refresh_token e falta pouco para vencer, ou já venceu) */
export function needsRenewal(provider: OAuthProvider, expiresAt: string | null | undefined, now = Date.now()): boolean {
  if (!expiresAt) return false;
  const t = Date.parse(expiresAt);
  if (!Number.isFinite(t)) return false;
  return t - now <= RENEW_BEFORE_MS[provider];
}

/** Para onde a volta leva a lojista no painel, com o resultado para o aviso na tela. */
export function backToPanel(baseUrl: string, provider: OAuthProvider | null, result: "success" | "error", reason?: string): string {
  let b = String(baseUrl || "").trim();
  if (!/^https?:\/\//.test(b)) b = `https://${b}`;
  const u = new URL("/integracoes", b);
  u.searchParams.set("conexao", provider || "desconhecida");
  u.searchParams.set("resultado", result);
  if (reason) u.searchParams.set("motivo", reason.slice(0, 160));
  return u.toString();
}
