// Rode com: deno test supabase/functions/_shared/live-comment-codes_test.ts
//      ou: node --experimental-strip-types supabase/functions/_shared/live-comment-codes_test.ts
import { extractProductEntries, repeatedLetterFallback, resolveTypoCode } from "./live-comment-codes.ts";

const results: string[] = [];
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push(`${ok ? "ok  " : "FALHOU"} ${name}: ${JSON.stringify(got)}${ok ? "" : ` (esperado ${JSON.stringify(want)})`}`);
  if (!ok) throw new Error(`${name}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
}

// Loja de exemplo: C48780 existe; AB123 (código legítimo de 2 letras) existe; CC500 existe de verdade.
const store = new Set(["C48780", "AB123", "CC500", "C500"]);
const exists = async (c: string) => store.has(c.toUpperCase());
const codeOf = (t: string) => extractProductEntries(t)[0]?.code;

async function run() {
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
  console.log(results.join("\n"));
}

// deno test e node: mesmo arquivo
const D = (globalThis as any).Deno;
if (D?.test) D.test("letra inicial repetida", run);
else run().catch((e) => { console.log(results.join("\n")); console.error(e.message); (globalThis as any).process.exit(1); });
