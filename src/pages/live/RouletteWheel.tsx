// Roda da roleta (só o desenho): usada na roleta da cliente (RouletteSpin) e na prévia do painel da loja.
import { useMemo } from 'react';
import { NO_LUCK, rouletteColors, rouletteRing } from '@/lib/live-roulette';

/** segs = textos das fatias; colors = cores da loja; ring = cor do aro; rot = rotação em graus; durationMs = duração do giro. */
type Props = { segs: string[]; colors?: string[]; ring?: string; rot?: number; durationMs?: number };

/** Desenha a roda em SVG: uma fatia por prêmio, girada pelo CSS (transform rotate). Não sorteia nada. */
export default function RouletteWheel({ segs, colors, ring, rot = 0, durationMs = 4200 }: Props) {
  const palette = rouletteColors(colors);
  const N = segs.length;
  const A = 360 / N;
  // Monta as fatias: caminho da fatia, cor (cinza para "não foi dessa vez") e texto quebrado em até 2 linhas.
  const svg = useMemo(() => segs.map((s, i) => {
    const a0 = ((i * A - 90) * Math.PI) / 180;
    const a1 = (((i + 1) * A - 90) * Math.PI) / 180;
    const p = `M0 0 L${100 * Math.cos(a0)} ${100 * Math.sin(a0)} A100 100 0 ${A > 180 ? 1 : 0} 1 ${100 * Math.cos(a1)} ${100 * Math.sin(a1)} Z`;
    const fill = s === NO_LUCK ? (i % 2 ? '#b8b2c2' : '#9b95a6') : palette[i % palette.length];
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
  }), [segs, A, N, palette.join(',')]);
  return (
    <svg className="rs-wheel" viewBox="-100 -100 200 200"
      style={{ transform: `rotate(${rot}deg)`, transitionDuration: `${durationMs}ms`, ['--rs-ring' as any]: rouletteRing(ring) }} aria-hidden="true">
      {svg}
    </svg>
  );
}
