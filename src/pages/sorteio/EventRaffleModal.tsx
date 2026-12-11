import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Trophy, Loader2, Volume2, VolumeX } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  type Participante, type TipoEvento, identificacao, participanteDaLinha, linhaDeParada, progressoGiro,
  DURACAO_GIRO_MS, LINHAS_POR_SEGUNDO_ESPERA,
} from '@/lib/sorteio-evento';
import { criarSomSorteio, type SomSorteio } from './raffle-sound';

const LINHA = 64; // altura de cada nome, em px
const VISIVEIS = 5; // linhas que aparecem na janela (a do meio é a do ganhador)
const MEIO = Math.floor(VISIVEIS / 2);
const LINHAS_NA_TELA = VISIVEIS + 1; // uma a mais para a que está entrando por baixo
const PAUSA_ANTES_DE_REVELAR_MS = 1000;
const INICIO_DO_SUSPENSE = 0.68; // ponto do giro (0 a 1) em que a tensão começa
const CONFETES = ['#facc15', '#f59e0b', '#fde68a', '#f43f5e', '#22c55e', '#38bdf8', '#a855f7', '#ffffff'];
const CHAVE_MUDO = 'cartzy:sorteio:mudo';

type Fase = 'espera' | 'girando' | 'resultado';

interface Props {
  open: boolean;
  participantes: Participante[];
  /** Vem do servidor depois de "Iniciar sorteio"; antes disso é null. */
  ganhador: Participante | null;
  /** Muda a cada sorteio feito: dispara o giro. Null = ainda não sorteou. */
  sorteioId: string | null;
  tipo: TipoEvento;
  mascarar: boolean;
  tituloEvento: string;
  /** Aguardando a resposta do servidor. */
  sorteando: boolean;
  onIniciar: () => void;
  onNovoSorteio: () => void;
  onClose: () => void;
}

