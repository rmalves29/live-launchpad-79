// Rode com: deno test supabase/functions/_shared/live-comment-codes_test.ts
//      ou: node --experimental-strip-types supabase/functions/_shared/live-comment-codes_test.ts
import { extractProductEntries, repeatedLetterFallback, resolveLiveCode, resolveTypoCode } from "./live-comment-codes.ts";

const results: string[] = [];
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push(`${ok ? "ok  " : "FALHOU"} ${name}: ${JSON.stringify(got)}${ok ? "" : ` (esperado ${JSON.stringify(want)})`}`);
  if (!ok) throw new Error(`${name}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
}

// Loja de exemplo: C48780, C48834, C48838 existem; AB123 (código legítimo de 2 letras); CC500 existe de verdade.
const store = new Set(["C48780", "C48834", "C48838", "AB123", "CC500", "C500", "C12345", "T12345"]);
const exists = async (c: string) => store.has(c.toUpperCase());
const findPrefixed = async (d: string) => [...store].filter((c) => c.endsWith(d));
const live = (t: string) => extractProductEntries(t, { live: true });
const codeOf = (t: string) => extractProductEntries(t)[0]?.code;
const resolve = async (t: string) => {
  const e = live(t)[0];
  return e ? { code: await resolveLiveCode(e, exists, findPrefixed), qty: e.qty } : null;
};

async function run() {
  // Letra inicial repetida (regra do "Cc")
  eq("extrai Cc48780", codeOf("Cc48780"), "CC48780");
  eq("fallback CC48780", repeatedLetterFallback("CC48780"), "C48780");
  eq("sem fallback C48780", repeatedLetterFallback("C48780"), null);
  eq("sem fallback AB123", repeatedLetterFallback("AB123"), null);
  eq("Cc48780 → C48780", await resolveTypoCode(codeOf("Cc48780")!, exists), "C48780");
  eq("CC48780 → C48780", await resolveTypoCode(codeOf("CC48780")!, exists), "C48780");
  eq("c48780 fica C48780", await resolveTypoCode(codeOf("c48780")!, exists), "C48780");
  eq("C48780 fica C48780", await resolveTypoCode(codeOf("C48780")!, exists), "C48780");
  eq("AB123 legítimo fica", await resolveTypoCode(codeOf("ab123")!, exists), "AB123");
  eq("CC500 existe: nunca troca", await resolveTypoCode(codeOf("CC500")!, exists), "CC500");
  eq("CC999 sem C999 na loja: fica", await resolveTypoCode(codeOf("CC999")!, exists), "CC999");
  eq("live: Cc48780 → C48780", await resolve("Cc48780"), { code: "C48780", qty: 1 });

  // Casos reais da live da FL (13/12)
  eq("48838 (número puro) → C48838", await resolve("48838"), { code: "C48838", qty: 1 });
  eq("C 48834 → C48834", await resolve("C 48834"), { code: "C48834", qty: 1 });
  eq("C 48834 x2 → C48834 qtd 2 (não X2)", await resolve("C 48834 x2"), { code: "C48834", qty: 2 });
  eq("C 48834 x2: um código só", live("C 48834 x2"), [{ code: "C48834", qty: 2, spaced: true }]);
  eq("c48834 → C48834", await resolve("c48834"), { code: "C48834", qty: 1 });
  eq("48834 x2 → C48834 qtd 2", await resolve("48834 x2"), { code: "C48834", qty: 2 });
  eq("o 48838 (palavra antes) → C48838", await resolve("o 48838"), { code: "C48838", qty: 1 });
  eq("quero o 48838 por favor", await resolve("quero o 48838 por favor"), { code: "C48838", qty: 1 });

  // Número puro: só aceita se houver UM produto com prefixo na loja
  eq("99999 sem produto: fica número (não encontrado)", await resolve("99999"), { code: "99999", qty: 1 });
  eq("12345 com C12345 e T12345: ambíguo, não escolhe", await resolve("12345"), { code: "12345", qty: 1 });
  eq("4883 sozinho: número puro (só vale se existir na loja)", live("4883"), [{ code: "4883", qty: 1, bare: true }]);
  eq("476 x2 sozinho", live("476 x2"), [{ code: "476", qty: 2, bare: true }]);
  eq("476 no meio da frase não é código", live("tenho 476 reais"), []);
  eq("2 dígitos não é código", live("12"), []);
  eq("telefone não é código", live("meu zap 11987654321"), []);
  eq("CEP não é código", live("cep 01310-100"), []);
  eq("preço não é código", live("custa 12345,00?"), []);

  eq("C 99999 não existe: não troca por outro prefixo", await resolve("C 99999"), { code: "C99999", qty: 1 });
  eq("Cc 48780 → C48780", await resolve("Cc 48780"), { code: "C48780", qty: 1 });

  // Sem regressão
  eq("tem 2 não vira código", live("tem 2 dessa?"), []);
  eq("C 12 (poucos dígitos) não junta", live("C 12").map((e) => e.code), []);
  eq("2xC76126", live("2xC76126"), [{ code: "C76126", qty: 2 }]);
  // Quantidade (30/12/2026): formatos aceitos lançam N; "C123 10x" e "10x 48834" não lançam nada.
  eq("10x C123", live("10x C123"), [{ code: "C123", qty: 10 }]);
  eq("C123 x10", live("C123 x10"), [{ code: "C123", qty: 10 }]);
  eq("C123x10", live("C123x10"), [{ code: "C123", qty: 10 }]);
  eq("48834 x10", live("48834 x10"), [{ code: "48834", qty: 10, bare: true }]);
  eq("C123 10x: não lança", live("C123 10x"), []);
  eq("10x 48834: não lança", live("10x 48834"), []);
  eq("2x C123 3x C456: os dois", live("2x C123 3x C456"), [{ code: "C123", qty: 2 }, { code: "C456", qty: 3 }]);
  eq("C123 10x nos grupos: igual a antes", extractProductEntries("C123 10x"), [{ code: "C123", qty: 1 }]);
  eq("C370/24 x2", live("C370/24 x2"), [{ code: "C370/24", qty: 2 }]);
  eq("WhatsApp (sem live): C 48834 não muda", extractProductEntries("C 48834"), []);
  eq("WhatsApp (sem live): 48834 não vira código", extractProductEntries("48834"), []);
  eq("C76126x2 igual a antes", extractProductEntries("C76126x2"), [{ code: "C76126", qty: 2 }]);
  console.log(results.join("\n"));
}

// deno test e node: mesmo arquivo
const D = (globalThis as any).Deno;
if (D?.test) D.test("códigos da live", run);
else run().catch((e) => { console.log(results.join("\n")); console.error(e.message); (globalThis as any).process.exit(1); });
