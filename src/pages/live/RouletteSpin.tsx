// Roleta da Loja da Live depois do pagamento: pop-up com confete, roda animada, botão "Girar" e contador de giros.
// Os prêmios JÁ foram sorteados no banco quando o pagamento confirmou (live_roulette_draw); a roda só revela, um por toque,
// o que está gravado no pedido. "Não foi dessa vez" também é um resultado gravado (prêmios esgotados).
import { useEffect, useMemo, useRef, useState } from 'react';

type Props = {
  orderId: number | string;
  prizes: string[];
  wheel: string[];
  seen: number;
  onSeen: (n: number) => void;
  onClose: () => void;
  celebrate?: boolean;
};

const NO_LUCK = 'Não foi dessa vez';
const COLORS = ['#f2557a', '#7c3aed', '#1b97bd', '#f0a13a', '#22a06b', '#e5325a', '#5b5bd6', '#d9780f'];
const CONFETTI = ['#f2557a', '#7c3aed', '#1b97bd', '#f0a13a', '#22c55e', '#ffd43b'];
const SPIN_MS = 4200;

function reducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

export default function RouletteSpin({ orderId, prizes, wheel, seen, onSeen, onClose, celebrate }: Props) {
  // fatias: nomes da roda; "Não foi dessa vez" sempre presente (e repetido se a roda for pequena, para ficar bonita)
  const segs = useMemo(() => {
    const base = Array.from(new Set([...wheel.filter((n) => n && n !== NO_LUCK), ...prizes.filter((n) => n !== NO_LUCK)])).slice(0, 9);
    const unit = [...base, NO_LUCK];
    let out = [...unit];
    while (out.length < 6) out = out.concat(unit);
    return out.slice(0, Math.max(6, unit.length));
  }, [wheel, prizes]);
  const N = segs.length;
  const A = 360 / N;

  const [done, setDone] = useState(Math.min(seen, prizes.length));
  const [rot, setRot] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [last, setLast] = useState<string | null>(done > 0 ? prizes[done - 1] : null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const parts = useRef<any[]>([]);
  const left = prizes.length - done;

  // confete (canvas por cima de tudo); desliga com "reduzir movimento"
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || reducedMotion()) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const fit = () => { cv.width = window.innerWidth * devicePixelRatio; cv.height = window.innerHeight * devicePixelRatio; ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0); };
    fit();
    window.addEventListener('resize', fit);
    let raf = 0;
    const loop = () => {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      parts.current = parts.current.filter((p) => p.life-- > 0 && p.y < window.innerHeight + 30);
      for (const p of parts.current) {
        p.vy += 0.18; p.x += p.vx; p.y += p.vy; p.a += p.va;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore();
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    if (celebrate) rain(160);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', fit); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function burst(n: number) {
    for (let i = 0; i < n; i++) parts.current.push({ x: window.innerWidth / 2 + (Math.random() - 0.5) * 80, y: window.innerHeight * 0.35, vx: (Math.random() - 0.5) * 9, vy: -Math.random() * 9 - 3, r: Math.random() * 6 + 3, c: CONFETTI[i % CONFETTI.length], a: Math.random() * 6, va: (Math.random() - 0.5) * 0.3, life: 120 });
  }
  function rain(n: number) {
    for (let i = 0; i < n; i++) parts.current.push({ x: Math.random() * window.innerWidth, y: -20 - Math.random() * 200, vx: (Math.random() - 0.5) * 1.5, vy: Math.random() * 2 + 2, r: Math.random() * 6 + 3, c: CONFETTI[i % CONFETTI.length], a: Math.random() * 6, va: (Math.random() - 0.5) * 0.3, life: 220 });
  }

  function spin() {
    if (spinning || done >= prizes.length) return;
    const name = prizes[done];
    const matches = segs.map((s, i) => (s === name ? i : -1)).filter((i) => i >= 0);
    const pick = matches.length ? matches[Math.floor(Math.random() * matches.length)] : segs.length - 1;
    const target = 360 - (pick + 0.5) * A + (Math.random() * A * 0.5 - A * 0.25);
    const next = rot + 360 * 5 + (((target - (rot % 360)) % 360) + 360) % 360;
    const fast = reducedMotion();
    setSpinning(true);
    setLast(null);
    setRot(next);
    window.setTimeout(() => {
      const n = done + 1;
      setDone(n);
      onSeen(n);
      setLast(name);
      setSpinning(false);
      if (name !== NO_LUCK) burst(90);
    }, fast ? 300 : SPIN_MS + 100);
  }

  const svg = useMemo(() => segs.map((s, i) => {
    const a0 = ((i * A - 90) * Math.PI) / 180;
    const a1 = (((i + 1) * A - 90) * Math.PI) / 180;
    const p = `M0 0 L${100 * Math.cos(a0)} ${100 * Math.sin(a0)} A100 100 0 ${A > 180 ? 1 : 0} 1 ${100 * Math.cos(a1)} ${100 * Math.sin(a1)} Z`;
    const fill = s === NO_LUCK ? (i % 2 ? '#b8b2c2' : '#9b95a6') : COLORS[i % COLORS.length];
    const words = s.split(' ');
    const lines = s.length > 12 ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : [s];
    return (
      <g key={i}>
        <path d={p} fill={fill} stroke="#fff" strokeWidth="1.5" />
        <g transform={`rotate(${(i + 0.5) * A}) translate(0 -62)`}>
          <text textAnchor="middle" fill="#fff" fontSize={N > 8 ? 8 : 10} fontWeight={800}>
            {lines.map((l, k) => <tspan key={k} x="0" dy={k ? 11 : 0}>{l.length > 16 ? `${l.slice(0, 15)}…` : l}</tspan>)}
          </text>
        </g>
      </g>
    );
  }), [segs, A, N]);

  const won = prizes.slice(0, done);
  return (
    <>
      <div className="scrim" onClick={spinning ? undefined : onClose} />
      <div className="rspin" role="dialog" aria-modal="true" aria-labelledby="ls-rspin-title">
        <button className="x" onClick={onClose} aria-label="Fechar" type="button" disabled={spinning}>×</button>
        <h3 id="ls-rspin-title">🎉 Pagamento confirmado!</h3>
        <p className="note">Pedido #{orderId} · você ganhou {prizes.length} {prizes.length > 1 ? 'giros' : 'giro'} na roleta</p>
        <div className="rs-box">
          <div className="rs-pointer" aria-hidden="true" />
          <svg className="rs-wheel" viewBox="-100 -100 200 200" style={{ transform: `rotate(${rot}deg)`, transitionDuration: reducedMotion() ? '0.2s' : `${SPIN_MS}ms` }} aria-hidden="true">{svg}</svg>
          <div className="rs-hub" aria-hidden="true">🎁</div>
        </div>
        <div className="rs-count">{left > 0 ? (done === 0 ? `Você tem ${left} ${left > 1 ? 'giros' : 'giro'}` : `Faltam ${left} ${left > 1 ? 'giros' : 'giro'}`) : 'Você usou todos os giros'}</div>
        <div className={`rs-res${last ? ' on' : ''}${last === NO_LUCK ? ' lose' : ''}`} role="status" aria-live="polite">
          {last ? (last === NO_LUCK ? '😕 Não foi dessa vez' : `🎉 Você ganhou: ${last}!`) : ' '}
        </div>
        <button className="cta block" type="button" onClick={left > 0 ? spin : onClose} disabled={spinning}>
          {spinning ? 'Girando…' : left > 0 ? (done === 0 ? 'Girar' : 'Girar de novo') : 'Fechar'}
        </button>
        {won.length > 0 && (
          <ul className="rs-list">
            <li><b>Seus prêmios</b></li>
            {won.map((p, i) => <li key={i}>{p === NO_LUCK ? '—' : '🎁'} {p}</li>)}
          </ul>
        )}
        {left === 0 && <p className="note" style={{ marginTop: 8 }}>Os prêmios ficam guardados no seu pedido. O botão 🎁 da vitrine mostra de novo.</p>}
      </div>
      <canvas ref={canvas} className="rs-confetti" aria-hidden="true" />
    </>
  );
}
