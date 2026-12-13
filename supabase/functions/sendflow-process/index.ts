/**
 * sendflow-process — o "MOTOR" do SendFlow do Cartzy.
 * Pega a fila de um envio (job) e manda, um por um, cada produto para cada grupo de WhatsApp,
 * respeitando as pausas anti-bloqueio. Grava o progresso no banco para a tela acompanhar.
 *
 * QUEM CHAMA ESTA FUNÇÃO
 *  - sendflow-runner (que a tela chama ao clicar em "Enviar" ou "Retomar" e que o agendador chama na hora marcada);
 *  - ela mesma (selfReinvoke), quando chega perto de 120 s de execução e precisa continuar numa chamada nova;
 *  - sendflow-watchdog (vigia agendado), quando um job "running" ficou 10 min sem atualizar.
 *  Corpo do pedido: { job_id, tenant_id, mode? }. Com mode "sync" processa tudo e só responde no fim;
 *  sem mode responde 202 na hora e processa em segundo plano (EdgeRuntime.waitUntil).
 *
 * TABELAS USADAS
 *  - sending_jobs ........ o envio: status, contadores e configurações/contagem regressiva em job_data.
 *  - sendflow_tasks ...... a fila: 1 linha por (produto x grupo), em ordem pelo campo "sequence".
 *  - products ............ dados do produto, do produto-pai e das variações (filhos).
 *  - integration_whatsapp  credenciais do WhatsApp DA PRÓPRIA LOJA (Z-API ou uazapi).
 *  - sendflow_history .... o que já saiu (trava de duplicata de 60 min e "Histórico de hoje" na tela).
 *  - whatsapp_messages ... última mensagem recebida no grupo, para reagir com emoji antes de enviar (só uazapi).
 * APIS EXTERNAS: Z-API (api.z-api.io) ou uazapi (URL da instância da loja), conforme integration_whatsapp.provider.
 *
 * ==================== FLUXO COMPLETO DO SENDFLOW (da tela até o grupo) ====================
 *
 *  [Tela /sendflow — src/pages/sendflow/Index.tsx]
 *    1. Lojista escolhe grupos (fe_groups, só onde o número é admin), produtos (products), a ordem,
 *       o template da mensagem e as pausas. Pode marcar "Agendar envio".
 *    2. Clica em "Enviar" -> handleSendMessages() -> useBackendSendFlow().startSendFlowJob().
 *
 *  [Hook src/hooks/useBackendSendFlow.ts]
 *    3. Confere se o WhatsApp está conectado (função zapi-proxy, action "status").
 *    4. Cria 1 linha em sending_jobs (status "running", ou "scheduled" se agendado) com tudo em job_data.
 *    5. Cria a fila em sendflow_tasks: para cada produto (na ordem escolhida) x cada grupo = 1 tarefa "pending".
 *       Ordem: produto 1 em todos os grupos, depois produto 2 em todos os grupos, e assim por diante.
 *    6. Se NÃO for agendado: chama a função sendflow-runner. Se for agendado: para aqui e espera o horário:
 *         pg_cron (a cada minuto) -> sendflow-check-scheduled -> job vira "running" -> sendflow-runner.
 *
 *  [supabase/functions/sendflow-runner]
 *    7. Só repassa { job_id, tenant_id } para sendflow-process usando a chave de serviço.
 *
 *  [ESTE ARQUIVO — sendflow-process]
 *    8. Lê o job em sending_jobs, responde 202 e continua em segundo plano (processTaskQueue).
 *    9. Marca o job "running"; busca credenciais do WhatsApp, tarefas pendentes, produtos, pais e variações.
 *   10. Para cada tarefa, em ordem:
 *        a) Passou de 120 s? -> salva o progresso e chama a si mesma de novo (continua numa execução nova).
 *        b) Job pausado/cancelado na tela? -> para aqui.
 *        c) Trocou de produto? -> espera a "pausa entre produtos" (minutos), checando pausa a cada 5 s.
 *        d) Trava de duplicata: mesmo produto no mesmo grupo nos últimos 60 min -> tarefa "error" e pula.
 *        e) Monta o texto (personalizeMessage) trocando {{nome}}, {{codigo}}, {{valor}}, {{variacoes}} etc.
 *        f) Envia: Z-API = "digitando" + imagem + texto separado;
 *                  uazapi = "online" + reação na última mensagem + "digitando" + imagem com legenda.
 *        g) Deu certo -> tarefa "completed" + linha em sendflow_history. Deu errado -> tarefa "error".
 *        h) Atualiza sending_jobs (processed_items, sentMessages, errorMessages, contagem regressiva).
 *        i) Próxima tarefa é o mesmo produto? -> espera a "pausa entre grupos" (aleatória ou fixa).
 *   11. Fila acabou -> sending_jobs vira "completed".
 *
 *  [De volta na tela]
 *   12. SendingProgressLive acompanha sending_jobs + sendflow_tasks (tempo real + consulta a cada 15 s):
 *       barra, contagem regressiva e botões Pausar/Cancelar/Retomar. Pausar e cancelar só mudam o status
 *       no banco; este arquivo percebe isso na próxima checagem (checkJobStatus).
 *   13. SendflowTodayHistory lista o que saiu hoje (sendflow_history); ScheduledSendsList mostra os agendados.
 *
 *  [Rede de segurança] sendflow-watchdog: job "running" parado há 10 min -> chama esta função de novo,
 *   ou marca o job "completed" se não sobrou tarefa "pending".
 * ==========================================================================================
 *
 * REGRAS IMPORTANTES
 *  - Pausas anti-bloqueio: entre grupos (aleatória entre mín. e máx., ou fixa, em segundos) e entre produtos (minutos).
 *  - Cada loja envia pelo SEU próprio WhatsApp (integration_whatsapp da loja), nunca por um número central.
 *  - Não há trava contra duas execuções do mesmo job ao mesmo tempo; quem evita mensagem repetida no grupo
 *    é a trava de duplicata de 60 min (sendflow_history).
 */

