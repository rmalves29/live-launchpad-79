// Loja da Live: "Monte seu kit". A cliente escolhe as N peças (pode repetir o modelo) e adiciona tudo ao carrinho.
// Só monta a escolha: o preço do kit é calculado pelo servidor nos itens do pedido (e espelhado no carrinho).
import { useMemo, useState } from 'react';
import { brl, type LiveProduct, type LiveVariant } from '@/lib/live-shop';

/** Kit oferecido na live: nome, nº de peças, preço fechado, produtos que entram (ou todos) e a lista desses produtos. */
export type KitCard = { id: string; name: string; pieces: number; price: number; product_ids: number[]; all?: boolean; items: LiveProduct[] };
/** Uma escolha agrupada: produto + variação (se tiver) + quantidade. É o que vai para o carrinho. */
export type KitPick = { product: LiveProduct; variant: LiveVariant | null; qty: number };

/** kit = kit aberto; onClose = fechar; onConfirm = recebe as escolhas agrupadas; busy = carrinho ocupado. */
type Props = { kit: KitCard; onClose: () => void; onConfirm: (picks: KitPick[]) => void; busy?: boolean };

/** Janela "Monte seu kit": escolhe peça a peça até completar o kit e confirma tudo de uma vez. */
export default function KitBuilder({ kit, onClose, onConfirm, busy }: Props) {
  // picks = peças escolhidas (uma entrada por peça); variantFor = variação marcada em cada produto.
  const [picks, setPicks] = useState<Array<{ product: LiveProduct; variant: LiveVariant | null }>>([]);
  const [variantFor, setVariantFor] = useState<Record<number, number | null>>({});
  // full = kit completo; normal = soma dos preços normais das peças (para mostrar a economia).
  const full = picks.length >= kit.pieces;
  const normal = picks.reduce((s, x) => s + (x.variant ? x.variant.price : x.product.price), 0);

  // quantas vezes cada opção (produto ou variação) já foi escolhida, para não passar do estoque
  const countOf = useMemo(() => {
    const m = new Map<number, number>();
    for (const x of picks) { const id = x.variant ? x.variant.id : x.product.id; m.set(id, (m.get(id) || 0) + 1); }
    return m;
  }, [picks]);

  /** Adiciona uma peça ao kit, se ainda cabe, se a variação foi escolhida e se há estoque. */
  function add(p: LiveProduct) {
    if (full) return;
    let v: LiveVariant | null = null;
    if (p.variants.length) {
      v = p.variants.find((x) => x.id === variantFor[p.id]) || null;
      if (!v) return;
    }
    const stock = v ? v.stock : p.stock;
    const id = v ? v.id : p.id;
    if ((countOf.get(id) || 0) + 1 > stock) return;
    setPicks([...picks, { product: p, variant: v }]);
  }

  /** Agrupa as peças iguais (mesmo produto/variação) somando quantidade e entrega para quem abriu o kit. */
  function confirm() {
    const agg = new Map<number, KitPick>();
    for (const x of picks) {
      const id = x.variant ? x.variant.id : x.product.id;
      const cur = agg.get(id);
      agg.set(id, cur ? { ...cur, qty: cur.qty + 1 } : { product: x.product, variant: x.variant, qty: 1 });
    }
    onConfirm(Array.from(agg.values()));
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet kitb" role="dialog" aria-modal="true" aria-labelledby="ls-kit-title">
        <div className="top">
          <div>
            <h3 id="ls-kit-title">{kit.name}</h3>
            <p className="note">Escolha {kit.pieces} peças por {brl(kit.price)}. Pode repetir o modelo.</p>
          </div>
          <button className="x" onClick={onClose} aria-label="Fechar" type="button">×</button>
        </div>

        {/* Peças já escolhidas (toque no chip para tirar) */}
        <div className="kb-picked" aria-live="polite">
          <b>{picks.length} de {kit.pieces}</b>
          <div className="kb-chips">
            {picks.map((x, i) => (
              <button key={i} type="button" className="kb-chip" onClick={() => setPicks(picks.filter((_, k) => k !== i))} aria-label={`Tirar ${x.product.name}${x.variant ? ` ${x.variant.label}` : ''}`}>
                {x.product.name}{x.variant ? ` · ${x.variant.label}` : ''} ×
              </button>
            ))}
          </div>
        </div>

        {/* Lista de produtos do kit, com botões de variação e o "+" para escolher */}
        <div className="kb-list">
          {kit.items.map((p) => {
            const needsVariant = p.variants.length > 0;
            const sel = needsVariant ? p.variants.find((v) => v.id === variantFor[p.id]) || null : null;
            const stockLeft = needsVariant ? (sel ? sel.stock - (countOf.get(sel.id) || 0) : 0) : p.stock - (countOf.get(p.id) || 0);
            return (
              <div className="kb-item" key={p.key}>
                {p.image_url ? <img src={p.image_url} alt="" width={52} height={52} /> : <div className="kb-img" />}
                <div className="kb-t">
                  <div className="t">{p.name}</div>
                  {needsVariant && (
                    <div className="kb-vars">
                      {p.variants.map((v) => (
                        <button key={v.id} type="button" className="vt" aria-pressed={variantFor[p.id] === v.id} disabled={v.stock <= 0}
                          onClick={() => setVariantFor({ ...variantFor, [p.id]: v.id })}>{v.label}</button>
                      ))}
                    </div>
                  )}
                </div>
                <button type="button" className="sq" onClick={() => add(p)} disabled={full || (needsVariant && !sel) || stockLeft <= 0}
                  aria-label={`Escolher ${p.name}`}>+</button>
              </div>
            );
          })}
        </div>

        {/* Economia do kit e botão de adicionar ao carrinho */}
        {full && normal > kit.price && <div className="save" style={{ margin: '8px 0' }}>Você economiza {brl(normal - kit.price)} neste kit</div>}
        <button className="cta block" type="button" onClick={confirm} disabled={!full || busy}>
          {full ? `Adicionar kit ao carrinho · ${brl(kit.price)}` : `Escolha mais ${kit.pieces - picks.length} ${kit.pieces - picks.length > 1 ? 'peças' : 'peça'}`}
        </button>
      </div>
    </>
  );
}
