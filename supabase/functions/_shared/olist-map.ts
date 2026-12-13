// Olist ERP (Tiny, API v3): regras puras do envio de pedido e de produto (sem rede), para testar e reaproveitar.
//
// Quem usa: Edge Functions olist-orders, olist-products, erp-stock-reconcile e os módulos
//   _shared/olist-catalog-sync.ts e _shared/olist-push.ts. Não acessa banco nem rede: só monta e compara dados.
// deno-lint-ignore-file no-explicit-any

// ===== Seção: Ajudantes de texto e número =====
// Texto limpo; nome normalizado (minúsculas, sem acento, espaços simples) para comparar; arredonda em 2 casas.
const clean = (v: unknown) => String(v ?? "").trim();
export const normName = (v: unknown) => clean(v).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ");
const round2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------- frete -------------------------------
/** "[FRETE] Correios - PAC | R$ 12,50" -> { nome: "Correios - PAC", valor: 12.5 } */
export function parseFreightNote(obs: unknown): { nome: string; valor: number } {
  const m = clean(obs).match(/\[FRETE\]\s*([^|\n]+?)\s*\|\s*R\$\s*([\d.,]+)/i);
  if (!m) return { nome: "", valor: 0 };
  const t = m[2];
  const valor = t.includes(",") ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t);
  return { nome: m[1].trim(), valor: Number.isFinite(valor) ? valor : 0 };
}

/** Nome do serviço sem a empresa e sem o prefixo do frete grátis por itens ("Frete grátis · PAC" -> "PAC"). */
export function serviceName(freightName: unknown): string {
  let s = clean(freightName);
  s = s.replace(/^frete gr[aá]tis\s*[·\-:]\s*/i, "");
  const parts = s.split(/\s+-\s+/);
  const last = parts.length > 1 ? parts[parts.length - 1] : s;
  return last.replace(/^frete gr[aá]tis\s*[·\-:]\s*/i, "").trim();
}

/** Chave do frete do Cartzy para a ligação com o Tiny: integração + nome do serviço. */
export function freightKey(provider: unknown, freightName: unknown): string {
  return `${clean(provider) || "loja"}|${normName(serviceName(freightName))}`;
}

/** Ligação gravada no painel: chave do frete do Cartzy -> forma de envio/frete do Tiny. */
export type ShipLink = { key: string; forma_envio_id: number; forma_frete_id?: number | null; label?: string };
/** Forma de envio do Tiny com suas formas de frete (como vem da API). */
export type TinyForma = { id: number; nome: string; formasFrete: Array<{ id: number; nome: string; codigo?: string | null; codigoExterno?: string | null }> };

/** Limpa a lista de ligações gravada no painel (até 100). */
export function cleanShipMap(raw: any): ShipLink[] {
  const out: ShipLink[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const key = clean(r?.key).slice(0, 160);
    const envio = Math.floor(Number(r?.forma_envio_id));
    const frete = r?.forma_frete_id == null || r?.forma_frete_id === "" ? null : Math.floor(Number(r.forma_frete_id));
    if (!key || !(envio > 0) || (frete != null && !(frete > 0))) continue;
    out.push({ key, forma_envio_id: envio, forma_frete_id: frete, label: clean(r?.label).slice(0, 120) || undefined });
    if (out.length >= 100) break;
  }
  return out;
}

/**
 * Transportador do pedido no Tiny. Ordem: ligação feita no painel; senão, forma de frete com o mesmo nome do serviço
 * (ou código externo = id do serviço); senão, a padrão escolhida no painel; senão, nada (o pedido vai só com o valor).
 */
export function pickTransportador(
  order: { shipping_provider?: unknown; shipping_service_id?: unknown; observation?: unknown },
  map: ShipLink[],
  formas: TinyForma[],
  fallback?: { forma_envio_id: number; forma_frete_id?: number | null } | null,
): { formaEnvio: { id: number }; formaFrete?: { id: number }; fretePorConta: "R"; via: "ligacao" | "nome" | "padrao" } | null {
  // Lê o nome e o valor do frete gravados na observação do pedido; sem frete, não manda transportador
  const fr = parseFreightNote(order.observation);
  if (!fr.nome) return null;
  const key = freightKey(order.shipping_provider, fr.nome);
  // 1º) ligação feita no painel
  const link = map.find((l) => l.key === key);
  const build = (envio: number, frete: number | null | undefined, via: "ligacao" | "nome" | "padrao") =>
    ({ formaEnvio: { id: envio }, ...(frete ? { formaFrete: { id: frete } } : {}), fretePorConta: "R" as const, via });
  if (link) return build(link.forma_envio_id, link.forma_frete_id, "ligacao");
  // 2º) forma de frete do Tiny com o mesmo nome do serviço ou com o código externo igual ao id do serviço
  const svc = normName(serviceName(fr.nome));
  const sid = clean(order.shipping_service_id);
  for (const f of formas) {
    const hit = (f.formasFrete || []).find((x) => (svc && normName(x.nome) === svc) || (sid && clean(x.codigoExterno) === sid));
    if (hit) return build(f.id, hit.id, "nome");
  }
  // 3º) forma padrão do painel; senão, nenhuma
  if (fallback && fallback.forma_envio_id > 0) return build(fallback.forma_envio_id, fallback.forma_frete_id, "padrao");
  return null;
}

