// Roleta da Loja da Live: "Consultar meu prêmio" pelo número do pedido + celular da compra.
import { useState } from 'react';
import { formatPhone, liveApi, normalizeLocalPhone, onlyDigits } from '@/lib/live-shop';

/** slug = loja; defaultOrder/defaultPhone = valores já preenchidos; onClose = fechar; onPaid = abre a roleta animada. */
type Props = { slug: string; defaultOrder?: string; defaultPhone?: string; onClose: () => void; onPaid?: (orderId: number, prizes: string[], wheel: string[]) => void };

/** Resposta da consulta: situação do pedido e prêmios que saíram. */
type Result = { status: 'paid' | 'unpaid' | 'cancelled'; prizes: string[] };

/** Janela "Consultar meu prêmio": cliente informa pedido + celular e a API da live (roulette_lookup) devolve os prêmios. */
export default function PrizeLookup({ slug, defaultOrder, defaultPhone, onClose, onPaid }: Props) {
  const [order, setOrder] = useState(defaultOrder || '');
  const [phone, setPhone] = useState(defaultPhone || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);

  /** Valida os campos, consulta o servidor e mostra o resultado (ou abre a roleta se o pedido estiver pago). */
  async function submit() {
    // Validação: precisa do número do pedido e do celular com DDD.
    const o = onlyDigits(order);
    const p = normalizeLocalPhone(phone);
    if (!o) { setError('Informe o número do pedido.'); return; }
    if (p.length < 10) { setError('Informe o celular da compra com DDD.'); return; }
    setBusy(true);
    setError('');
    // Consulta no servidor (ele confere pedido + celular).
    try {
      const r: any = await liveApi('roulette_lookup', slug, { order_id: o, phone: p });
      if (!r?.ok) { setError(r?.error || 'Não foi possível consultar.'); setResult(null); return; }
      setResult({ status: r.status, prizes: r.prizes || [] });
      // pedido pago com giros: abre a roleta animada (a cliente gira e vê prêmio a prêmio)
      if (r.status === 'paid' && (r.prizes || []).length && onPaid) onPaid(Number(o), r.prizes, r.wheel || []);
    } catch {
      setError('Sem conexão. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="ls-prize-title">
        <div className="top">
          <div>
            <h3 id="ls-prize-title">🎁 Consultar meu prêmio</h3>
            <p className="note">Comprou na live? Informe o número do pedido e o celular da compra para ver o que saiu na roleta.</p>
          </div>
          <button className="x" onClick={onClose} aria-label="Fechar" type="button">×</button>
        </div>
        {/* Campos: número do pedido e celular */}
        <div className="field">
          <label htmlFor="ls-prize-order">Número do pedido</label>
          <input id="ls-prize-order" inputMode="numeric" value={order} onChange={(e) => setOrder(onlyDigits(e.target.value))} autoFocus={!defaultOrder} />
        </div>
        <div className="field">
          <label htmlFor="ls-prize-phone">Celular da compra</label>
          <input id="ls-prize-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="(11) 90000-0000"
            value={formatPhone(phone)} onChange={(e) => setPhone(onlyDigits(e.target.value))} onKeyDown={(e) => e.key === 'Enter' && submit()} />
        </div>
        {error && <div className="msg bad" style={{ marginBottom: 10 }}>{error}</div>}
        {/* Resultado da consulta conforme a situação do pedido */}
        {result && (
          <div className="msg" style={{ marginBottom: 10 }} role="status">
            {result.status === 'unpaid' && 'Seu pedido ainda não foi pago. Os giros da roleta acontecem assim que o pagamento é confirmado.'}
            {result.status === 'cancelled' && 'Este pedido foi cancelado, então não participa da roleta.'}
            {result.status === 'paid' && (result.prizes.length
              ? (<><b>Seus prêmios:</b><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{result.prizes.map((p, i) => <li key={i}>{p}</li>)}</ul></>)
              : 'Este pedido não teve giros na roleta.')}
          </div>
        )}
        <button className="cta block" onClick={submit} disabled={busy} type="button">{busy ? 'Consultando…' : 'Ver meu prêmio'}</button>
      </div>
    </>
  );
}
