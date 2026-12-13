// Boas-vindas da nova empresa pelo WhatsApp da Manuela (instância jarvis-manuela, tenant do Jarvis).
// 1ª mensagem (acesso + senha) sai na hora; a 2ª (link de pagamento do plano) fica na fila
// tenant_welcome_jobs e o affiliate-meeting-reminders (cron de 1 min) manda 5 minutos depois.
// A senha nunca é gravada: só passa por aqui para montar a mensagem.
// Só super_admin.
// Edge function "tenant-welcome". Quem chama: telas src/pages/empresas/WelcomeSend.tsx e src/pages/empresas/Index.tsx.
// Tabelas: tenants, profiles, pagarme_recurring_links (link de pagamento do plano), tenant_welcome_jobs (fila da 2ª mensagem).
// Envio pela Manuela (_shared/manuela-send.ts). Com "regenerate" gera senha nova no padrão e troca no login da empresa.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { welcomeMessage } from "../_shared/tenant-onboarding.ts";
import { getModulePlan } from "../_shared/plan-modules.ts";
import { sendByManuela as sendManuela } from "../_shared/manuela-send.ts";
import { patternPassword, paymentMessage, PAYMENT_DELAY_MS, waNumber } from "../_shared/tenant-welcome.ts";

/** Cabeçalhos CORS: chamada direto do navegador. */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
/** Resposta JSON com os cabeçalhos CORS. */
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const url = Deno.env.get("SUPABASE_URL") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const sb = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

/** Manda a mensagem pelo WhatsApp da Manuela. Devolve o texto do erro ou vazio se deu certo. */
const sendByManuela = (phone: string, message: string) => sendManuela(sb, phone, message);

// ===== Seção: Entrada da função =====
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    // Só super_admin logado
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
    const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: userData } = await userClient.auth.getUser();
    if (!userData?.user) return json({ error: "Unauthorized" }, 401);
    const { data: prof } = await sb.from("profiles").select("role").eq("id", userData.user.id).single();
    if (prof?.role !== "super_admin") return json({ error: "Forbidden: super_admin role required" }, 403);

    // Dados enviados pela tela (loja, WhatsApp do responsável, nome, plano e senha)
    const body = await req.json().catch(() => ({}));
    const tenantId = String(body.tenant_id || "");
    const phone = waNumber(body.phone);
    const contactName = String(body.contact_name || "").trim();
    const planKey = body.plan_key ? String(body.plan_key) : null;
    const regenerate = body.regenerate === true;
    if (!tenantId) return json({ error: "tenant_id obrigatório" }, 400);
    if (phone.length < 12) return json({ error: "WhatsApp do responsável inválido" }, 400);
    const plan = planKey ? getModulePlan(planKey) : null;
    if (planKey && !plan) return json({ error: "Produto inválido" }, 400);

    const { data: tenant } = await sb.from("tenants").select("id, name, admin_email, admin_user_id").eq("id", tenantId).maybeSingle();
    if (!tenant) return json({ error: "Empresa não encontrada" }, 404);
    if (!tenant.admin_email || !tenant.admin_user_id) return json({ error: "A empresa ainda não tem login de administrador" }, 400);

    // Link de pagamento antes de qualquer envio: sem link, não manda nada pela metade.
    let link: { url: string } | null = null;
    if (plan) {
      const { data } = await sb.from("pagarme_recurring_links").select("url")
        .eq("name", plan.name).eq("status", "active").order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (!data?.url) return json({ error: `Não há link de pagamento ativo para "${plan.name}" em Links recorrentes` }, 400);
      link = data;
    }

    // Senha: usa a informada ou gera uma nova (e já troca no login da empresa)
    let password = String(body.password || "");
    if (regenerate) {
      password = patternPassword(contactName, tenant.name);
      const { error: pwErr } = await sb.auth.admin.updateUserById(tenant.admin_user_id, { password });
      if (pwErr) return json({ error: `Não consegui gerar a senha nova: ${pwErr.message}` }, 400);
    }
    if (!password) return json({ error: "Senha não informada" }, 400);

    // 1ª mensagem (acesso + senha) sai agora
    const welcome = welcomeMessage({ contact_name: contactName, company_name: tenant.name, admin_email: tenant.admin_email }, password);
    const sendErr = await sendByManuela(phone, welcome);
    if (sendErr) return json({ sent: false, error: sendErr, password_changed: regenerate });

    // 2ª mensagem (link de pagamento) vai para a fila e sai depois do intervalo configurado
    let paymentAt: string | null = null;
    if (plan && link) {
      paymentAt = new Date(Date.now() + PAYMENT_DELAY_MS).toISOString();
      const { error: jobErr } = await sb.from("tenant_welcome_jobs").insert({
        tenant_id: tenantId, phone, send_after: paymentAt,
        message: paymentMessage({ contactName, companyName: tenant.name, planName: plan.name, price: plan.price, url: link.url }),
      });
      if (jobErr) return json({ sent: true, payment_at: null, payment_error: jobErr.message });
    }
    return json({ sent: true, payment_at: paymentAt });
  } catch (e: any) {
    console.error("[tenant-welcome]", e);
    return json({ error: e?.message || String(e) }, 500);
  }
});
