// Regra única e obrigatória para todas as transportadoras/ERPs:
// a mensagem de "pedido enviado" só pode sair quando a transportadora
// confirmar a POSTAGEM/COLETA de fato. Gerar etiqueta NÃO é postagem.
//
// Esta função analisa apenas VALORES de status/descrição de eventos,
// nunca o JSON inteiro (nomes de campos como "postedAt": null geravam
// falso positivo e disparavam a mensagem antes do envio real).
//
// Quem usa: Edge Functions de frete e ERP (frenet-labels, frenet-tracking-sync, mandabem-labels, mandae-labels,
//   superfrete-labels, olist-orders, bling-sync-orders, bling-webhook, sync-bling-tracking).
// Tabela lida: shipping_integrations.

/** Palavras que indicam que o objeto já foi postado/coletado/está a caminho. */
const POSTED_PATTERN =
  /(postad|postagem|posted|objeto recebido|coletad|coleta realizada|collected|shipped|em tr[âa]nsito|in[_ -]?transit|encaminhad|saiu para entrega|out[_ -]?for[_ -]?delivery|entregue|delivered)/i;

/** Palavras que indicam que ainda NÃO foi postado (aguardando, etiqueta criada, cancelado...). Têm prioridade. */
const NOT_POSTED_PATTERN =
  /(aguardando|pendente|pending|created|criad|label|etiqueta|pre[_ -]?postagem|waiting|cancel)/i;

/**
 * Junta os textos de status/descrição de um retorno da transportadora, olhando só alguns campos conhecidos,
 * descendo até 4 níveis (listas e objetos). Devolve a lista de textos encontrados.
 */
function pickStrings(value: unknown, depth = 0): string[] {
  if (depth > 4 || value === null || value === undefined) return [];
  if (typeof value === "string") return [value];
  if (typeof value === "number" || typeof value === "boolean") return [];
  if (Array.isArray(value)) return value.flatMap((v) => pickStrings(v, depth + 1));
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = [
      "status",
      "situacao",
      "situation",
      "description",
      "descricao",
      "descrição",
      "event",
      "eventName",
      "type",
      "name",
      "message",
      "title",
      "EventDescription",
      "TrackingEventStatus",
      "Status",
    ];
    return keys.flatMap((k) => pickStrings(obj[k], depth + 1));
  }
  return [];
}

/** Retorna true apenas se algum status/descrição indicar postagem real. */
export function isPostedFromEvents(payload: unknown): boolean {
  const texts = pickStrings(payload);
  return texts.some((t) => POSTED_PATTERN.test(t) && !NOT_POSTED_PATTERN.test(t));
}

/** Verifica um status simples (string) informado pela transportadora. */
export function isPostedStatus(status: unknown): boolean {
  const s = String(status ?? "").trim();
  if (!s) return false;
  return POSTED_PATTERN.test(s) && !NOT_POSTED_PATTERN.test(s);
}

/** Integrações de frete que têm API de rastreio própria (a confirmação de postagem vem delas). */
const CARRIER_APIS = ["mandae", "mandabem", "frenet", "superfrete", "melhor_envio"];

/**
 * Quando o tenant tem uma transportadora com API de rastreio ativa, a confirmação
 * de postagem deve vir da transportadora — o status do ERP (ex.: Bling "Atendido",
 * marcado já na geração da etiqueta) não pode liberar a mensagem de "pedido enviado".
 */
// ATENÇÃO: se a consulta falhar, devolve false (o ERP NÃO pode confirmar) — escolha conservadora, não é erro.
export async function erpCanConfirmPostage(supabase: any, tenantId: string): Promise<boolean> {
  try {
    const { data } = await supabase
      .from("shipping_integrations")
      .select("provider")
      .eq("tenant_id", tenantId)
      .eq("is_active", true);
    const providers = (data || []).map((r: any) => String(r.provider || "").toLowerCase());
    return !providers.some((p: string) => CARRIER_APIS.includes(p));
  } catch {
    return false;
  }
}
