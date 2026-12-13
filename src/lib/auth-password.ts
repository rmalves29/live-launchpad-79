/**
 * Arquivo: auth-password.ts
 * Login com e-mail e senha "resistente" a falha de rede, usado pelas telas de login (pages/Auth.tsx e outras).
 * Ordem: (1) confere o limite de tentativas na Edge Function login-rate-limit; (2) tenta o login normal do Supabase;
 * (3) se der erro de REDE, tenta por XMLHttpRequest (escapa do proxy do preview do Lovable) e (4) por fetch direto.
 * Depois registra falha (senha errada) ou sucesso no login-rate-limit, para bloquear quem erra demais.
 * Também exporta as funções que dizem se um erro é de senha errada ou de conexão.
 */
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

/** Formato simples de erro de login (mensagem + código HTTP). */
type AuthLikeError = {
  message: string;
  name?: string;
  status?: number;
  statusCode?: number;
};

/** Resultado do login no mesmo formato do Supabase: { data: { user, session }, error }. */
type ResilientSignInResult = {
  data: {
    user: User | null;
    session: Session | null;
  };
  error: AuthLikeError | null;
};

// Endereço e chave pública (anon) do Supabase, usados nas tentativas diretas sem o SDK
const SUPABASE_URL = "https://hxtbsieodbtzgcvvkeqx.supabase.co";

const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imh4dGJzaWVvZGJ0emdjdnZrZXF4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTUyMTkzMDMsImV4cCI6MjA3MDc5NTMwM30.iUYXhv6t2amvUSFsQQZm_jU-ofWD5BGNkj1X0XgCpn4";

// Chaves do localStorage onde o Supabase guarda a sessão (limpas antes das tentativas alternativas)
const SUPABASE_PROJECT_REF = new URL(SUPABASE_URL).hostname.split(".")[0];
const AUTH_STORAGE_KEYS = [
  `sb-${SUPABASE_PROJECT_REF}-auth-token`,
  "supabase.auth.token",
];

/** Tira a mensagem de qualquer tipo de erro. */
function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }

  return "Erro desconhecido de autenticação";
}

/** Tira o código HTTP (status/statusCode) do erro, se houver. */
function getErrorStatus(error: unknown) {
  if (!error || typeof error !== "object") return undefined;

  const maybeStatus =
    (error as { status?: unknown; statusCode?: unknown }).status ??
    (error as { status?: unknown; statusCode?: unknown }).statusCode;

  return typeof maybeStatus === "number" ? maybeStatus : undefined;
}

/** Converte qualquer erro no formato AuthLikeError. */
function toAuthLikeError(error: unknown, fallbackStatus?: number): AuthLikeError {
  return {
    message: getErrorMessage(error),
    name: error instanceof Error ? error.name : undefined,
    status: getErrorStatus(error) ?? fallbackStatus,
    statusCode: getErrorStatus(error) ?? fallbackStatus,
  };
}

/**
 * Diz se o erro é de e-mail/senha errados.
 * ATENÇÃO: qualquer erro com status 400 também conta como senha errada (e soma uma falha no limite de tentativas).
 */
export function isInvalidCredentialsError(error: unknown) {
  const message = getErrorMessage(error).toLowerCase();
  const status = getErrorStatus(error);

  return (
    message.includes("invalid login credentials") ||
    message.includes("invalid login") ||
    message.includes("invalid_credentials") ||
    status === 400
  );
}

/** Pergunta ao login-rate-limit se este e-mail está bloqueado por excesso de erros. Se falhar, libera. */
async function checkRateLimit(email: string): Promise<{ blocked: boolean; retryAfterSeconds?: number }> {
  try {
    const { data, error } = await supabase.functions.invoke("login-rate-limit", {
      body: { action: "check", email },
    });
    if (error || !data) return { blocked: false };
    return { blocked: !!data.blocked, retryAfterSeconds: data.retryAfterSeconds };
  } catch {
    return { blocked: false };
  }
}

/** Registra uma tentativa com senha errada no login-rate-limit. */
async function recordLoginFailure(email: string): Promise<void> {
  try {
    await supabase.functions.invoke("login-rate-limit", { body: { action: "record_failure", email } });
  } catch {
    // noop — não deve impedir o fluxo de login
  }
}

