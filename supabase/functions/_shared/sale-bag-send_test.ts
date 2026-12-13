// Rode com: node --experimental-strip-types supabase/functions/_shared/sale-bag-send_test.ts  (ou deno test)
import { bagSignature, classifyWhatsAppResult } from "./sale-bag-send.ts";

const results: string[] = [];
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push(`${ok ? "ok  " : "FALHOU"} ${name}: ${JSON.stringify(got)}${ok ? "" : ` (esperado ${JSON.stringify(want)})`}`);
  if (!ok) throw new Error(name);
}

function run() {
  const a = [{ product_id: 1, product_name: "Brinco" }, { product_id: 2, product_name: "Colar" }];
  eq("mesma lista em outra ordem = mesmo conteúdo", bagSignature([...a].reverse()), bagSignature(a));
  eq("mais unidades do mesmo produto não muda (item repetido)", bagSignature([...a, { product_id: 1, product_name: "Brinco" }]), bagSignature(a));
  eq("produto novo muda", bagSignature([...a, { product_id: 3, product_name: "Anel" }]) !== bagSignature(a), true);

  eq("2xx = enviado", classifyWhatsAppResult({ ok: true, status: 200, body: '{"sent":true}' }), "sent");
  eq("tempo esgotado = considerado enviado", classifyWhatsAppResult(null), "unknown");
  eq("504/546 (função estourou 150 s) = considerado enviado", [504, 546].map((st) => classifyWhatsAppResult({ ok: false, status: st, body: "" })), ["unknown", "unknown"]);
  eq("corpo não-JSON = considerado enviado", classifyWhatsAppResult({ ok: false, status: 500, body: "upstream timeout" }), "unknown");
  eq("falha clara {sent:false} = tenta de novo", classifyWhatsAppResult({ ok: false, status: 500, body: '{"sent":false}' }), "failed");
  eq("sem integração (400 com erro) = tenta de novo", classifyWhatsAppResult({ ok: false, status: 400, body: '{"error":"Integração WhatsApp não configurada","sent":false}' }), "failed");
  console.log(results.join("\n"));
}

const D = (globalThis as any).Deno;
if (D?.test) D.test("envio do link da sacola", run);
else { try { run(); } catch (e) { console.log(results.join("\n")); console.error((e as Error).message); (globalThis as any).process.exit(1); } }