// ===== Seção: Importações e configuração =====
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { simulateTyping, addMessageVariation } from "../_shared/anti-block-delay.ts";
import {
  sendText as uazSendText,
  sendImage as uazSendImage,
  sendPresenceAvailable as uazSendPresenceAvailable,
  sendReaction as uazSendReaction,
  getRandomReactionEmoji,
  runTypingSegments,
  type UazapiConfig,
} from "../_shared/uazapi-api.ts";

// Cabeçalhos CORS para a função poder ser chamada pelo navegador.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

// Endereço base da API da Z-API.
const ZAPI_BASE_URL = "https://api.z-api.io";

// Tempo máximo (120 s) que uma execução trabalha antes de salvar e chamar a si mesma de novo.
const MAX_EXECUTION_MS = 120_000;

// ===== Seção: Tipos =====
/** Uma variação (produto filho) que aparece na lista {{variacoes}} da mensagem. */
interface ProductVariation {
  code: string;
  color?: string | null;
  size?: string | null;
  stock?: number | null;
  price?: number | null;
  promotional_price?: number | null;
}

/** Produto como é usado para montar a mensagem (pode ser o produto-pai com suas variações). */
interface Product {
  id: number;
  code: string;
  name: string;
  color?: string;
  size?: string;
  price: number;
  promotional_price?: number | null;
  observation?: string | null;
  image_url?: string;
  parent_product_id?: number | null;
  variations?: ProductVariation[];
}

/** Uma tarefa da fila (tabela sendflow_tasks): enviar 1 produto para 1 grupo. */
interface SendFlowTask {
  id: string;
  product_id: number;
  group_id: string;
  sequence: number;
  status: string;
  product_code: string;
  group_name: string;
}

// ===== Seção: Utilitários de tempo e preço =====
/** Espera "ms" milissegundos. */
async function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** Sorteia uma pausa entre minSeconds e maxSeconds e devolve em milissegundos (anti-bloqueio). */
function getRandomDelay(minSeconds: number, maxSeconds: number): number {
  return Math.floor(Math.random() * (maxSeconds - minSeconds + 1) + minSeconds) * 1000;
}

/** Formata número como preço brasileiro: 59.9 -> "R$ 59,90". */
function formatPrice(price: number): string {
  return "R$ " + price.toFixed(2).replace(".", ",");
}

// ===== Seção: Montagem do texto da mensagem (template -> mensagem final) =====
/**
 * Tira de uma linha o pedaço do preço promocional ("por {{valor_promo}}", emojis 🤑/💸 etc.)
 * e limpa sobras de pontuação. Usado quando o produto NÃO tem preço promocional.
 */
function removePromotionalSegment(line: string): string {
  return line
    .replace(
      /(\s*[,;|/\\-]\s*)?(?:🤑|💸)?\s*\*?\s*(por|promo(?:cional)?|valor\s+promo(?:cional)?)\s*\*?\s*:?\s*\*?\s*\{\{?\s*valor_promo\s*\}?\}\*?/giu,
      ""
    )
    .replace(/(?:🤑|💸)/gu, "")
    .replace(/\{\{?\s*valor_promo\s*\}?\}/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;!?])/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/^\*+|\*+$/g, "")
    .replace(/[|,;:–—-]\s*$/g, "")
    .trim();
}

/**
 * Trata as linhas que têm {{valor_promo}}:
 * - produto com promoção: troca pela promoção formatada;
 * - sem promoção e com {{valor}}/{{valor_original}} na mesma linha: só remove o trecho da promoção;
 * - sem promoção e sem preço base na linha: apaga a linha inteira.
 */
