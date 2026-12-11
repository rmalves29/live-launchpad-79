import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Trophy, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  type Participante, type TipoEvento, identificacao, montarFita, deslocamentoFita, duracaoGiroMs, LINHA_GANHADOR,
} from '@/lib/sorteio-evento';

const LINHA = 64; // altura de cada nome, em px
const VISIVEIS = 5; // linhas que aparecem na janela (a do meio é a do ganhador)
const CONFETES = ['#facc15', '#f59e0b', '#fde68a', '#f43f5e', '#22c55e', '#38bdf8', '#a855f7'];

interface Props {
  open: boolean;
  participantes: Participante[];
  ganhador: Participante | null;
  /** Muda a cada sorteio: reinicia a animação. */
  sorteioId: string | null;
  tipo: TipoEvento;
  mascarar: boolean;
  tituloEvento: string;
  sorteando: boolean;
  onNovoSorteio: () => void;
  onClose: () => void;
}

function movimentoReduzido() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

function embaralhar<T>(lista: T[]): T[] {
  const a = [...lista];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export default function EventRaffleModal({
  open, participantes, ganhador, sorteioId, tipo, mascarar, tituloEvento, sorteando, onNovoSorteio, onClose,
}: Props) {
  const [fase, setFase] = useState<'girando' | 'resultado'>('girando');
  const fitaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // A fita só muda quando chega um sorteio novo (a ordem dos nomes que rolam é só visual).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fita = useMemo(() => (ganhador ? montarFita(participantes, ganhador, embaralhar) : []), [sorteioId]);

  // Giro: rola rápido, desacelera e para exatamente na linha do ganhador.
  useEffect(() => {
    if (!open || !sorteioId || !ganhador) return;
    setFase('girando');
    const dur = movimentoReduzido() ? 600 : duracaoGiroMs(Math.random());
    const inicio = performance.now();
    let raf = 0;
    let fim = 0;
    const passo = (agora: number) => {
      const t = Math.min(1, (agora - inicio) / dur);
      if (fitaRef.current) fitaRef.current.style.transform = `translateY(${-deslocamentoFita(t, LINHA)}px)`;
      if (t < 1) raf = requestAnimationFrame(passo);
      else fim = window.setTimeout(() => setFase('resultado'), 700);
    };
    raf = requestAnimationFrame(passo);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(fim); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sorteioId]);

  // Confetes no resultado.
  useEffect(() => {
    if (!open || fase !== 'resultado' || movimentoReduzido()) return;
    const cv = canvasRef.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    const ajustar = () => { cv.width = window.innerWidth; cv.height = window.innerHeight; };
    ajustar();
    window.addEventListener('resize', ajustar);
    const pecas = Array.from({ length: 180 }, (_, i) => ({
      x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * 0.6,
      vx: (Math.random() - 0.5) * 2, vy: Math.random() * 3 + 2.5, r: Math.random() * 6 + 4,
      c: CONFETES[i % CONFETES.length], a: Math.random() * 6, va: (Math.random() - 0.5) * 0.3,
    }));
    let raf = 0;
    const desenhar = () => {
      ctx.clearRect(0, 0, cv.width, cv.height);
      let vivos = 0;
      for (const p of pecas) {
        p.x += p.vx; p.y += p.vy; p.a += p.va;
        if (p.y < cv.height + 20) vivos++;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.a);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.r / 2, -p.r / 2, p.r, p.r * 0.6);
        ctx.restore();
      }
      if (vivos > 0) raf = requestAnimationFrame(desenhar);
      else ctx.clearRect(0, 0, cv.width, cv.height);
    };
    raf = requestAnimationFrame(desenhar);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', ajustar); };
  }, [open, fase, sorteioId]);

  const girando = fase === 'girando';
  const texto = ganhador ? identificacao(ganhador, tipo, mascarar) : '';

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !girando && !sorteando) onClose(); }}>
      <DialogContent
        className="w-[calc(100vw-1.5rem)] max-w-lg max-h-[92vh] overflow-y-auto border-0 bg-zinc-950 p-0 text-white sm:rounded-2xl [&>button]:text-white"
        onInteractOutside={(e) => { if (girando || sorteando) e.preventDefault(); }}
        onEscapeKeyDown={(e) => { if (girando || sorteando) e.preventDefault(); }}
      >
        <div className="px-5 pt-6 text-center">
          <DialogTitle className="text-lg font-bold text-white">{girando ? 'Sorteando…' : 'Temos um ganhador!'}</DialogTitle>
          <DialogDescription className="text-sm text-zinc-400">{tituloEvento}</DialogDescription>
        </div>

        {girando ? (
          <div className="px-5 pb-6 pt-4">
            <div
              className="relative mx-auto overflow-hidden rounded-xl bg-zinc-100"
              style={{ height: LINHA * VISIVEIS }}
              data-testid="roleta"
              aria-hidden="true"
            >
              <div ref={fitaRef} className="will-change-transform" style={{ paddingTop: LINHA * Math.floor(VISIVEIS / 2) }}>
                {fita.map((p, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-center px-12 text-center text-xl font-bold text-zinc-900 sm:text-2xl"
                    style={{ height: LINHA }}
                    data-ganhador={i === LINHA_GANHADOR ? 'sim' : undefined}
                  >
                    <span className="truncate">{identificacao(p, tipo, mascarar)}</span>
                  </div>
                ))}
              </div>
              {/* degradê escuro em cima e embaixo */}
              <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-zinc-950 via-zinc-950/70 to-transparent" style={{ height: LINHA * 1.7 }} />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-zinc-950 via-zinc-950/70 to-transparent" style={{ height: LINHA * 1.7 }} />
              {/* faixa central amarela com setas */}
              <div
                className="pointer-events-none absolute inset-x-2 rounded-lg border-4 border-yellow-400 shadow-[0_0_24px_rgba(250,204,21,0.55)]"
                style={{ top: LINHA * Math.floor(VISIVEIS / 2), height: LINHA }}
              />
              <div
                className="pointer-events-none absolute left-0 h-0 w-0 border-y-[14px] border-l-[20px] border-y-transparent border-l-yellow-400"
                style={{ top: LINHA * Math.floor(VISIVEIS / 2) + LINHA / 2 - 14 }}
              />
              <div
                className="pointer-events-none absolute right-0 h-0 w-0 border-y-[14px] border-r-[20px] border-y-transparent border-r-yellow-400"
                style={{ top: LINHA * Math.floor(VISIVEIS / 2) + LINHA / 2 - 14 }}
              />
            </div>
            <p className="mt-3 text-center text-sm text-zinc-400" role="status">
              {participantes.length} {participantes.length === 1 ? 'participante' : 'participantes'}
            </p>
          </div>
        ) : (
          <div className="px-5 pb-6 pt-4 text-center" role="status" aria-live="polite">
            <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-b from-yellow-300 to-amber-600 shadow-[0_0_40px_rgba(250,204,21,0.6)] animate-in zoom-in-50 duration-500">
              <Trophy className="h-12 w-12 text-amber-950" aria-hidden="true" />
            </div>
            <p className="mt-4 text-2xl font-extrabold text-yellow-400">Parabéns!</p>
            <p className="mt-2 break-all text-3xl font-black leading-tight text-white sm:text-5xl" data-testid="ganhador">{texto}</p>
            {ganhador?.name && !mascarar && <p className="mt-2 text-base text-zinc-300">{ganhador.name}</p>}
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
              <Button onClick={onNovoSorteio} disabled={sorteando} className="bg-yellow-400 text-zinc-950 hover:bg-yellow-300">
                {sorteando ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Sorteando…</> : 'Novo sorteio'}
              </Button>
              <Button variant="outline" onClick={onClose} disabled={sorteando} className="border-zinc-700 bg-transparent text-white hover:bg-zinc-800 hover:text-white">
                Fechar
              </Button>
            </div>
          </div>
        )}
        {/* fora da janela (que tem transform) para os confetes cobrirem a tela toda */}
        {open && createPortal(
          <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-[60] h-screen w-screen" aria-hidden="true" />,
          document.body,
        )}
      </DialogContent>
    </Dialog>
  );
}
