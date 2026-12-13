// Minimal Web Push helper (VAPID + aes128gcm) for Deno.
// Uses npm:web-push under the hood.
//
// web-push.ts — Envia notificação push para o navegador/celular da cliente (assinado com as chaves VAPID).
// Quem usa: Edge Functions push-dispatch e push-send-campaign, e _shared/admin-push-notify.ts.
// Chaves vêm das variáveis de ambiente VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY e VAPID_SUBJECT.
// deno-lint-ignore-file no-explicit-any
import webpush from "npm:web-push@3.6.7";

/** Chaves VAPID e contato (e-mail ou site) lidos do ambiente. */
const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const RAW_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:contato@orderzaps.com";
// Sanitize: accept "mailto: <email>" / "<email>" / "email@x" and normalize to "mailto:email"
function normalizeSubject(s: string): string {
  let v = (s || "").trim();
  const emailMatch = v.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  if (emailMatch) return `mailto:${emailMatch[0]}`;
  if (v.startsWith("http")) return v;
  return "mailto:contato@orderzaps.com";
}
const VAPID_SUBJECT = normalizeSubject(RAW_SUBJECT);

// Configura a biblioteca com as chaves, se estiverem definidas (erro só gera aviso)
if (VAPID_PUBLIC && VAPID_PRIVATE) {
  try { webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE); } catch (_) { console.warn("[_shared/web-push] erro ignorado:", (_ as any)?.message ?? _); }
}

/** Assinatura push do navegador: endereço de entrega e chaves de criptografia. */
export interface PushEndpointSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/**
 * Envia uma notificação (validade de 24 h). Devolve ok ou o erro; "gone" = assinatura não existe mais
 * (404/410), então quem chamou pode apagá-la.
 */
export async function sendWebPush(
  sub: PushEndpointSub,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; statusCode?: number; error?: string; gone?: boolean }> {
  try {
    const res = await webpush.sendNotification(sub as any, JSON.stringify(payload), { TTL: 60 * 60 * 24 });
    return { ok: true, statusCode: (res as any)?.statusCode };
  } catch (e: any) {
    const code = e?.statusCode || 0;
    const gone = code === 404 || code === 410;
    return { ok: false, statusCode: code, error: e?.body || e?.message || String(e), gone };
  }
}

/** Devolve a chave pública VAPID (o navegador precisa dela para assinar). */
export function getVapidPublicKey(): string { return VAPID_PUBLIC; }
