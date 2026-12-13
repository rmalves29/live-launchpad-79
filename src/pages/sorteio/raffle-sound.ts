// Sons do sorteio de eventos, feitos na hora com Web Audio (sem arquivos de áudio).
// O áudio só é criado depois de um clique da usuária, como os navegadores exigem.
// Quem usa: a janela do sorteio de eventos (EventRaffleModal), para o tique do giro, o suspense e a fanfarra do ganhador.

/** Controles de som devolvidos ao sorteio: tique, suspense, fanfarra, mudo e fechar. */
export interface SomSorteio {
  /** Tique curto a cada troca de nome no giro. */
  tick(): void;
  /** Tensão crescente nos segundos finais do giro. */
  suspense(segundos: number): void;
  /** Música de vitória quando a ganhadora aparece. */
  fanfarra(): void;
  /** Liga/desliga o som sem parar o que está tocando. */
  mudo(valor: boolean): void;
  /** Encerra o áudio de vez. */
  fechar(): void;
}

/**
 * Cria o "aparelho de som" do sorteio. Recebe se deve começar mudo.
 * Devolve os controles, ou nulo se o navegador não tiver Web Audio.
 */
export function criarSomSorteio(comecarMudo: boolean): SomSorteio | null {
  const Ctx: typeof AudioContext | undefined = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) return null;
  let ctx: AudioContext;
  try { ctx = new Ctx(); } catch { return null; }
  void ctx.resume().catch(() => {});

  // Saída geral (volume/mudo) passando por um limitador para não estourar o som
  const saida = ctx.createGain();
  saida.gain.value = comecarMudo ? 0 : 1;
  const limitador = ctx.createDynamicsCompressor();
  saida.connect(limitador).connect(ctx.destination);

  let ultimoTick = 0;
  let fechado = false;

  /** Toca uma nota (frequência, início, duração e volume) com dois osciladores levemente desafinados. */
  const nota = (freq: number, inicio: number, dur: number, volume: number) => {
    const filtro = ctx.createBiquadFilter();
    filtro.type = 'lowpass';
    filtro.frequency.value = 2400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, inicio);
    g.gain.exponentialRampToValueAtTime(volume, inicio + 0.025);
    g.gain.setValueAtTime(volume, inicio + Math.max(0.03, dur - 0.08));
    g.gain.exponentialRampToValueAtTime(0.0001, inicio + dur);
    filtro.connect(g).connect(saida);
    for (const desafino of [-6, 6]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      o.detune.value = desafino;
      o.connect(filtro);
      o.start(inicio);
      o.stop(inicio + dur + 0.05);
    }
  };

  return {
    /** Tique: um clique curto e agudo, no máximo um a cada 40 ms. */
    tick() {
      if (fechado) return;
      const t = ctx.currentTime;
      if (t - ultimoTick < 0.04) return; // no pico da velocidade, não vira um zumbido
      ultimoTick = t;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(1500, t);
      o.frequency.exponentialRampToValueAtTime(600, t + 0.04);
      g.gain.setValueAtTime(0.3, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      o.connect(g).connect(saida);
      o.start(t);
      o.stop(t + 0.07);
    },
    /** Suspense: som grave que sobe e treme cada vez mais rápido durante os segundos informados. */
    suspense(segundos: number) {
      if (fechado || segundos <= 0.2) return;
      const t = ctx.currentTime;
      const fim = t + segundos;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(70, t);
      o.frequency.exponentialRampToValueAtTime(150, fim);
      const filtro = ctx.createBiquadFilter();
      filtro.type = 'lowpass';
      filtro.frequency.setValueAtTime(300, t);
      filtro.frequency.exponentialRampToValueAtTime(1400, fim);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, fim - 0.1);
      g.gain.exponentialRampToValueAtTime(0.0001, fim);
      // tremor que vai ficando mais rápido
      const tremor = ctx.createOscillator();
      tremor.frequency.setValueAtTime(5, t);
      tremor.frequency.linearRampToValueAtTime(16, fim);
      const forca = ctx.createGain();
      forca.gain.value = 0.07;
      tremor.connect(forca).connect(g.gain);
      o.connect(filtro).connect(g).connect(saida);
      o.start(t); tremor.start(t);
      o.stop(fim + 0.05); tremor.stop(fim + 0.05);
    },
    /** Fanfarra: arpejo subindo e acorde final com um "prato" de ruído. */
    fanfarra() {
      if (fechado) return;
      const t = ctx.currentTime + 0.02;
      // melodia própria: sobe em arpejo e termina num acorde sustentado
      const SOL4 = 392, DO5 = 523.25, MI5 = 659.25, SOL5 = 783.99, DO6 = 1046.5;
      nota(SOL4, t, 0.13, 0.16);
      nota(DO5, t + 0.14, 0.13, 0.16);
      nota(MI5, t + 0.28, 0.13, 0.16);
      nota(SOL5, t + 0.42, 0.3, 0.17);
      nota(MI5, t + 0.74, 0.12, 0.15);
      nota(SOL5, t + 0.88, 0.12, 0.16);
      for (const f of [DO5, MI5, SOL5, DO6]) nota(f, t + 1.02, 1.5, 0.11);
      nota(130.81, t + 1.02, 1.5, 0.14);
      // prato no acorde final
      const len = Math.floor(ctx.sampleRate * 1.4);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const dados = buf.getChannelData(0);
      for (let i = 0; i < len; i++) dados[i] = Math.random() * 2 - 1;
      const ruido = ctx.createBufferSource();
      ruido.buffer = buf;
      const agudo = ctx.createBiquadFilter();
      agudo.type = 'highpass';
      agudo.frequency.value = 5000;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.22, t + 1.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      ruido.connect(agudo).connect(g).connect(saida);
      ruido.start(t + 1.02);
    },
    /** Mudo: sobe ou baixa o volume geral suavemente. */
    mudo(valor: boolean) {
      if (fechado) return;
      saida.gain.setTargetAtTime(valor ? 0 : 1, ctx.currentTime, 0.015);
    },
    /** Fechar: encerra o áudio (só uma vez). */
    fechar() {
      if (fechado) return;
      fechado = true;
      void ctx.close().catch(() => {});
    },
  };
}
