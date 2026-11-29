// Loja da Live: kit com escolha das peças ("3 peças por R$ 49,90", a cliente escolhe os modelos e pode repetir).
// ESTE ARQUIVO EXISTE IGUAL EM supabase/functions/_shared/live-kits.ts e src/lib/live-kits.ts (o teste confere).
//
// Regra de valor (servidor): conta as peças elegíveis de cada kit no carrinho e aplica o preço do kit a cada grupo
// completo (7 peças num kit de 3 = 2 kits + 1 peça a preço normal). Vale também para peças adicionadas pelo card normal.
// Os grupos pegam as peças MAIS CARAS primeiro e só entram se saírem mais baratos que o preço normal.
// Kits que dividem modelos: cada peça conta para um kit só, na ordem da lista.

// all = "todos os produtos da live" (vale também para os cadastrados depois); product_ids fica vazio nesse caso.
export type Kit = { id: string; name: string; pieces: number; price: number; product_ids: number[]; all?: boolean };

/** Linhas do banco -> kits válidos (2 a 20 peças, preço > 0, ao menos 1 modelo). */
// deno-lint-ignore no-explicit-any
export function cleanKits(rows: any[]): Kit[] {
  const out: Kit[] = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const pieces = Math.floor(Number(r?.pieces));
    const price = Math.round(Number(r?.price) * 100) / 100;
    const ids = Array.from(new Set((Array.isArray(r?.product_ids) ? r.product_ids : []).map(Number).filter((n: number) => Number.isFinite(n) && n > 0))) as number[];
    const all = r?.all_products === true || r?.all === true;
    if (!r?.id || !(pieces >= 2 && pieces <= 20) || !(price > 0) || (!all && !ids.length)) continue;
    out.push({ id: String(r.id), name: String(r.name ?? '').trim().slice(0, 60) || `Kit ${pieces} peças`, pieces, price, product_ids: all ? [] : ids, ...(all ? { all: true } : {}) });
  }
  return out;
}

export type KitLine = { product_id: number; parent_id?: number | null; price: number; qty: number; blocked?: boolean };
export type KitResult = {
  units: number[];
  /** a linha tem peças dentro de algum kit */
  kitted: boolean[];
  applied: Array<{ kit_id: string; name: string; count: number }>;
  saving: number;
};

const cents = (v: number) => Math.round((Number(v) || 0) * 100);

export function applyKits(lines: KitLine[], kits: Kit[]): KitResult {
  const qtys = lines.map((l) => Math.max(0, Math.floor(Number(l.qty) || 0)));
  const used = lines.map(() => 0); // peças de cada linha já usadas por um kit
  const amount = lines.map((l, i) => cents(l.price) * qtys[i]);
  const kitted = lines.map(() => false);
  const applied: KitResult['applied'] = [];

  for (const kit of kits) {
    const ids = new Set(kit.product_ids);
    const pool: Array<{ i: number; c: number }> = [];
    lines.forEach((l, i) => {
      if (l.blocked) return;
      if (!kit.all && !ids.has(Number(l.product_id)) && !(l.parent_id != null && ids.has(Number(l.parent_id)))) return;
      for (let k = used[i]; k < qtys[i]; k++) pool.push({ i, c: cents(l.price) });
    });
    pool.sort((a, b) => b.c - a.c || a.i - b.i);
    const target = cents(kit.price);
    let count = 0;
    for (let g = 0; g + kit.pieces <= pool.length; g += kit.pieces) {
      const group = pool.slice(g, g + kit.pieces);
      const total = group.reduce((s, u) => s + u.c, 0);
      if (target >= total) continue; // este grupo não compensa (os próximos são mais baratos: também não)
      const alloc = group.map((u) => Math.floor((target * u.c) / total));
      let rest = target - alloc.reduce((s, a) => s + a, 0);
      for (let k = 0; rest > 0; k = (k + 1) % alloc.length, rest--) alloc[k]++;
      group.forEach((u, k) => { amount[u.i] += alloc[k] - u.c; used[u.i] += 1; kitted[u.i] = true; });
      count++;
    }
    if (count) applied.push({ kit_id: kit.id, name: kit.name, count });
  }

  let before = 0;
  let after = 0;
  const units = lines.map((l, i) => {
    const q = qtys[i];
    before += cents(l.price) * q;
    if (!kitted[i] || q === 0) { after += cents(l.price) * q; return Number(l.price) || 0; }
    const unitC = Math.floor(amount[i] / q); // linha única por produto: arredonda para baixo (a favor da cliente)
    after += unitC * q;
    return unitC / 100;
  });
  return { units, kitted, applied, saving: Math.max(0, before - after) / 100 };
}

/** Quantas peças faltam para fechar o próximo kit (para o aviso no carrinho). */
export function kitProgress(lines: KitLine[], kit: Kit): { have: number; missing: number } {
  const ids = new Set(kit.product_ids);
  const have = lines.reduce((s, l) => (!l.blocked && (kit.all || ids.has(Number(l.product_id)) || (l.parent_id != null && ids.has(Number(l.parent_id))))
    ? s + Math.max(0, Math.floor(Number(l.qty) || 0)) : s), 0);
  const rem = have % kit.pieces;
  return { have, missing: rem === 0 ? (have === 0 ? kit.pieces : 0) : kit.pieces - rem };
}
