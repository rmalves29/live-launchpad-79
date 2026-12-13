// Envio pelo WhatsApp da Manuela (instância jarvis-manuela, cadastrada no tenant do Jarvis). Não grava a mensagem.
// Quem usa: Edge Functions tenant-welcome e affiliate-meeting-reminders.
// Tabela: integration_whatsapp (busca a URL e o token da instância UAZAPI da Manuela).
// A constante logo abaixo é o id da loja (tenant) do Jarvis, onde está cadastrado o WhatsApp da Manuela.
// deno-lint-ignore-file no-explicit-any
export const MANUELA_TENANT_ID = "a7a1e5c0-7a2c-4b6e-9a11-0a1a2b3c4d5e";

/**
 * Envia um texto pelo WhatsApp da Manuela (UAZAPI, rota de envio de texto), com limite de 60 s.
 * Devolve null se deu certo, ou uma mensagem de erro em texto.
 */
export async function sendByManuela(sb: any, phone: string, text: string): Promise<string | null> {
  const { data, error } = await sb.from("integration_whatsapp").select("uazapi_url, uazapi_token")
    .eq("tenant_id", MANUELA_TENANT_ID).eq("is_active", true).maybeSingle();
  if (error || !data?.uazapi_url || !data?.uazapi_token) return "WhatsApp da Manuela não configurado no Cartzy";
  // Cancela a chamada se a UAZAPI não responder em 60 segundos
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000);
  try {
    const r = await fetch(`${String(data.uazapi_url).replace(/\/+$/, "")}/send/text`, {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", token: data.uazapi_token },
      body: JSON.stringify({ number: phone, text }),
    });
    if (r.ok) return null;
    return `uazapi ${r.status}: ${(await r.text()).replace(/\s+/g, " ").slice(0, 200)}`;
  } catch (e: any) {
    return e?.name === "AbortError" ? "WhatsApp não respondeu (timeout)" : String(e?.message || e);
  } finally {
    clearTimeout(timer);
  }
}