/** Registra login com sucesso no login-rate-limit (zera as falhas). */
async function recordLoginSuccess(email: string): Promise<void> {
  try {
    await supabase.functions.invoke("login-rate-limit", { body: { action: "record_success", email } });
  } catch {
    // noop
  }
}

/** Erro de "muitas tentativas" (status 429) com quantos minutos esperar (15 se não souber). */
function rateLimitedError(retryAfterSeconds?: number): AuthLikeError {
  const minutes = retryAfterSeconds ? Math.ceil(retryAfterSeconds / 60) : 15;
  return {
    message: `Muitas tentativas de login com senha incorreta. Tente novamente em ${minutes} minuto${minutes > 1 ? "s" : ""}.`,
    status: 429,
    statusCode: 429,
  };
}

/** Diz se o erro é de conexão (sem internet, bloqueio do navegador, falha de fetch). */
export function isNetworkAuthError(error: unknown) {
  const message = getErrorMessage(error).toLowerCase();

  return (
    message.includes("failed to fetch") ||
    message.includes("networkerror") ||
    message.includes("network error") ||
    message.includes("load failed") ||
    message.includes("fetch resource") ||
    message.includes("network request failed")
  );
}

/** Apaga a sessão salva no navegador. */
function clearLocalAuthArtifacts() {
  AUTH_STORAGE_KEYS.forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // noop
    }
  });
}

/**
 * Fallback usando XMLHttpRequest para contornar o proxy de fetch do Preview Lovable.
 * O proxy intercepta window.fetch mas não intercepta XMLHttpRequest.
 */
function xhrPost(url: string, body: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url, true);
    
    Object.entries(headers).forEach(([key, value]) => {
      xhr.setRequestHeader(key, value);
    });
    
    xhr.onload = () => {
      resolve({ status: xhr.status, body: xhr.responseText });
    };
    
    xhr.onerror = () => {
      reject(new Error("XMLHttpRequest falhou - verifique sua conexão de internet"));
    };
    
    xhr.ontimeout = () => {
      reject(new Error("Timeout na requisição de autenticação"));
    };
    
    xhr.timeout = 15000; // 15 segundos
    xhr.send(body);
  });
}

/** Login direto na API de autenticação do Supabase via XMLHttpRequest; se der certo, grava a sessão no cliente. */
async function signInWithXHR(email: string, password: string): Promise<ResilientSignInResult> {
  try {
    console.info("[auth] Tentando login via XMLHttpRequest (bypass do proxy)");
    
    const url = `${SUPABASE_URL}/auth/v1/token?grant_type=password`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "apikey": SUPABASE_ANON_KEY,
      "Authorization": `Bearer ${SUPABASE_ANON_KEY}`,
      "X-Client-Info": "cartzy-auth-xhr-fallback",
    };
    const body = JSON.stringify({ email, password });
    
    const response = await xhrPost(url, body, headers);
    
    let payload: any = null;
    try {
      payload = JSON.parse(response.body);
    } catch {
      // ignore parse errors
    }

    // Erro da API (ex.: senha errada): devolve a mensagem que veio
    if (response.status >= 400) {
      const errorMessage =
        payload?.msg ||
        payload?.error_description ||
        payload?.message ||
        payload?.error ||
        `Falha na autenticação (${response.status})`;

      return {
        data: { user: null, session: null },
        error: {
          message: String(errorMessage),
          status: response.status,
          statusCode: response.status,
        },
      };
    }

    // Resposta sem tokens: erro
    if (!payload?.access_token || !payload?.refresh_token) {
      return {
        data: { user: null, session: null },
        error: {
          message: "Resposta de autenticação inválida recebida do Supabase.",
        },
      };
    }

    // Injetar a sessão no cliente Supabase
    const { data, error } = await supabase.auth.setSession({
      access_token: payload.access_token,
      refresh_token: payload.refresh_token,
    });

    return {
      data: {
        user: data.user,
        session: data.session,
      },
      error: error ? toAuthLikeError(error) : null,
    };
  } catch (error) {
    console.error("[auth] XMLHttpRequest fallback falhou:", error);
    return {
      data: { user: null, session: null },
      error: toAuthLikeError(error),
    };
  }
}