function applyPromotionalPriceFallback(template: string, product: Product): string {
  const promoRegex = /\{\{?\s*valor_promo\s*\}?\}/gi;
  const hasPromotionalPrice = !!(product.promotional_price && product.promotional_price > 0);

  return template
    .split("\n")
    .map((line): string | null => {
      if (!promoRegex.test(line)) {
        return line;
      }
      promoRegex.lastIndex = 0;
      if (hasPromotionalPrice) {
        return line.replace(promoRegex, formatPrice(product.promotional_price!));
      }
      const hasBasePriceOnSameLine = /\{\{?\s*(valor|valor_original)\s*\}?\}/i.test(line);
      if (!hasBasePriceOnSameLine) {
        return null;
      }
      return removePromotionalSegment(line);
    })
    .filter((line): line is string => line !== null)
    .join("\n");
}

/** Apaga do texto a linha inteira que contém a variável (ex.: sem cor cadastrada, some a linha "Cor: {{cor}}"). */
function removeLineWithVariable(message: string, variableName: string): string {
  const re = new RegExp("^[^\\n]*\\{\\{?\\s*" + variableName + "\\s*\\}?\\}[^\\n]*\\n?", "gim");
  return message.replace(re, "");
}

/**
 * Troca linhas vazias por um caractere invisível (espaço de largura zero) para o WhatsApp
 * não "comer" as linhas em branco da mensagem.
 */
function preserveBlankLines(message: string): string {
  return message
    .split("\n")
    .map((line) => (line.length === 0 ? "​" : line))
    .join("\n");
}

// Aceita o nome escrito com espaço ou sem abreviar ({{valor promocional}}, {{valor promo}}, {{valor original}}) e leva para o nome padrão.
function normalizeVariableNames(template: string): string {
  return template
    .replace(/\{\{?\s*valor[\s_]*promo(?:cional)?\s*\}?\}/gi, "{{valor_promo}}")
    .replace(/\{\{?\s*valor[\s_]*original\s*\}?\}/gi, "{{valor_original}}");
}

/**
 * Monta a mensagem final de um produto a partir do template do lojista.
 * Variáveis: {{codigo}}, {{nome}}, {{valor}}, {{valor_original}}, {{valor_promo}}, {{cor}},
 * {{tamanho}}, {{observacao}}, {{variacoes}}. Variável sem dado some junto com a linha.
 * Recebe o template e o produto; devolve o texto pronto para enviar.
 */
function personalizeMessage(rawTemplate: string, product: Product): string {
  const template = normalizeVariableNames(rawTemplate);
  let message = applyPromotionalPriceFallback(template, product);

  // Variáveis simples: código, nome e preço base.
  message = message
    .replace(/\{\{?\s*codigo\s*\}?\}/gi, product.code.trim())
    .replace(/\{\{?\s*nome\s*\}?\}/gi, product.name.trim())
    .replace(/\{\{?\s*valor\s*\}?\}/gi, formatPrice(product.price));

  message = message.replace(/\{\{?\s*valor_original\s*\}?\}/gi, formatPrice(product.price));

  // Preço promocional (quando existe).
  if (product.promotional_price && product.promotional_price > 0) {
    message = message.replace(/\{\{?\s*valor_promo\s*\}?\}/gi, formatPrice(product.promotional_price));
  }

  // Cor, tamanho e observação: preenche ou remove a linha inteira.
  if (product.color && product.color.trim()) {
    message = message.replace(/\{\{?\s*cor\s*\}?\}/gi, product.color.trim());
  } else {
    message = removeLineWithVariable(message, "cor");
  }

  if (product.size && product.size.trim()) {
    message = message.replace(/\{\{?\s*tamanho\s*\}?\}/gi, product.size.trim());
  } else {
    message = removeLineWithVariable(message, "tamanho");
  }

  if (product.observation && product.observation.trim()) {
    message = message.replace(/\{\{?\s*observacao\s*\}?\}/gi, product.observation.trim());
  } else {
    message = removeLineWithVariable(message, "observacao");
  }

  // Lista de variações (filhos): uma linha por variação com cor/tamanho, código e preço.
  const activeVariations = (product.variations || []).filter(
    (v) => v && v.code
  );
  if (activeVariations.length > 0) {
    const variationsText = activeVariations
      .map((v) => {
        // Cor e tamanho vêm antes do código: "(Dourado / 16) C77238-01 - R$ 59,90". Sem nenhum dos dois, só o código.
        const attrs = [v.color, v.size].map((x) => (x || "").trim()).filter(Boolean);
        const prefix = attrs.length > 0 ? `(${attrs.join(" / ")}) ` : "";
        const priceValue = (v.promotional_price && v.promotional_price > 0)
          ? v.promotional_price
          : (v.price && v.price > 0 ? v.price : product.promotional_price || product.price);
        return `${prefix}${v.code.trim()} - ${formatPrice(priceValue as number)}`;
      })
      .join("\n");
    message = message.replace(/\{\{?\s*variacoes\s*\}?\}/gi, variationsText);
  } else {
    message = removeLineWithVariable(message, "variacoes");
  }

  // Limpeza final: tira espaços no fim das linhas e do texto, e preserva linhas em branco.
  message = message
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\s+$/g, "");

  message = preserveBlankLines(message);

  return message;
}

