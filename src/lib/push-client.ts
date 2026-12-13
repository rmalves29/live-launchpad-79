/**
 * Arquivo: push-client.ts
 * Notificações push no navegador da CLIENTE (Web Push com chave VAPID).
 * Quem usa: PushOptInDialog, página de opt-in (src/pages/push/PushOptIn.tsx) e o checkout público.
 * Usa o service worker /push-sw.js e as Edge Functions push-vapid-public-key, push-subscribe e push-unsubscribe.
 */
import { supabase } from '@/integrations/supabase/client';

/** Endereço do service worker que recebe as notificações. */
const SW_URL = '/push-sw.js';

/** Converte a chave VAPID (base64 de URL) no formato que o navegador exige. */
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** O navegador aceita push? (precisa de service worker, PushManager e Notification). */
export function isPushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** Tipo de aparelho da cliente. */
export type DevicePlatform = 'ios' | 'android' | 'desktop';

/** Identifica o aparelho da cliente (iPhone/iPad, Android ou computador) pelo navegador. */
export function detectDevicePlatform(): DevicePlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua) && !(window as any).MSStream) return 'ios';
  // iPadOS 13+ se apresenta como Mac, mas tem tela de toque
  if (/Macintosh/.test(ua) && typeof window !== 'undefined' && (navigator as any).maxTouchPoints > 1) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

/** Nome amigável do tipo de aparelho. */
export function devicePlatformLabel(platform: DevicePlatform): string {
  switch (platform) {
    case 'ios': return 'iPhone (iOS)';
    case 'android': return 'Android';
    default: return 'Computador';
  }
}

/** É iPhone/iPad fora do app instalado na tela inicial? (no iOS o push só funciona com o site instalado). */
export function isIosSafariNotStandalone(): boolean {
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) && !(window as any).MSStream;
  const isStandalone = (window.navigator as any).standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  return isIOS && !isStandalone;
}

/** Pega o registro do service worker de push (registra se ainda não existir). Devolve null se falhar. */
export async function getPushRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration(SW_URL);
    if (existing) return existing;
    return await navigator.serviceWorker.register(SW_URL, { scope: '/' });
  } catch (e) {
    console.error('[push] register failed', e);
    return null;
  }
}

/** Assinatura de push já existente neste navegador (ou null). */
export async function getExistingSubscription(): Promise<PushSubscription | null> {
  const reg = await getPushRegistration();
  if (!reg) return null;
  return reg.pushManager.getSubscription();
}

/** Busca a chave pública VAPID no servidor (Edge Function push-vapid-public-key). */
async function fetchPublicKey(): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke('push-vapid-public-key');
    if (error) return null;
    return (data as any)?.publicKey || null;
  } catch { return null; }
}

/** Dados da cliente enviados junto com a assinatura. */
export interface SubscribeArgs {
  tenantId: string;
  name?: string;
  phone?: string;
  instagramHandle?: string;
  customerId?: number | null;
}

/**
 * Pede permissão, assina o push no navegador e salva a assinatura no servidor (push-subscribe).
 * Devolve { ok: true } ou { ok: false, error } com a mensagem para mostrar.
 */
export async function subscribePush(args: SubscribeArgs): Promise<{ ok: boolean; error?: string }> {
  if (!isPushSupported()) return { ok: false, error: 'Navegador não suporta notificações push.' };
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, error: 'Permissão negada.' };
  const reg = await getPushRegistration();
  if (!reg) return { ok: false, error: 'Não foi possível registrar o Service Worker.' };
  const publicKey = await fetchPublicKey();
  if (!publicKey) return { ok: false, error: 'Chave VAPID indisponível.' };

  // Reaproveita a assinatura existente ou cria uma nova com a chave da plataforma
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  // Salva no servidor (endpoint + chaves) junto com os dados da cliente
  const json = sub.toJSON();
  const { data, error } = await supabase.functions.invoke('push-subscribe', {
    body: {
      tenant_id: args.tenantId,
      customer_id: args.customerId ?? null,
      endpoint: json.endpoint,
      p256dh: json.keys?.p256dh,
      auth: json.keys?.auth,
      user_agent: navigator.userAgent,
      name: args.name || null,
      phone: args.phone || null,
      instagram_handle: args.instagramHandle || null,
    },
  });
  if (error || (data as any)?.success === false) {
    return { ok: false, error: (data as any)?.error || error?.message || 'Falha ao salvar' };
  }
  return { ok: true };
}

/** Cancela o push: avisa o servidor (push-unsubscribe) e remove a assinatura do navegador. Erros são ignorados. */
export async function unsubscribePush(): Promise<void> {
  const sub = await getExistingSubscription();
  if (!sub) return;
  try {
    await supabase.functions.invoke('push-unsubscribe', { body: { endpoint: sub.endpoint } });
  } catch {}
  try { await sub.unsubscribe(); } catch {}
}
