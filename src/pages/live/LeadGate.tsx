// Pré-cadastro na entrada da Loja da Live (liga/desliga em Loja da Live > Pré-cadastro).
// Componente isolado: não mexe em carrinho, cadastro de entrega nem checkout. Só libera a vitrine
// depois que o servidor aceita nome, celular, e-mail e o aceite LGPD.
import { useState } from 'react';
import { formatPhone, liveApi, normalizeLocalPhone, onlyDigits } from '@/lib/live-shop';

/** slug = loja; storeName = nome mostrado; onDone = chamado com os dados da cliente quando a vitrine pode abrir. */
type Props = {
  slug: string;
  storeName: string;
  onDone: (lead: { name: string; phone: string; email: string; lucky_number?: number | null }) => void;
};

/** Tela de pré-cadastro (nome, celular, e-mail, aceite LGPD). Pode mostrar o "número da sorte" antes de liberar. */
export default function LeadGate({ slug, storeName, onDone }: Props) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lucky, setLucky] = useState<number | null>(null);

  /** Valida os campos, envia para a API da live (lead_register) e libera a vitrine ou mostra o erro. */
  async function submit() {
    // Validação dos campos na tela (o servidor confere de novo).
    const p = normalizeLocalPhone(phone);
    if (name.trim().length < 2) { setError('Digite seu nome.'); return; }
    if (p.length < 10) { setError('Informe o celular com DDD.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) { setError('E-mail inválido.'); return; }
    if (!consent) { setError('Para continuar, aceite o uso dos seus dados.'); return; }
    setBusy(true);
    setError('');
    try {
      const r: any = await liveApi('lead_register', slug, { name: name.trim(), phone: p, email: email.trim(), consent: true });
      if (r?.ok) {
        // Número da sorte: mostra antes de liberar a vitrine.
        if (typeof r.lucky_number === 'number') { setLucky(r.lucky_number); return; }
        onDone({ name: name.trim(), phone: p, email: email.trim().toLowerCase() });
        return;
      }
      // Recurso desligado no meio do caminho: libera a vitrine sem travar a cliente.
      if (r?.code === 'NOT_ENABLED') { onDone({ name: name.trim(), phone: p, email: email.trim().toLowerCase() }); return; }
      setError(r?.error || 'Não foi possível continuar.');
    } catch {
      setError('Sem conexão. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  // Tela do número da sorte (aparece quando o servidor devolveu um número).
  if (lucky != null) {
    return (
      <>
        <div className="scrim" />
        <div className="sheet center" role="dialog" aria-modal="true" aria-labelledby="ls-lucky-title">
          <p className="note">Cadastro feito! 🍀</p>
          <h3 id="ls-lucky-title" style={{ marginTop: 6 }}>Seu número da sorte</h3>
          <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: 4, margin: '12px 0 6px' }} aria-live="polite">{String(lucky).padStart(6, '0')}</div>
          <p className="note" style={{ marginBottom: 14 }}>Guarde este número: ele vale para o sorteio da live da {storeName}.</p>
          <button className="cta block" type="button"
            onClick={() => onDone({ name: name.trim(), phone: normalizeLocalPhone(phone), email: email.trim().toLowerCase(), lucky_number: lucky })}>
            Ver as ofertas
          </button>
        </div>
      </>
    );
  }

  // Formulário de pré-cadastro.
  return (
    <>
      <div className="scrim" />
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="ls-lead-title">
        <div className="top">
          <div>
            <h3 id="ls-lead-title">Entre na live da {storeName}</h3>
            <p className="note">Faça seu cadastro rápido para ver as ofertas da live.</p>
          </div>
        </div>
        {/* Campos: nome, celular e e-mail */}
        <div className="field">
          <label htmlFor="ls-lead-name">Nome</label>
          <input id="ls-lead-name" autoComplete="name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        <div className="field">
          <label htmlFor="ls-lead-phone">Celular (WhatsApp)</label>
          <input id="ls-lead-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="(11) 90000-0000"
            value={formatPhone(phone)} onChange={(e) => setPhone(onlyDigits(e.target.value))} />
        </div>
        <div className="field">
          <label htmlFor="ls-lead-email">E-mail</label>
          <input id="ls-lead-email" type="email" autoComplete="email" value={email} maxLength={200}
            onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
        </div>
        {/* Aceite LGPD (obrigatório) */}
        <label htmlFor="ls-lead-consent" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, margin: '4px 0 12px', lineHeight: 1.35 }}>
          <input id="ls-lead-consent" type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 2 }} />
          <span>Concordo que a {storeName} use meus dados para falar comigo sobre a live e ofertas, conforme a LGPD. Posso pedir a exclusão quando quiser.</span>
        </label>
        {error && <div className="msg bad" style={{ marginBottom: 10 }}>{error}</div>}
        <button className="cta block" onClick={submit} disabled={busy} type="button">{busy ? 'Enviando…' : 'Ver as ofertas'}</button>
      </div>
    </>
  );
}