// ===== Seção: Credenciais do WhatsApp da loja =====
/**
 * Busca em integration_whatsapp a integração ATIVA da loja e devolve as credenciais:
 * { provider: "uazapi", uaz } ou { provider: "zapi", instanceId, token, clientToken }.
 * Devolve null se não houver integração ativa ou se faltar dado obrigatório.
 */
async function getCredentials(supabase: any, tenantId: string) {
  const { data, error } = await supabase
    .from("integration_whatsapp")
    .select("zapi_instance_id, zapi_token, zapi_client_token, uazapi_url, uazapi_token, provider")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .maybeSingle();

  if (error || !data) return null;

  const provider = data.provider || "zapi";

  if (provider === "uazapi") {
    if (!data.uazapi_url || !data.uazapi_token) return null;
    return { provider: "uazapi" as const, uaz: { url: data.uazapi_url, token: data.uazapi_token } as UazapiConfig };
  }

  if (!data.zapi_instance_id || !data.zapi_token) return null;
  return {
    provider: "zapi" as const,
    instanceId: data.zapi_instance_id,
    token: data.zapi_token,
    clientToken: data.zapi_client_token || "",
  };
}

// ===== Seção: Envio para o grupo (Z-API e uazapi) =====
/**
 * Envia a mensagem para um grupo pela Z-API.
 * Simula "digitando", aplica variação invisível no texto (anti-bloqueio) e, se houver foto,
 * manda a imagem primeiro e o texto logo depois (1,5 a 2,5 s). Devolve { success, error? }.
 */
