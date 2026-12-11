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

type Identificavel = Pick<Participante, 'phone' | 'instagram' | 'tiktok'>;

/**
 * O que aparece na roleta e no resultado.
 * Live: @ do Instagram; sem ele, o telefone (ou o @ do TikTok quando não há telefone).
 * Bazar: telefone (o @ só entra quando o pedido não tem telefone).
 */
export function identificacao(p: Identificavel, tipo: TipoEvento, mascarar: boolean): string {
  const tel = p.phone ? (mascarar ? telefoneMascarado(p.phone) : telefoneCompleto(p.phone)) : '';
  const ig = p.instagram ? `@${p.instagram.replace(/^@+/, '')}` : '';
  const tk = p.tiktok ? `@${p.tiktok.replace(/^@+/, '')}` : '';
  if (tipo === 'live') return ig || tel || tk || '—';
  return tel || ig || tk || '—';
}

/** Linha onde a roleta para (o ganhador fica exatamente nela). */
export const LINHA_GANHADOR = 48;
const LINHAS_DEPOIS = 4;

/**
 * Monta a fita de nomes que rola: participantes reais repetidos em ciclo, com o ganhador na LINHA_GANHADOR.
 * `ordem` permite embaralhar por fora (o teste passa a identidade).
 */
export function montarFita<T extends { chave: string }>(participantes: T[], ganhador: T, ordem: (lista: T[]) => T[] = (l) => l): T[] {
  const base = ordem(participantes.length ? participantes : [ganhador]);
  const fita: T[] = [];
  for (let i = 0; i < LINHA_GANHADOR + LINHAS_DEPOIS + 1; i++) fita.push(base[i % base.length]);
  fita[LINHA_GANHADOR] = ganhador;
  return fita;
}

/** Duração do giro, sempre entre 5 e 8 segundos. */
export function duracaoGiroMs(sorteio01: number): number {
  const r = Math.min(1, Math.max(0, sorteio01));
  return Math.round(5000 + r * 3000);
}

/** Desaceleração: começa rápido e vai parando. t de 0 a 1. */
export function desacelerar(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - x, 4);
}

/** Deslocamento da fita (em px) no instante t; em t = 1 é exatamente a linha do ganhador. */
export function deslocamentoFita(t: number, alturaLinha: number): number {
  return desacelerar(t) * LINHA_GANHADOR * alturaLinha;
}

export function nomeStatusPagamento(status: string): string {
  if (status === 'pago') return 'Pago';
  if (status === 'parcial') return 'Pago em parte';
  return 'Não pago';
}
