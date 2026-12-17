// Regras puras do sorteio de eventos (Live > Sorteios). Sem acesso a banco nem a tela:
// quem escolhe o ganhador é o servidor (função SQL sorteio_evento_sortear).

export type TipoEvento = 'live' | 'bazar';

export interface Participante {
  chave: string;
  phone: string | null;
  instagram: string | null;
  tiktok: string | null;
  name: string | null;
  order_ids: number[];
  payment_status: string;
}

const NOMES_EVENTO: Record<string, string> = {
  BAZAR: 'Bazar',
  LIVE: 'Live',
  INSTAGRAM_LIVE: 'Live do Instagram',
  INSTAGRAM_LIVE_MANYCHAT: 'Live do Instagram (ManyChat)',
  TIKTOK_LIVE: 'Live do TikTok',
  INSTAGRAM_COMMENT: 'Comentários do Instagram',
};

export const EVENTOS_CONHECIDOS = Object.keys(NOMES_EVENTO);

export function nomeEvento(eventType: string): string {
  return NOMES_EVENTO[eventType] || eventType;
}

export function tipoDoEvento(eventType: string): TipoEvento {
  return eventType === 'BAZAR' ? 'bazar' : 'live';
}

function soDigitos(v: string | null | undefined): string {
  return (v || '').replace(/\D/g, '');
}

/** Telefone completo para o administrativo: (31) 99999-1234. */
export function telefoneCompleto(phone: string | null | undefined): string {
  let d = soDigitos(phone);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length < 10) return d;
  const ddd = d.slice(0, 2);
  const n = d.slice(2);
  return `(${ddd}) ${n.slice(0, n.length - 4)}-${n.slice(-4)}`;
}

/** Telefone para transmissão pública: só DDD e os 4 últimos dígitos aparecem. */
export function telefoneMascarado(phone: string | null | undefined): string {
  let d = soDigitos(phone);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length < 8) return d ? '****' : '';
  const ddd = d.length >= 10 ? `(${d.slice(0, 2)}) ` : '';
  return `${ddd}*****-${d.slice(-4)}`;
}

type Identificavel = Pick<Participante, 'phone' | 'instagram' | 'tiktok'> & Partial<Pick<Participante, 'name'>>;

/** Nome curto para transmissão: "MARIA DA SILVA" vira "Maria S.". Sem letras (ex.: só telefone), devolve vazio. */
export function nomeCurto(name: string | null | undefined): string {
  const partes = String(name ?? '').trim().split(/\s+/).filter((x) => /^\p{L}/u.test(x));
  if (!partes.length) return '';
  const primeiro = partes[0].charAt(0).toLocaleUpperCase('pt-BR') + partes[0].slice(1).toLocaleLowerCase('pt-BR');
  return partes.length > 1 ? `${primeiro} ${partes[partes.length - 1].charAt(0).toLocaleUpperCase('pt-BR')}.` : primeiro;
}

/**
 * O que aparece na roleta e no resultado.
 * Live: @ do Instagram; sem ele, o @ do TikTok, depois o nome curto; telefone só se não houver nada disso.
 * Bazar: telefone (o @ só entra quando o pedido não tem telefone).
 */
export function identificacao(p: Identificavel, tipo: TipoEvento, mascarar: boolean): string {
  const tel = p.phone ? (mascarar ? telefoneMascarado(p.phone) : telefoneCompleto(p.phone)) : '';
  const ig = p.instagram ? `@${p.instagram.replace(/^@+/, '')}` : '';
  const tk = p.tiktok ? `@${p.tiktok.replace(/^@+/, '')}` : '';
  if (tipo === 'live') return ig || tk || nomeCurto(p.name) || tel || '—';
  return tel || ig || tk || '—';
}

/** Antes de iniciar, os nomes sobem devagar para dar tempo de ler: 1 nome por segundo. */
export const LINHAS_POR_SEGUNDO_ESPERA = 1;
/** O giro do sorteio dura cerca de 4 segundos (era 12; ficou 3x mais rápido). */
export const DURACAO_GIRO_MS = 4000;
/** Quantos nomes passam durante o giro, até parar no ganhador. */
export const LINHAS_DO_GIRO = 70;
/** Parte do giro (de 0 a 1) gasta acelerando; o resto é desaceleração. */
const FRACAO_ACELERANDO = 0.12;

/** Linha em que a roleta vai parar, a partir de onde ela está agora (sempre uma linha inteira à frente). */
export function linhaDeParada(posicaoAtual: number): number {
  return Math.ceil(posicaoAtual) + LINHAS_DO_GIRO;
}

/**
 * Quem aparece em cada linha da roleta: participantes reais em ciclo.
 * Depois do sorteio, a linha de parada mostra o ganhador que o servidor escolheu.
 */
export function participanteDaLinha<T>(base: T[], linha: number, linhaGanhador: number | null, ganhador: T | null): T | null {
  if (ganhador && linhaGanhador !== null && linha === linhaGanhador) return ganhador;
  if (!base.length) return ganhador;
  return base[((linha % base.length) + base.length) % base.length];
}

/**
 * Quanto do giro já andou (0 a 1) no instante t (0 a 1): acelera no começo e depois
 * desacelera aos poucos até parar. Em t = 1 devolve exatamente 1 (a linha do ganhador).
 */
export function progressoGiro(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  if (x >= 1) return 1;
  const a = FRACAO_ACELERANDO;
  const total = a / 2 + (1 - a) / 3;
  if (x < a) {
    const u = x / a;
    return (a * (u ** 3 - u ** 4 / 2)) / total;
  }
  const u = (x - a) / (1 - a);
  return (a / 2 + ((1 - a) * (1 - (1 - u) ** 3)) / 3) / total;
}

export function nomeStatusPagamento(status: string): string {
  if (status === 'pago') return 'Pago';
  if (status === 'parcial') return 'Pago em parte';
  return 'Não pago';
}
