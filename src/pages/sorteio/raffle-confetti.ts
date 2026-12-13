// Chuva de confetes do sorteio. Não depende do React nem da janela do sorteio:
// cria o próprio canvas direto no <body>, por cima de tudo, e some sozinha ao terminar.
// Por isso funciona igual em todo sorteio, inclusive nos repetidos.
// Quem usa: a janela do sorteio de eventos (EventRaffleModal), no instante em que o ganhador é revelado.

// Configuração da chuva: cores das peças, tempos e limite de peças na tela
const CORES = ['#facc15', '#f97316', '#ef4444', '#ec4899', '#a855f7', '#6366f1', '#38bdf8', '#14b8a6', '#22c55e', '#ffffff'];
const TEMPO_CHUVA_MS = 4200; // enquanto novas peças nascem
const TEMPO_SUMINDO_MS = 800; // depois a tela inteira esmaece
const MAX_PECAS = 1100;

/** Tipo de peça do confete e os dados de cada peça (posição, velocidade, tamanho, giro, cor e balanço). */
type Forma = 0 | 1 | 2; // retângulo, círculo, serpentina
interface Peca { x: number; y: number; vx: number; vy: number; t: number; giro: number; vgiro: number; vira: number; vvira: number; cor: string; forma: Forma; balanco: number }

/** Solta os confetes pela tela toda por cerca de 5 segundos. Devolve a função que para e limpa na hora. */
export function soltarConfetes(): () => void {
  if (typeof document === 'undefined' || !document.body) return () => {};
  // Cria o canvas fixo por cima da página inteira, sem bloquear cliques
  const cv = document.createElement('canvas');
  cv.setAttribute('data-testid', 'confetes');
  cv.setAttribute('aria-hidden', 'true');
  cv.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;width:100vw;height:100vh;margin:0;padding:0;border:0;'
    + 'display:block;max-width:none;max-height:none;background:transparent;opacity:1;visibility:visible;'
    + 'pointer-events:none;z-index:2147483647;';
  const ctx = cv.getContext('2d');
  if (!ctx) return () => {};
  document.body.appendChild(cv);

  // Ajusta o tamanho do canvas à janela (e à densidade de pixels da tela); refaz quando a janela muda
  let w = 0, h = 0;
  const ajustar = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    w = Math.max(1, window.innerWidth || document.documentElement.clientWidth);
    h = Math.max(1, window.innerHeight || document.documentElement.clientHeight);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  ajustar();
  window.addEventListener('resize', ajustar);

  /** Sorteia um número entre min e max. */
  const sorte = (min: number, max: number) => min + Math.random() * (max - min);
  const pecas: Peca[] = [];
  /** Cria uma peça nova na posição/velocidade dadas, respeitando o limite máximo de peças. */
  const nova = (x: number, y: number, vx: number, vy: number) => {
    if (pecas.length >= MAX_PECAS) return;
    pecas.push({
      x, y, vx, vy, t: sorte(9, 18), giro: sorte(0, Math.PI * 2), vgiro: sorte(-0.25, 0.25), vira: sorte(0, Math.PI * 2), vvira: sorte(0.08, 0.22),
      cor: CORES[Math.floor(Math.random() * CORES.length)], forma: (Math.random() < 0.6 ? 0 : Math.random() < 0.5 ? 1 : 2) as Forma, balanco: sorte(0, Math.PI * 2),
    });
  };
  // Estouro inicial: a tela já começa cheia, de cima a baixo, e dois canhões sobem dos cantos.
  const base = Math.round(Math.min(260, Math.max(110, w / 5)));
  for (let i = 0; i < base; i++) nova(sorte(0, w), sorte(-h * 0.1, h * 0.75), sorte(-2, 2), sorte(2, 6));
  for (const lado of [0, 1]) {
    for (let i = 0; i < 90; i++) {
      const ang = (lado === 0 ? -Math.PI / 3 : (-2 * Math.PI) / 3) + sorte(-0.5, 0.5);
      const forca = sorte(0.5, 1.15) * Math.max(16, Math.sqrt(h));
      nova(lado === 0 ? 0 : w, h, Math.cos(ang) * forca, Math.sin(ang) * forca);
    }
  }
  const porSegundo = Math.min(260, Math.max(90, w / 5)); // chuva contínua, proporcional à largura

  // Controle da animação: hora de início, último quadro, peças "devidas" e identificador do quadro
  const inicio = performance.now();
  let antes = inicio;
  let devendo = 0;
  let raf = 0;
  let parado = false;

  /** Para a animação na hora: cancela o próximo quadro e remove o canvas da página. */
  const parar = () => {
    if (parado) return;
    parado = true;
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', ajustar);
    cv.remove();
  };

  /** Desenha um quadro: cria peças novas durante a chuva, move cada peça e desenha; esmaece no fim. */
  const quadro = (agoraRaf: number) => {
    const agora = Math.max(agoraRaf, antes);
    const dt = Math.min(64, agora - antes);
    antes = agora;
    const k = dt / 16.67;
    const idade = agora - inicio;
    if (idade >= TEMPO_CHUVA_MS + TEMPO_SUMINDO_MS) { parar(); return; }
    // Durante a chuva, cria novas peças no topo na proporção do tempo passado
    if (idade < TEMPO_CHUVA_MS) {
      devendo += (porSegundo * dt) / 1000;
      while (devendo >= 1) { devendo -= 1; nova(sorte(-20, w + 20), -20, sorte(-1.5, 1.5), sorte(2.5, 6.5)); }
    }
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = idade < TEMPO_CHUVA_MS ? 1 : Math.max(0, 1 - (idade - TEMPO_CHUVA_MS) / TEMPO_SUMINDO_MS);
    // Move cada peça (gravidade, atrito, balanço) e apaga as que saíram por baixo da tela
    for (let i = pecas.length - 1; i >= 0; i--) {
      const p = pecas[i];
      p.vy = Math.min(p.vy + 0.16 * k, 9); // gravidade com velocidade limite: cai como papel
      p.vx *= 1 - 0.02 * k;
      p.balanco += 0.08 * k;
      p.x += (p.vx + Math.sin(p.balanco) * 1.2) * k;
      p.y += p.vy * k;
      p.giro += p.vgiro * k;
      p.vira += p.vvira * k;
      if (p.y > h + 30) { pecas.splice(i, 1); continue; }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.giro);
      ctx.fillStyle = p.cor;
      const achatado = 0.35 + 0.65 * Math.abs(Math.cos(p.vira)); // gira no ar sem nunca sumir de lado
      // Desenha a peça conforme a forma: retângulo, círculo ou serpentina
      if (p.forma === 0) ctx.fillRect(-p.t / 2, (-p.t * 0.6 * achatado) / 2, p.t, p.t * 0.6 * achatado);
      else if (p.forma === 1) { ctx.beginPath(); ctx.ellipse(0, 0, p.t * 0.42, p.t * 0.42 * achatado, 0, 0, Math.PI * 2); ctx.fill(); }
      else ctx.fillRect(-p.t * 0.9, -p.t * 0.14, p.t * 1.8, p.t * 0.28);
      ctx.restore();
    }
    raf = requestAnimationFrame(quadro);
  };
  raf = requestAnimationFrame(quadro);
  return parar;
}
