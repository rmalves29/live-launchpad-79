// Regras simples do programa de afiliados da plataforma (usadas por platform-affiliates/index.ts e testadas em rules_test.ts).
/** Código do afiliado: primeiro nome sem acento, em maiúsculas, só letras e números (até 30); se ficar curto, "PARCEIRO". */
export function affiliateCodeFromName(nome: string): string {
  const first = (nome || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().split(/\s+/)[0] || "";
  const c = first.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 30);
  return c.length >= 2 ? c : "PARCEIRO";
}

/** Deixa só os dígitos do telefone e põe o DDI 55 quando vier só com DDD (10 ou 11 dígitos). Máximo 15 dígitos. */
export function normalizePhone(p: string): string {
  let d = (p || "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  return d.slice(0, 15);
}

/** Confere se o texto tem formato de e-mail. */
export const isValidEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
