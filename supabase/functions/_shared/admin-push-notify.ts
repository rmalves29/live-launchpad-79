// Envia push para os admins inscritos no tenant Cartzy.
// Usado para alertar sobre novos cadastros / upgrades de plano no Fluxo de Envio.
// Quem chama: pagarme-subscription-webhook, asaas-webhook e landing-fluxo-signup.
// Tabelas: push_subscriptions (inscrições de push ativas da loja Cartzy) e tenants (nome e logo para o ícone).
// Nunca quebra quem chamou: qualquer erro vira só um log e a resposta "0 enviados".
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendWebPush } from "./web-push.ts";

// A loja "Cartzy" da plataforma (id vem de platform.ts) é onde os admins se inscrevem para receber push.
import { ORDERZAP_TENANT_ID } from "./platform.ts";
export const CARTZY_TENANT_ID = ORDERZAP_TENANT_ID;

/** Dados do aviso: título, texto, link ao clicar (padrão /empresas) e etiqueta para agrupar avisos. */
export interface AdminNotifyArgs {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

/**
 * Manda o push para todos os aparelhos inscritos da loja Cartzy.
 * Devolve quantos foram enviados e quantos falharam. Inscrição que não existe mais é desativada.
 */
export async function notifyCartzyAdmins(args: AdminNotifyArgs): Promise<{ sent: number; failed: number }> {
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return { sent: 0, failed: 0 };

    // Busca as inscrições de push ativas.
    const sb = createClient(supabaseUrl, serviceKey);
    const { data: subs } = await sb
      .from("push_subscriptions")
      .select("*")
      .eq("tenant_id", CARTZY_TENANT_ID)
      .eq("is_active", true);

    if (!subs || subs.length === 0) return { sent: 0, failed: 0 };

    let sent = 0;
    let failed = 0;
    // Fetch Cartzy branding (logo as icon)
    const { data: tenantRow } = await sb.from("tenants").select("name, logo_url").eq("id", CARTZY_TENANT_ID).maybeSingle();
    const tenantName = (tenantRow as any)?.name?.trim() || "Cartzy";
    const tenantIcon = (tenantRow as any)?.logo_url || undefined;
    const displayTitle = args.title.toLowerCase().startsWith(tenantName.toLowerCase())
      ? args.title
      : `${tenantName} · ${args.title}`;
    // Título com o nome da loja na frente (se ainda não tiver) e link padrão para a tela de empresas.
    const payload = {
      title: displayTitle,
      body: args.body,
      url: args.url || "/empresas",
      tag: args.tag,
      icon: tenantIcon,
    };
    // Envia um por um; se o navegador disser que a inscrição acabou, marca como inativa.
    for (const s of subs as any[]) {
      const res = await sendWebPush(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
      );
      if (res.ok) {
        sent++;
      } else {
        failed++;
        if (res.gone) await sb.from("push_subscriptions").update({ is_active: false }).eq("id", s.id);
      }
    }
    return { sent, failed };
  } catch (e) {
    console.error("[admin-push-notify] error:", (e as any)?.message || e);
    return { sent: 0, failed: 0 };
  }
}