/** Regra do Rafael (03/12/2026): na Olist a transportadora é sempre Correios, só PAC ou SEDEX.
 *  SEDEX quando o frete do Cartzy fala em Sedex; PAC em todos os outros (frete grátis e transportadoras incluídos).
 *  Retirada na loja não leva transportadora. Sem Correios/PAC/SEDEX cadastrados na Olist, devolve null. */
export function pickCorreiosPacSedex(
  freightName: unknown,
  formas: TinyForma[],
): { formaEnvio: { id: number }; formaFrete: { id: number }; fretePorConta: "R"; via: "pac_sedex"; servico: "PAC" | "SEDEX" } | null {
  // Retirada na loja não tem transportadora; "sedex" no nome escolhe SEDEX, o resto vai como PAC
  const nome = normName(clean(freightName));
  if (!nome || /retirad|retirar|pickup|buscar na loja/.test(nome)) return null;
  const servico: "PAC" | "SEDEX" = /sedex/.test(nome) ? "SEDEX" : "PAC";
  const want = normName(servico);
  // Procura primeiro nas formas cujo nome tem "correio"; aceita nome igual ou que contenha PAC/SEDEX (sem Sedex 10/12/Hoje)
  const ordered = [...formas].sort((a, b) => Number(/correio/.test(normName(b.nome))) - Number(/correio/.test(normName(a.nome))));
  for (const f of ordered) {
    const hit = (f.formasFrete || []).find((x) => normName(x.nome) === want)
      || (f.formasFrete || []).find((x) => new RegExp(`(^|\\W)${want}(\\W|$)`).test(normName(x.nome)) && !(want === "sedex" && /sedex\s*(10|12|hoje)/.test(normName(x.nome))));
    if (hit) return { formaEnvio: { id: f.id }, formaFrete: { id: hit.id }, fretePorConta: "R", via: "pac_sedex", servico };
  }
  return null;
}

// ------------------------------ pagamento ------------------------------
/** Mapa meio de pagamento do Cartzy -> id da forma de recebimento no Tiny. */
export type PayMap = Partial<Record<"pix" | "credit_card" | "debit_card" | "boleto" | "other", number>>;

/** Limpa o mapa de formas de recebimento gravado no painel (só ids positivos). */
export function cleanPayMap(raw: any): PayMap {
  const out: PayMap = {};
  for (const k of ["pix", "credit_card", "debit_card", "boleto", "other"] as const) {
    const n = Math.floor(Number(raw?.[k]));
    if (n > 0) out[k] = n;
  }
  return out;
}

/** Forma de recebimento do Tiny para o meio de pagamento do pedido (mesmo mapa do Bling: account_money = Pix). */
export function formaRecebimentoFor(method: unknown, map: PayMap): number | null {
  const m = clean(method).toLowerCase();
  const key = m === "account_money" ? "pix" : (["pix", "credit_card", "debit_card", "boleto"].includes(m) ? m : "other");
  return (map as any)[key] || map.other || null;
}

/** Parcelas que somam exatamente o total (centavos que sobram vão na última); vencimento a cada 30 dias. */
export function buildParcelas(total: number, installments: unknown, firstDate: string, formaId: number) {
  const n = Math.min(24, Math.max(1, Math.floor(Number(installments) || 1)));
  const totalC = Math.round(Math.max(0, Number(total) || 0) * 100);
  const each = Math.floor(totalC / n);
  const base = new Date(`${firstDate}T12:00:00Z`);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(base.getTime() + i * 30 * 86400000);
    return {
      dias: i * 30,
      data: d.toISOString().slice(0, 10),
      valor: (i === n - 1 ? totalC - each * (n - 1) : each) / 100,
      formaRecebimento: { id: formaId },
    };
  });
}