function embaralhar<T>(lista: T[]): T[] {
  const a = [...lista];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function mudoSalvo(): boolean {
  try { return localStorage.getItem(CHAVE_MUDO) === '1'; } catch { return false; }
}

export default function EventRaffleModal({
  open, participantes, ganhador, sorteioId, tipo, mascarar, tituloEvento, sorteando, onIniciar, onNovoSorteio, onClose,
}: Props) {
  const [fase, setFase] = useState<Fase>('espera');
  const [parou, setParou] = useState(false);
  const [mudo, setMudo] = useState(mudoSalvo);
  const fitaRef = useRef<HTMLDivElement>(null);
  const linhasRef = useRef<(HTMLSpanElement | null)[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const somRef = useRef<SomSorteio | null>(null);
  const iniciarRef = useRef<HTMLButtonElement>(null);

  // A ordem dos nomes que rolam é só visual; quem ganha é o servidor.
  const base = useMemo(() => embaralhar(participantes), [participantes]);

  // Estado da roleta fora do React: muda a cada quadro.
  const motor = useRef({
    pos: 0, // posição em linhas (pode ser fracionada)
    giro: null as null | { de: number; ate: number; inicio: number; suspense: boolean },
    linhaGanhador: null as number | null,
    desenhada: NaN,
    ultimaNoCentro: NaN,
  });
  const dados = useRef({ base, ganhador, tipo, mascarar });
  dados.current = { base, ganhador, tipo, mascarar };

  // Um único laço de animação enquanto a janela está aberta.
  useEffect(() => {
    if (!open) return;
    const m = motor.current;
    m.pos = 0; m.giro = null; m.linhaGanhador = null; m.desenhada = NaN; m.ultimaNoCentro = NaN;
    setFase('espera');
    setParou(false);
    let raf = 0;
    let revelar = 0;
    let antes = performance.now();
    const quadro = (agora: number) => {
      const dt = Math.min(100, agora - antes);
      antes = agora;
      if (m.giro) {
        const t = Math.min(1, (agora - m.giro.inicio) / DURACAO_GIRO_MS);
        m.pos = m.giro.de + (m.giro.ate - m.giro.de) * progressoGiro(t);
        const noCentro = Math.round(m.pos);
        if (noCentro !== m.ultimaNoCentro) { m.ultimaNoCentro = noCentro; somRef.current?.tick(); }
        if (!m.giro.suspense && t >= INICIO_DO_SUSPENSE) {
          m.giro.suspense = true;
          somRef.current?.suspense(((1 - t) * DURACAO_GIRO_MS + PAUSA_ANTES_DE_REVELAR_MS * 0.6) / 1000);
        }
        if (t >= 1) {
          m.pos = m.giro.ate; // exatamente na linha do ganhador
          m.giro = null;
          setParou(true);
          revelar = window.setTimeout(() => { setFase('resultado'); somRef.current?.fanfarra(); }, PAUSA_ANTES_DE_REVELAR_MS);
        }
      } else if (m.linhaGanhador === null) {
        m.pos += (dt / 1000) * LINHAS_POR_SEGUNDO_ESPERA;
      }
      const topo = Math.floor(m.pos);
      if (fitaRef.current) {
        fitaRef.current.style.transform = `translate3d(0, ${-(m.pos - topo) * LINHA}px, 0)`;
        if (topo !== m.desenhada) {
          m.desenhada = topo;
          const d = dados.current;
          for (let i = 0; i < LINHAS_NA_TELA; i++) {
            const el = linhasRef.current[i];
            if (!el) continue;
            const p = participanteDaLinha(d.base, topo - MEIO + i, m.linhaGanhador, d.ganhador);
            el.textContent = p ? identificacao(p, d.tipo, d.mascarar) : '';
          }
        }
      }
      raf = requestAnimationFrame(quadro);
    };
    raf = requestAnimationFrame(quadro);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(revelar);
      somRef.current?.fechar();
      somRef.current = null;
    };
  }, [open]);

  // Chegou o ganhador do servidor: começa o giro de onde a roleta está.
  useEffect(() => {
    if (!open) return;
    const m = motor.current;
    m.desenhada = NaN; // redesenha os nomes (a roleta volta a aparecer / ganha a linha do ganhador)
    if (sorteioId && ganhador) {
      const ate = linhaDeParada(m.pos);
      m.linhaGanhador = ate;
      m.ultimaNoCentro = Math.round(m.pos);
      m.giro = { de: m.pos, ate, inicio: performance.now(), suspense: false };
      setParou(false);
      setFase('girando');
    } else {
      m.giro = null;
      m.linhaGanhador = null;
      setParou(false);
      setFase('espera');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sorteioId]);

  // Máscara ligada/desligada ou lista nova: redesenha os nomes.
  useEffect(() => { motor.current.desenhada = NaN; }, [base, tipo, mascarar, fase]);

  // Confetes por toda a tela quando o ganhador aparece.
  useEffect(() => {
    if (!open || fase !== 'resultado') return;
    const cv = canvasRef.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    let w = 0, h = 0;
    const ajustar = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth; h = window.innerHeight;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    ajustar();
    window.addEventListener('resize', ajustar);
    type Peca = { x: number; y: number; vx: number; vy: number; l: number; a: number; c: string; g: number; vg: number; nasce: number };
    const cor = () => CONFETES[Math.floor(Math.random() * CONFETES.length)];
    const pecas: Peca[] = [];
    // dois canhões nos cantos de baixo, em três rajadas
    for (let rajada = 0; rajada < 3; rajada++) {
      for (const lado of [0, 1]) {
        for (let i = 0; i < 70; i++) {
          const ang = (lado === 0 ? -Math.PI / 3 : (-2 * Math.PI) / 3) + (Math.random() - 0.5) * 0.9;
          const forca = (0.55 + Math.random() * 0.6) * Math.max(14, Math.sqrt(h) * 0.85);
          pecas.push({
            x: lado === 0 ? -10 : w + 10, y: h + 10, vx: Math.cos(ang) * forca, vy: Math.sin(ang) * forca,
            l: 8 + Math.random() * 8, a: Math.random() * 0.4 + 0.5, c: cor(), g: Math.random() * 6, vg: (Math.random() - 0.5) * 0.4,
            nasce: rajada * 700,
          });
        }
      }
    }
    // chuva que cai do topo pela largura toda
    for (let i = 0; i < 260; i++) {
      pecas.push({
        x: Math.random() * w, y: -20, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 4,
        l: 8 + Math.random() * 8, a: Math.random() * 0.4 + 0.5, c: cor(), g: Math.random() * 6, vg: (Math.random() - 0.5) * 0.4,
        nasce: Math.random() * 4500,
      });
    }
    const inicio = performance.now();
    let antes = inicio;
    let raf = 0;
    const desenhar = (agora: number) => {
      const k = Math.min(3, (agora - antes) / 16.67);
      antes = agora;
      const idade = agora - inicio;
      ctx.clearRect(0, 0, w, h);
      let vivos = 0;
      for (const p of pecas) {
        if (idade < p.nasce) { vivos++; continue; }
        if (p.y > h + 40) continue;
        vivos++;
        p.vy += 0.22 * k; // gravidade
        p.vx *= 1 - 0.012 * k; p.vy *= 1 - 0.012 * k; // resistência do ar
        p.x += (p.vx + Math.sin(p.g * 1.3) * 0.8) * k; p.y += p.vy * k; p.g += p.vg * k;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.g);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.l / 2, (-p.l * p.a * Math.cos(p.g * 2)) / 2, p.l, p.l * p.a * Math.cos(p.g * 2));
        ctx.restore();
      }
      if (vivos > 0) raf = requestAnimationFrame(desenhar);
      else ctx.clearRect(0, 0, w, h);
    };
    raf = requestAnimationFrame(desenhar);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', ajustar);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
    };
  }, [open, fase, sorteioId]);

  const iniciar = () => {
    // o clique libera o áudio no navegador
    if (!somRef.current) somRef.current = criarSomSorteio(mudo);
    onIniciar();
  };

  const alternarMudo = () => {
    const novo = !mudo;
    setMudo(novo);
    somRef.current?.mudo(novo);
    try { localStorage.setItem(CHAVE_MUDO, novo ? '1' : '0'); } catch { /* sem armazenamento: vale só nesta janela */ }
  };

  const girando = fase === 'girando';
  const preso = girando || sorteando;
  const texto = ganhador ? identificacao(ganhador, tipo, mascarar) : '';
  const titulo = fase === 'resultado' ? 'Temos um ganhador!' : girando ? 'Sorteando…' : 'Tudo pronto para o sorteio';

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !preso) onClose(); }}>
      <DialogContent
        className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[92vh] overflow-y-auto border-0 bg-zinc-950 p-0 text-white sm:rounded-2xl [&>button]:text-white"
        onInteractOutside={(e) => { if (preso) e.preventDefault(); }}
        onEscapeKeyDown={(e) => { if (preso) e.preventDefault(); }}
        onOpenAutoFocus={(e) => { e.preventDefault(); iniciarRef.current?.focus(); }}
      >
        <style>{`
          @keyframes srt-trofeu-entra { 0% { transform: scale(0) rotate(-25deg); } 60% { transform: scale(1.25) rotate(8deg); } 100% { transform: scale(1) rotate(0); } }
          @keyframes srt-trofeu-balanca { 0%, 100% { transform: translateY(0) rotate(-7deg); } 50% { transform: translateY(-8px) rotate(7deg); } }
          @keyframes srt-raios { to { transform: rotate(360deg); } }
          @keyframes srt-brilho { 0%, 100% { box-shadow: 0 0 30px rgba(250,204,21,.55); } 50% { box-shadow: 0 0 70px rgba(250,204,21,.95); } }
          @keyframes srt-nome { 0% { transform: scale(.6); opacity: 0; } 70% { transform: scale(1.08); opacity: 1; } 100% { transform: scale(1); } }
          @keyframes srt-faixa { 0%, 100% { box-shadow: 0 0 24px rgba(250,204,21,.55); transform: scale(1); } 50% { box-shadow: 0 0 46px rgba(250,204,21,1); transform: scale(1.03); } }
        `}</style>

        <button
          type="button"
          onClick={alternarMudo}
          aria-pressed={mudo}
          aria-label={mudo ? 'Ligar o som' : 'Desligar o som'}
          title={mudo ? 'Ligar o som' : 'Desligar o som'}
          className="absolute left-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full text-zinc-300 hover:bg-zinc-800 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400"
          data-testid="mudo"
        >
          {mudo ? <VolumeX className="h-5 w-5" aria-hidden="true" /> : <Volume2 className="h-5 w-5" aria-hidden="true" />}
        </button>

        <div className="px-14 pt-6 text-center">
          <DialogTitle className="text-lg font-bold text-white">{titulo}</DialogTitle>
          <DialogDescription className="text-sm text-zinc-400">{tituloEvento}</DialogDescription>
        </div>

        {fase !== 'resultado' ? (
          <div className="px-5 pb-6 pt-4">
            <div
              className="relative mx-auto overflow-hidden rounded-xl bg-zinc-100"
              style={{ height: LINHA * VISIVEIS }}
              data-testid="roleta"
              data-fase={fase}
              aria-hidden="true"
            >
              <div ref={fitaRef} className="will-change-transform">
                {Array.from({ length: LINHAS_NA_TELA }, (_, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-center px-12 text-center text-xl font-bold text-zinc-900 sm:text-2xl"
                    style={{ height: LINHA }}
                  >
                    <span ref={(el) => { linhasRef.current[i] = el; }} className="truncate" />
                  </div>
                ))}
              </div>
              {/* degradê escuro em cima e embaixo */}
              <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-zinc-950 via-zinc-950/70 to-transparent" style={{ height: LINHA * 1.7 }} />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-zinc-950 via-zinc-950/70 to-transparent" style={{ height: LINHA * 1.7 }} />
              {/* faixa central amarela com setas */}
              <div
                className="pointer-events-none absolute inset-x-2 rounded-lg border-4 border-yellow-400 shadow-[0_0_24px_rgba(250,204,21,0.55)]"
                style={{ top: LINHA * MEIO, height: LINHA, animation: parou ? 'srt-faixa .5s ease-in-out infinite' : undefined }}
              />
              <div
                className="pointer-events-none absolute left-0 h-0 w-0 border-y-[14px] border-l-[20px] border-y-transparent border-l-yellow-400"
                style={{ top: LINHA * MEIO + LINHA / 2 - 14 }}
              />
              <div
                className="pointer-events-none absolute right-0 h-0 w-0 border-y-[14px] border-r-[20px] border-y-transparent border-r-yellow-400"
                style={{ top: LINHA * MEIO + LINHA / 2 - 14 }}
              />
            </div>
            <p className="mt-3 text-center text-sm text-zinc-400" role="status">
              {participantes.length} {participantes.length === 1 ? 'participante' : 'participantes'}
            </p>
            {fase === 'espera' && (
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-center">
                <Button ref={iniciarRef} onClick={iniciar} disabled={sorteando || participantes.length === 0} size="lg" className="bg-yellow-400 font-bold text-zinc-950 hover:bg-yellow-300">
                  {sorteando ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Sorteando…</> : <><Trophy className="mr-2 h-4 w-4" />Iniciar sorteio</>}
                </Button>
                <Button variant="outline" size="lg" onClick={onClose} disabled={sorteando} className="border-zinc-700 bg-transparent text-white hover:bg-zinc-800 hover:text-white">
                  Fechar
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="px-5 pb-6 pt-4 text-center" role="status" aria-live="polite">
            <div className="relative mx-auto h-28 w-28">
              <div
                className="absolute -inset-6 rounded-full opacity-60"
                style={{
                  background: 'repeating-conic-gradient(from 0deg, rgba(250,204,21,.55) 0deg 12deg, transparent 12deg 30deg)',
                  WebkitMaskImage: 'radial-gradient(circle, #000 35%, transparent 70%)', maskImage: 'radial-gradient(circle, #000 35%, transparent 70%)',
                  animation: 'srt-raios 9s linear infinite',
                }}
                aria-hidden="true"
              />
              <div
                className="relative flex h-28 w-28 items-center justify-center rounded-full bg-gradient-to-b from-yellow-300 to-amber-600"
                style={{ animation: 'srt-trofeu-entra .7s cubic-bezier(.2,1.4,.4,1) both, srt-brilho 1.6s ease-in-out .7s infinite' }}
                data-testid="trofeu"
              >
                <Trophy className="h-14 w-14 text-amber-950" style={{ animation: 'srt-trofeu-balanca 1.1s ease-in-out .7s infinite' }} aria-hidden="true" />
              </div>
            </div>
            <p className="mt-5 text-2xl font-extrabold text-yellow-400">Parabéns!</p>
            <p
              className="mt-2 break-all text-3xl font-black leading-tight text-white sm:text-5xl"
              style={{ animation: 'srt-nome .6s ease-out .15s both' }}
              data-testid="ganhador"
            >
              {texto}
            </p>
            {ganhador?.name && !mascarar && <p className="mt-2 text-base text-zinc-300">{ganhador.name}</p>}
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
              <Button onClick={onNovoSorteio} className="bg-yellow-400 text-zinc-950 hover:bg-yellow-300">Novo sorteio</Button>
              <Button variant="outline" onClick={onClose} className="border-zinc-700 bg-transparent text-white hover:bg-zinc-800 hover:text-white">
                Fechar
              </Button>
            </div>
          </div>
        )}
        {/* preso ao body (a janela tem transform) e acima de tudo, para os confetes cobrirem a tela inteira */}
        {open && createPortal(
          <canvas
            ref={canvasRef}
            data-testid="confetes"
            aria-hidden="true"
            style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', zIndex: 2147483000, pointerEvents: 'none' }}
          />,
          document.body,
        )}
      </DialogContent>
    </Dialog>
  );
}