/** Mesmo login direto, mas com fetch (último recurso). */
async function signInWithDirectFetch(email: string, password: string): Promise<ResilientSignInResult> {
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      mode: "cors",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "X-Client-Info": "cartzy-auth-fallback",
      },
      body: JSON.stringify({ email, password }),
    });

    const payload: any = await response.json().catch(() => null);

    if (!response.ok) {
      const errorMessage =
        payload?.msg ||
        payload?.error_description ||
        payload?.message ||
        payload?.error ||
        `Falha na autenticação (${response.status})`;

      return {
        data: { user: null, session: null },
        error: {
          message: String(errorMessage),
          status: response.status,
          statusCode: response.status,
        },
      };
    }

    if (!payload?.access_token || !payload?.refresh_token) {
      return {
        data: { user: null, session: null },
        error: {
          message: "Resposta de autenticação inválida recebida do Supabase.",
        },
      };
    }

    const { data, error } = await supabase.auth.setSession({
      access_token: payload.access_token,
      refresh_token: payload.refresh_token,
    });

    return {
      data: {
        user: data.user,
        session: data.session,
      },
      error: error ? toAuthLikeError(error) : null,
    };
  } catch (error) {
    return {
      data: { user: null, session: null },
      error: toAuthLikeError(error),
    };
  }
}

/**
 * Login com senha usado pelas telas. Respeita o bloqueio por excesso de tentativas e
 * registra falha/sucesso. Devolve { data: { user, session }, error }.
 */
export async function signInWithPasswordResilient(
  email: string,
  password: string,
): Promise<ResilientSignInResult> {
  const rateLimit = await checkRateLimit(email);
  if (rateLimit.blocked) {
    return { data: { user: null, session: null }, error: rateLimitedError(rateLimit.retryAfterSeconds) };
  }

  const result = await attemptSignInWithFallbacks(email, password);

  if (result.error) {
    if (isInvalidCredentialsError(result.error)) {
      await recordLoginFailure(email);
    }
  } else {
    await recordLoginSuccess(email);
  }

  return result;
}

/** Tenta o login em até 3 jeitos; só passa para o próximo quando o erro é de rede. */
async function attemptSignInWithFallbacks(
  email: string,
  password: string,
): Promise<ResilientSignInResult> {
  // =====================================================
  // Tentativa 1: SDK padrão do Supabase
  // =====================================================
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (!error) {
      console.info("[auth] Login via SDK padrão OK");
      return {
        data: {
          user: data.user,
          session: data.session,
        },
        error: null,
      };
    }

    if (!isNetworkAuthError(error)) {
      return {
        data: {
          user: data.user,
          session: data.session,
        },
        error: toAuthLikeError(error),
      };
    }

    console.warn("[auth] SDK falhou com erro de rede, tentando fallbacks...", {
      origin: window.location.origin,
      online: navigator.onLine,
    });
  } catch (error) {
    if (!isNetworkAuthError(error)) {
      throw error;
    }

    console.warn("[auth] SDK lançou erro de rede, tentando fallbacks...", {
      origin: window.location.origin,
      online: navigator.onLine,
    });
  }

  // Limpar artefatos antes dos fallbacks
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // noop
  }
  clearLocalAuthArtifacts();

  // =====================================================
  // Tentativa 2: XMLHttpRequest (bypass do proxy do Preview)
  // =====================================================
  const xhrResult = await signInWithXHR(email, password);
  if (!xhrResult.error) {
    console.info("[auth] Login via XMLHttpRequest OK");
    return xhrResult;
  }

  console.warn("[auth] XMLHttpRequest falhou, tentando fetch direto...", xhrResult.error);

  // =====================================================
  // Tentativa 3: fetch direto como último recurso
  // =====================================================
  const fetchResult = await signInWithDirectFetch(email, password);

  if (fetchResult.error) {
    console.error("[auth] Todos os métodos de login falharam", {
      origin: window.location.origin,
      online: navigator.onLine,
      xhrError: xhrResult.error,
      fetchError: fetchResult.error,
    });
  } else {
    console.info("[auth] Login via fetch direto OK");
  }

  return fetchResult;
}