/**
 * Desconto e outras despesas para o total do Tiny bater com o valor pago:
 * itens + frete − desconto + outras = total do pedido (cobre cupom, desconto do Pix e qualquer acerto).
 */
export function totalsAdjust(itemsTotal: number, frete: number, total: number): { desconto: number; outras: number } {
  const diff = round2(round2(itemsTotal) + round2(frete) - round2(total));
  if (diff > 0.009) return { desconto: diff, outras: 0 };
  if (diff < -0.009) return { desconto: 0, outras: round2(-diff) };
  return { desconto: 0, outras: 0 };
}

// ------------------------------- contato -------------------------------
/** O endereço do pedido é diferente do que está no Tiny? (compara CEP, número e rua, sem acento e caixa). */
export function addressDiffers(tiny: any, want: { cep?: unknown; numero?: unknown; endereco?: unknown; complemento?: unknown }): boolean {
  const d = (v: unknown) => clean(v).replace(/\D/g, "");
  const t = tiny?.endereco || {};
  if (!d(want.cep)) return false; // sem endereço no pedido: não mexe
  return d(t.cep) !== d(want.cep)
    || normName(t.numero) !== normName(want.numero)
    || normName(t.endereco) !== normName(want.endereco)
    || normName(t.complemento) !== normName(want.complemento);
}

// ------------------------------- produto -------------------------------
/** Corpo do cadastro de um produto simples no Tiny a partir do produto (ou variação) do Cartzy. Sem estoque inicial. */
export function productBody(p: { code?: unknown; sku_erp?: unknown; name?: unknown; color?: unknown; size?: unknown; price?: unknown; promotional_price?: unknown; image_url?: unknown }, parentName?: unknown) {
  const sku = clean(p.sku_erp) || clean(p.code);
  if (!sku) return null;
  const extra = [clean(p.color), clean(p.size)].filter(Boolean).join(" / ");
  const base = clean(parentName) || clean(p.name) || sku;
  const descricao = (extra && !normName(base).includes(normName(extra)) ? `${base} - ${extra}` : base).slice(0, 120);
  const preco = round2(Number(p.price) || 0);
  const promo = round2(Number(p.promotional_price) || 0);
  const img = clean(p.image_url);
  return {
    sku: sku.slice(0, 60),
    descricao,
    tipo: "S",
    unidade: "UN",
    precos: { preco, ...(promo > 0 && promo < preco ? { precoPromocional: promo } : {}) },
    estoque: { controlar: true },
    ...(/^https:\/\//i.test(img) ? { anexos: [{ url: img, externo: true }] } : {}),
  };
}

// ------------------------------ estoque ------------------------------
/** Saldo disponível somado nos depósitos escolhidos (o principal + os extras, ex. multiempresas).
 *  "disponivel" já desconta o reservado; sem ele, usa "saldo". Nenhum dos depósitos na resposta = null. */
export function depositSaldo(depositos: unknown, ids: number[]): number | null {
  const want = new Set(ids.map(Number).filter((n) => n > 0));
  let found = false, total = 0;
  for (const d of Array.isArray(depositos) ? depositos : []) {
    if (!want.has(Number((d as any)?.id))) continue;
    found = true;
    const v = Number((d as any)?.disponivel ?? (d as any)?.saldo);
    if (Number.isFinite(v)) total += v;
  }
  return found ? Math.max(0, Math.floor(total)) : null;
}

/** Estoque de um item de GET /estoque. Com multiempresas ligado, vale o disponível total do produto
 *  (a Olist soma as empresas do grupo quando "Considerar estoque para API" = todas as empresas);
 *  se o multiempresas vier zerado ou ausente, cai no(s) depósito(s) escolhido(s). */
export function olistItemSaldo(item: any, ids: number[], useMulti: boolean): number | null {
  if (useMulti) {
    const v = Number(item?.disponivel ?? item?.saldo);
    if (Number.isFinite(v) && v > 0) return Math.floor(v);
  }
  return depositSaldo(item?.depositos, ids);
}

/** Depósitos que contam no estoque: o principal + os extras marcados na integração, sem repetir. */
export function stockDepositIds(main: unknown, extras: unknown): number[] {
  const out = [Number(main) || 0, ...(Array.isArray(extras) ? extras.map(Number) : [])].filter((n) => n > 0);
  return [...new Set(out)];
}