async function sendGroupMessageZapi(
  credentials: { instanceId: string; token: string; clientToken?: string },
  groupId: string,
  message: string,
  imageUrl?: string,
): Promise<{ success: boolean; error?: string }> {
  const { instanceId, token, clientToken } = credentials;

  try {
    await simulateTyping(instanceId, token, clientToken, groupId);
    const variedMessage = addMessageVariation(message, false, {
      prependGreeting: false,
      swapEmojis: false,
      invisibleVariation: true,
    });

    // Monta o endereço da instância da loja na Z-API.
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (clientToken) headers["Client-Token"] = clientToken;

    const base = ZAPI_BASE_URL + "/instances/" + instanceId + "/token/" + token;

    // Com foto: imagem primeiro, depois o texto.
    if (imageUrl) {
      const imgRes = await fetch(base + "/send-image", {
        method: "POST",
        headers,
        body: JSON.stringify({ phone: groupId, image: imageUrl }),
      });
      if (!imgRes.ok) {
        return { success: false, error: (await imgRes.text()).substring(0, 100) };
      }
      await sleep(1500 + Math.random() * 1000);
      const txtRes = await fetch(base + "/send-text", {
        method: "POST",
        headers,
        body: JSON.stringify({ phone: groupId, message: variedMessage }),
      });
      if (txtRes.ok) return { success: true };
      return { success: false, error: (await txtRes.text()).substring(0, 100) };
    }

    // Sem foto: só o texto.
    const response = await fetch(base + "/send-text", {
      method: "POST",
      headers,
      body: JSON.stringify({ phone: groupId, message: variedMessage }),
    });
    if (response.ok) return { success: true };
    return { success: false, error: (await response.text()).substring(0, 100) };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

/**
 * Envia a mensagem para um grupo pela uazapi, imitando uma pessoa:
 * fica "online", reage com emoji à última mensagem do grupo (se houver), mostra "digitando"
 * e envia a foto com o texto como legenda. Se a foto falhar, tenta a URL original e por fim só o texto.
 * Devolve { success, error? }.
 */
async function sendGroupMessageUazapi(
  uaz: UazapiConfig,
  groupId: string,
  message: string,
  imageUrl?: string,
  lastMessageId?: string | null,
): Promise<{ success: boolean; error?: string }> {
  try {
    // Garante o formato de id de grupo do WhatsApp ("...@g.us").
    const jid = groupId.includes("@g.us")
      ? groupId
      : groupId.replace(/-group$/i, "") + "@g.us";

    await uazSendPresenceAvailable(uaz, jid);
    await sleep(1500 + Math.random() * 1500);

    // Reação com emoji na última mensagem recebida no grupo (falha aqui não impede o envio).
    if (lastMessageId) {
      try {
        const r = await uazSendReaction(uaz, jid, lastMessageId, getRandomReactionEmoji());
        if (!r.success) console.warn(`[sendflow-process] uazapi reaction falhou: ${r.error}`);
        await sleep(600 + Math.random() * 600);
      } catch (reactionError: any) {
        console.warn(`[sendflow-process] uazapi reaction skipped for ${jid}: ${reactionError?.message || reactionError}`);
      }
    }

    await runTypingSegments(uaz, jid, message.length);

    // Com foto: tenta a versão reduzida (800x800), depois a original, depois só texto.
    if (imageUrl) {
      // width sozinho faz o Supabase CORTAR as laterais (mantém a altura original).
      // width+height com resize=contain redimensiona proporcionalmente sem cortar.
      const optimizedImageUrl = imageUrl
        .replace("/storage/v1/object/public/product-images/", "/storage/v1/render/image/public/product-images/")
        .replace(/\?.*$/, "") + "?width=800&height=800&resize=contain&quality=75";

      // Prefer URL mode for SendFlow groups: it keeps the Edge Function payload tiny and avoids base64 upload timeouts.
      let imgResult = await uazSendImage(uaz, jid, optimizedImageUrl, message);
      if (imgResult.success) return imgResult;

      console.warn(`[sendflow-process] uazapi sendImage failed for ${jid}: ${imgResult.error}. Trying original URL.`);
      imgResult = await uazSendImage(uaz, jid, imageUrl, message);
      if (imgResult.success) return imgResult;

      console.warn(`[sendflow-process] uazapi media failed for ${jid}; falling back to text-only. Error: ${imgResult.error}`);
      const textResult = await uazSendText(uaz, jid, message);
      if (textResult.success) return textResult;
      return { success: false, error: imgResult.error || textResult.error };
    }

    return await uazSendText(uaz, jid, message);
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

// ===== Seção: Continuar numa nova execução =====
/**
 * Chama esta mesma função (sendflow-process) de novo para o mesmo job.
 * Usado quando a execução atual chega perto de 120 s, para não ser derrubada pelo limite de tempo.
 */
async function selfReinvoke(supabaseUrl: string, jobId: string, tenantId: string) {
  const functionUrl = supabaseUrl + "/functions/v1/sendflow-process";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  try {
    const resp = await fetch(functionUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + serviceKey },
      body: JSON.stringify({ job_id: jobId, tenant_id: tenantId }),
    });
    await resp.text();
  } catch (e: any) {
    console.error("[sendflow-process] Reinvoke failed:", e?.message);
  }
}

// ===== Seção: Entrada HTTP da função =====
/**
 * Recebe { job_id, tenant_id, mode? }, confere se o job existe para aquela loja e dispara o processamento.
 * Responde 400 (faltou dado), 404 (job não achado), 202 (processando em segundo plano) ou 500 (erro).
 */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const timestamp = new Date().toISOString();

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    const body = await req.json();
    const { job_id, tenant_id, mode } = body;

    if (!job_id || !tenant_id) {
      return new Response(
        JSON.stringify({ error: "job_id e tenant_id sao obrigatorios" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Busca o job da loja em sending_jobs.
    const { data: job, error: jobError } = await supabase
      .from("sending_jobs")
      .select("*")
      .eq("id", job_id)
      .eq("tenant_id", tenant_id)
      .single();

    if (jobError || !job) {
      return new Response(
        JSON.stringify({ error: "Job nao encontrado" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Modo "sync": processa tudo antes de responder.
    if (mode === "sync") {
      await processTaskQueue({ supabase, supabaseUrl, job, jobId: job_id, tenantId: tenant_id, timestamp });
      return new Response(
        JSON.stringify({ queued: false, mode: "sync" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Modo normal: responde 202 já e continua o processamento em segundo plano.
    EdgeRuntime.waitUntil(
      processTaskQueue({ supabase, supabaseUrl, job, jobId: job_id, tenantId: tenant_id, timestamp })
        .catch((e) => console.error("[sendflow-process] Background error:", e?.message || e))
    );

    return new Response(
      JSON.stringify({ queued: true, job_id, tenant_id }),
      { status: 202, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    console.error("[sendflow-process] Error:", error.message);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

// ===== Seção: Processamento da fila (o coração do SendFlow) =====
/**
 * Percorre as tarefas pendentes do job e envia cada produto para cada grupo, com as pausas.
 * Salva o progresso em sending_jobs a cada passo (a tela lê isso) e chama a si mesma
 * de novo perto dos 120 s. Termina marcando o job como "completed" (ou "error" se não houver WhatsApp/produtos).
 * Obs.: se o job estava "paused" ou "error", ele volta para "running" aqui (é assim que o "Retomar" funciona).
 */
async function processTaskQueue({
  supabase,
  supabaseUrl,
  job,
  jobId,
  tenantId,
  timestamp,
}: {
  supabase: any;
  supabaseUrl: string;
  job: any;
  jobId: string;
  tenantId: string;
  timestamp: string;
}) {
  const startTime = Date.now();

  /** true quando esta execução já passou do tempo máximo (MAX_EXECUTION_MS). */
  function isNearTimeout(): boolean {
    return (Date.now() - startTime) >= MAX_EXECUTION_MS;
  }

  // Job já terminado ou cancelado: nada a fazer.
  if (job.status === "completed" || job.status === "cancelled") {
    return;
  }

  // Marca o job como "running".
  await supabase
    .from("sending_jobs")
    .update({ status: "running", updated_at: new Date().toISOString() })
    .eq("id", jobId);

  // Configurações escolhidas na tela (template e pausas), com valores padrão.
  const jobData = job.job_data;
  const {
    messageTemplate,
    perGroupDelaySeconds = 5,
    perProductDelayMinutes = 3,
    useRandomDelay = true,
    minGroupDelaySeconds = 3,
    maxGroupDelaySeconds = 15,
  } = jobData;

  // Sem WhatsApp configurado: job vira "error" e para.
  const credentials = await getCredentials(supabase, tenantId);
  if (!credentials) {
    await supabase
      .from("sending_jobs")
      .update({ status: "error", error_message: "WhatsApp nao configurado", updated_at: new Date().toISOString() })
      .eq("id", jobId);
    return;
  }

  console.log("[sendflow-process] Job " + jobId + " | provider: " + credentials.provider);

  // Busca as tarefas que faltam (pendentes ou que estavam rodando quando a execução anterior parou).
  const { data: tasks, error: tasksError } = await supabase
    .from("sendflow_tasks")
    .select("*")
    .eq("job_id", jobId)
    .in("status", ["pending", "running"])
    .order("sequence", { ascending: true });

  // Nada pendente: job concluído.
  if (tasksError || !tasks || tasks.length === 0) {
    await supabase
      .from("sending_jobs")
      .update({ status: "completed", completed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", jobId);
    return;
  }

  // Busca os produtos das tarefas.
  const productIds = [...new Set(tasks.map((t: SendFlowTask) => t.product_id))];
  const { data: products, error: productsError } = await supabase
    .from("products")
    .select("id, code, name, color, size, price, promotional_price, observation, image_url, parent_product_id")
    .eq("tenant_id", tenantId)
    .in("id", productIds);

  if (productsError || !products || products.length === 0) {
    await supabase
      .from("sending_jobs")
      .update({ status: "error", error_message: "Produtos nao encontrados", updated_at: new Date().toISOString() })
      .eq("id", jobId);
    return;
  }

  // Se algum produto da fila for uma variação (filho), buscamos o pai para usar no lugar
  const parentIdsToFetch = [...new Set(
    (products as any[])
      .map((p) => p.parent_product_id)
      .filter((pid) => pid && !productIds.includes(pid))
  )];

  let parentProducts: any[] = [];
  if (parentIdsToFetch.length > 0) {
    const { data: parents } = await supabase
      .from("products")
      .select("id, code, name, color, size, price, promotional_price, observation, image_url, parent_product_id")
      .eq("tenant_id", tenantId)
      .in("id", parentIdsToFetch);
    parentProducts = parents || [];
  }

  // Todos os IDs que precisam ter variações listadas (pais originais + pais recém-descobertos)
  const parentIds = [
    ...productIds.filter((id) => !(products as any[]).find((p) => p.id === id)?.parent_product_id),
    ...parentIdsToFetch,
  ];

  // Busca as variações ativas de cada produto-pai (para preencher {{variacoes}}).
  const { data: variationsData } = parentIds.length > 0
    ? await supabase
        .from("products")
        .select("id, code, color, size, stock, price, promotional_price, parent_product_id")
        .eq("tenant_id", tenantId)
        .eq("is_active", true)
        .in("parent_product_id", parentIds)
    : { data: [] as any[] };

  // Agrupa as variações por produto-pai e anexa em cada produto.
  const variationsByParent = new Map<number, ProductVariation[]>();
  for (const v of (variationsData || []) as any[]) {
    if (!v.parent_product_id) continue;
    const list = variationsByParent.get(v.parent_product_id) || [];
    list.push({ code: v.code, color: v.color, size: v.size, stock: v.stock, price: v.price, promotional_price: v.promotional_price });
    variationsByParent.set(v.parent_product_id, list);
  }

  const allProducts = [...(products as any[]), ...parentProducts];
  for (const p of allProducts) {
    p.variations = variationsByParent.get(p.id) || [];
  }
  const productById = new Map<number, any>(allProducts.map((p) => [p.id, p]));

  // Mapeia cada id de task -> produto a usar (pai quando for filho)
  const productsMap = new Map<number, any>();
  for (const p of products as any[]) {
    if (p.parent_product_id && productById.has(p.parent_product_id)) {
      productsMap.set(p.id, productById.get(p.parent_product_id));
    } else {
      productsMap.set(p.id, p);
    }
  }

  // Contadores que continuam de onde a execução anterior parou.
  let sentMessages = jobData.sentMessages || 0;
  let errorMessages = jobData.errorMessages || 0;

  /**
   * Acha o id da última mensagem recebida no grupo (whatsapp_messages), para a reação com emoji (uazapi).
   * Procura pelo nome do grupo ou pelo id do grupo dentro do texto. Devolve null se não achar.
   */
  const getLatestGroupMessageId = async (groupName: string, groupId: string): Promise<string | null> => {
    const filters: string[] = [];
    if (groupName) filters.push(`whatsapp_group_name.eq.${groupName.replace(/[,()]/g, "")}`);
    if (groupId) filters.push(`message.ilike.%${groupId.replace(/[%_,()]/g, "")}%`);

    let query = supabase
      .from("whatsapp_messages")
      .select("zapi_message_id")
      .eq("tenant_id", tenantId)
      .eq("type", "incoming")
      .not("zapi_message_id", "is", null)
      .order("received_at", { ascending: false })
      .limit(1);

    if (filters.length > 0) query = query.or(filters.join(","));

    const { data } = await query.maybeSingle();
    return data?.zapi_message_id || null;
  };

  // Qual foi o último produto enviado (para saber se precisa da pausa entre produtos ao continuar).
  let lastProductId: number | null = null;
  {
    const { data: lastCompleted } = await supabase
      .from("sendflow_tasks")
      .select("product_id")
      .eq("job_id", jobId)
      .in("status", ["completed", "skipped", "error"])
      .order("sequence", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastCompleted) lastProductId = lastCompleted.product_id;
  }

  /** Lê o status atual do job no banco (a tela pode ter pausado/cancelado). */
  const checkJobStatus = async (): Promise<string> => {
    const { data } = await supabase.from("sending_jobs").select("status").eq("id", jobId).single();
    return data?.status || "running";
  };

  /**
   * Salva o progresso no job: processed_items (tarefas concluídas, puladas ou com erro),
   * contadores e dados extras (contagem regressiva, "esperando próximo produto/grupo").
   */
  const updateJobProgress = async (extra: Record<string, any> = {}) => {
    const { count: completedCount } = await supabase
      .from("sendflow_tasks")
      .select("*", { count: "exact", head: true })
      .eq("job_id", jobId)
      .in("status", ["completed", "skipped", "error"]);
    await supabase
      .from("sending_jobs")
      .update({
        processed_items: completedCount || 0,
        job_data: { ...jobData, sentMessages, errorMessages, ...extra },
        updated_at: new Date().toISOString(),
      })
      .eq("id", jobId);
  };

  // ===== Laço principal: uma tarefa (produto x grupo) por vez =====
  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i] as SendFlowTask;
    const product = productsMap.get(task.product_id);
    // Produto sumiu do banco: marca a tarefa como erro e segue.
    if (!product) {
      await supabase.from("sendflow_tasks").update({ status: "error", error_message: "Produto nao encontrado", completed_at: new Date().toISOString() }).eq("id", task.id);
      errorMessages++;
      continue;
    }

    // Perto do limite de tempo: salva e continua numa execução nova.
    if (isNearTimeout()) {
      await updateJobProgress({ countdownSeconds: 0, isWaitingForNextProduct: false });
      await selfReinvoke(supabaseUrl, jobId, tenantId);
      return;
    }

    // A tela pausou ou cancelou: para aqui.
    const jobStatus = await checkJobStatus();
    if (jobStatus === "paused" || jobStatus === "cancelled") {
      await updateJobProgress();
      return;
    }

    // Pausa entre produtos: só quando muda de produto. Se a execução anterior parou no meio
    // da espera, usa o tempo que faltava (_pendingProductDelayMs).
    if (lastProductId !== null && task.product_id !== lastProductId && perProductDelayMinutes > 0) {
      let delayMs: number;
      if (jobData._pendingProductDelayMs && jobData._pendingProductId === task.product_id) {
        delayMs = jobData._pendingProductDelayMs;
        jobData._pendingProductDelayMs = null;
        jobData._pendingProductId = null;
      } else {
        delayMs = perProductDelayMinutes * 60 * 1000;
      }

      // Espera em passos de 5 s, atualizando a contagem regressiva e checando pausa/tempo limite.
      const delayStep = 5000;
      let elapsed = 0;
      await updateJobProgress({ countdownSeconds: Math.ceil(delayMs / 1000), isWaitingForNextProduct: true, nextTaskId: task.id });

      while (elapsed < delayMs) {
        if (isNearTimeout()) {
          const remainingMs = delayMs - elapsed;
          await updateJobProgress({ countdownSeconds: Math.ceil(remainingMs / 1000), isWaitingForNextProduct: true, nextTaskId: task.id, _pendingProductDelayMs: remainingMs, _pendingProductId: task.product_id });
          await selfReinvoke(supabaseUrl, jobId, tenantId);
          return;
        }
        const s = await checkJobStatus();
        if (s === "paused" || s === "cancelled") {
          await updateJobProgress({ countdownSeconds: 0, isWaitingForNextProduct: false });
          return;
        }
        await sleep(Math.min(delayStep, delayMs - elapsed));
        elapsed += delayStep;
        const remainingSeconds = Math.ceil((delayMs - elapsed) / 1000);
        await updateJobProgress({ countdownSeconds: Math.max(0, remainingSeconds), isWaitingForNextProduct: remainingSeconds > 0, nextTaskId: task.id });
      }
      await updateJobProgress({ countdownSeconds: 0, isWaitingForNextProduct: false, _pendingProductDelayMs: null, _pendingProductId: null });
    }

    // Marca a tarefa como "rodando".
    lastProductId = task.product_id;
    await supabase.from("sendflow_tasks").update({ status: "running", started_at: new Date().toISOString() }).eq("id", task.id);

    // Trava de duplicata: o mesmo produto já foi para este grupo na última hora? Então não reenvia.
    const DUPLICATE_WINDOW_MINUTES = 60;
    const cutoffIso = new Date(Date.now() - DUPLICATE_WINDOW_MINUTES * 60 * 1000).toISOString();
    const { data: recentSends } = await supabase
      .from("sendflow_history")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("product_id", task.product_id)
      .eq("group_id", task.group_id)
      .gte("sent_at", cutoffIso)
      .limit(1);

    // Duplicata: tarefa vira "error" com o motivo e, se o próximo for o mesmo produto, faz a pausa entre grupos.
    if (Array.isArray(recentSends) && recentSends.length > 0) {
      await supabase.from("sendflow_tasks").update({ status: "error", completed_at: new Date().toISOString(), error_message: "Produto já enviado neste grupo na última hora" }).eq("id", task.id);
      errorMessages++;
      await updateJobProgress();
      if (i < tasks.length - 1 && tasks[i + 1].product_id === task.product_id) {
        const delayMs = useRandomDelay ? getRandomDelay(minGroupDelaySeconds, maxGroupDelaySeconds) : perGroupDelaySeconds * 1000;
        if (delayMs > 0) await sleep(delayMs);
      }
      continue;
    }

    // Monta o texto e envia pelo provedor da loja.
    const message = personalizeMessage(messageTemplate, product);

    let result: { success: boolean; error?: string };
    if (credentials.provider === "uazapi") {
      const lastMessageId = await getLatestGroupMessageId(task.group_name, task.group_id);
      result = await sendGroupMessageUazapi(credentials.uaz, task.group_id, message, product.image_url || undefined, lastMessageId);
    } else {
      result = await sendGroupMessageZapi(credentials, task.group_id, message, product.image_url || undefined);
    }

    // Resultado: sucesso grava no histórico (sendflow_history); falha grava o erro na tarefa.
    if (result.success) {
      sentMessages++;
      await supabase.from("sendflow_tasks").update({ status: "completed", completed_at: new Date().toISOString() }).eq("id", task.id);
      await supabase.from("sendflow_history").insert({ tenant_id: tenantId, product_id: task.product_id, group_id: task.group_id, job_id: jobId });
    } else {
      errorMessages++;
      await supabase.from("sendflow_tasks").update({ status: "error", error_message: result.error || "Unknown error", completed_at: new Date().toISOString() }).eq("id", task.id);
    }

    await updateJobProgress();

    // Pausa entre grupos: só quando o próximo envio é o mesmo produto (troca de produto usa a pausa entre produtos).
    // ATENÇÃO: esta espera não checa pausa nem tempo limite; com pausa fixa grande (a tela aceita até 3600 s) a execução pode estourar o tempo.
    if (i < tasks.length - 1) {
      const nextTask = tasks[i + 1];
      if (nextTask.product_id === task.product_id) {
        const delayMs = useRandomDelay ? getRandomDelay(minGroupDelaySeconds, maxGroupDelaySeconds) : perGroupDelaySeconds * 1000;
        if (delayMs > 0) {
          await updateJobProgress({ countdownSeconds: Math.ceil(delayMs / 1000), isWaitingForNextGroup: true, isWaitingForNextProduct: false, nextTaskId: nextTask.id });
          const step = 2000;
          let elapsed = 0;
          while (elapsed < delayMs) {
            await sleep(Math.min(step, delayMs - elapsed));
            elapsed += step;
            const remaining = Math.max(0, Math.ceil((delayMs - elapsed) / 1000));
            await updateJobProgress({ countdownSeconds: remaining, isWaitingForNextGroup: remaining > 0, isWaitingForNextProduct: false, nextTaskId: nextTask.id });
          }
        }
      }
    }
  }
  // ===== Fim da fila: marca o job como concluído =====

  const { count: totalCompleted } = await supabase
    .from("sendflow_tasks")
    .select("*", { count: "exact", head: true })
    .eq("job_id", jobId)
    .in("status", ["completed", "skipped", "error"]);

  await supabase
    .from("sending_jobs")
    .update({
      status: "completed",
      completed_at: new Date().toISOString(),
      processed_items: totalCompleted || 0,
      job_data: { ...jobData, sentMessages, errorMessages, countdownSeconds: 0, isWaitingForNextProduct: false, _pendingProductDelayMs: null, _pendingProductId: null },
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId);
}