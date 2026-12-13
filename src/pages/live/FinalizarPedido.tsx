// Tela "Finalizar pedido" no visual da Loja da Live (endereço, itens, frete, cupom, resumo e pagamento).
// Passo 1 da unificação dos checkouts: a Loja da Live usa esta tela; depois o checkout do sistema
// (/t/:slug/checkout) passa a usar a mesma, e a Live tem que continuar pixel a pixel igual
// (tests/visual/loja-da-live.mjs). Esta parte só desenha: contas, carrinho e pagamento ficam com quem a usa.
// Precisa estar dentro de um elemento .ls-root (estilos em live-shop.css).
import type { ReactNode } from 'react';
import { brl, formatCep, formatPhone } from '@/lib/live-shop';

/** Ícone de seta "voltar" do cabeçalho. */
const BackIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 5l-7 7 7 7" />
  </svg>
);

/** Endereço de entrega da cliente mostrado no topo da tela. */
export interface EnderecoCliente {
  name: string;
  phone: string;
  street: string;
  number: string;
  complement?: string | null;
  neighborhood: string;
  city: string;
  state: string;
  cep: string;
}

/** Uma opção de frete já cotada (id, serviço, transportadora, prazo e preço). */
export interface OpcaoFrete {
  id: string;
  name: string;
  company: string;
  delivery_time: string;
  price: number;
}

/** Uma linha do resumo. `neg` = valor de desconto (vermelho com "- "); `sb` = linha secundária (menor). */
export interface LinhaResumo {
  chave: string;
  rotulo: ReactNode;
  valor: ReactNode;
  neg?: boolean;
  sb?: boolean;
}

/** Forma escolhida ao tocar no botão de pagamento: Pix, cartão ou pagar na retirada. */
export type MetodoFinalizar = 'pix' | 'card' | 'pay_on_pickup';

/** Tudo o que a tela precisa receber pronto (valores já calculados por quem a usa) e os avisos de clique (on...). */
export interface FinalizarPedidoProps {
  onVoltar: () => void;
  /** aviso acima do endereço (ex.: peças reservadas por mm:ss) */
  aviso?: ReactNode;
  endereco: EnderecoCliente;
  onAtualizarEndereco: () => void;
  onNaoSouEu?: (() => void) | null;
  nomeLoja?: string;
  nota: string;
  onNota: () => void;
  /** linhas dos produtos (e presente, se houver) */
  itens: ReactNode;
  freteCarregando: boolean;
  opcoesFrete: OpcaoFrete[];
  freteAviso?: string | null;
  freteEscolhido: string | null;
  onEscolherFrete: (id: string) => void;
  cupom: ReactNode;
  /** linhas do resumo entre o "Subtotal do produto" e o "Frete" */
  subtotal: number;
  linhasResumo: LinhaResumo[];
  freteTexto: string;
  total: number;
  pix: { ativo: boolean; percentual: number; total: number };
  cartao: { ativo: boolean; total: number; info: ReactNode };
  economia: number;
  retirada: { disponivel: boolean; marcada: boolean; onMarcar: (v: boolean) => void; ativa: boolean };
  ocupado: boolean;
  podePagar: boolean;
  onPagar: (metodo: MetodoFinalizar) => void;
}

/** Desenha a tela de finalizar pedido. Não calcula nada: só mostra os valores recebidos e chama os on... ao clicar. */
export default function FinalizarPedido(p: FinalizarPedidoProps) {
  const { endereco: c } = p;
  return (
    <>
      {/* Cabeçalho com botão Voltar */}
      <div className="hdr">
        <button onClick={p.onVoltar} aria-label="Voltar" type="button"><BackIcon /></button>
        <div className="c">Finalizar pedido</div>
        <span />
      </div>
      <div className="full nofix">
        {p.aviso}
        {/* Endereço de entrega (Atualizar / Não sou eu) */}
        <div className="sec">
          <div className="addr-top">
            <div>
              <h3 style={{ marginBottom: 6 }}>Endereço de entrega</h3>
              <div className="addr">
                <b>{c.name}</b> · {formatPhone(c.phone)}<br />
                {c.street}, {c.number}{c.complement ? ` · ${c.complement}` : ''} · {c.neighborhood}<br />
                <small>{c.city} - {c.state} · {formatCep(c.cep)}</small>
              </div>
            </div>
            <div style={{ display: 'grid', gap: 6, justifyItems: 'end' }}>
              <button className="link" onClick={p.onAtualizarEndereco} type="button">Atualizar</button>
              {p.onNaoSouEu && <button className="link" style={{ color: 'var(--muted)', fontSize: 12 }} onClick={p.onNaoSouEu} type="button">Não sou eu</button>}
            </div>
          </div>
        </div>

        {/* Loja, nota do pedido e itens */}
        <div className="sec">
          <div className="addr-top">
            <div className="store">{p.nomeLoja}</div>
            <button className="link" style={{ color: 'var(--muted)' }} onClick={p.onNota} type="button">{p.nota ? 'Editar nota' : 'Adicionar nota'} ›</button>
          </div>
          {p.nota && <div className="note" style={{ marginTop: 6 }}>Nota: {p.nota}</div>}
          {p.itens}
        </div>

        {/* Opções de frete */}
        <div className="sec">
          <h3>Frete</h3>
          {p.freteCarregando && <p className="note">Calculando frete…</p>}
          {!p.freteCarregando && p.opcoesFrete.length === 0 && <p className="note">Nenhuma opção de frete disponível para este CEP. Fale com a loja.</p>}
          {p.freteAviso && <p className="note" style={{ marginBottom: 8 }}>{p.freteAviso}</p>}
          {p.opcoesFrete.map((o) => (
            <button className="opt" key={o.id} role="radio" aria-checked={p.freteEscolhido === o.id} onClick={() => p.onEscolherFrete(o.id)} type="button">
              <span className="dot" />
              <span className="t"><b>{o.name}</b><small>{o.company} · {o.delivery_time}</small></span>
              <span className={'r ' + (o.price === 0 ? 'free' : '')}>{o.price === 0 ? 'Grátis' : brl(o.price)}</span>
            </button>
          ))}
        </div>

        {/* Cupom (componente vindo de quem usa a tela) */}
        <div className="sec">
          {p.cupom}
        </div>

        {/* Resumo: subtotal, descontos, frete, total e valor no Pix */}
        <div className="sec">
          <h3>Resumo do pedido</h3>
          <div className="sum">
            <div className="r"><span>Subtotal do produto</span><span>{brl(p.subtotal)}</span></div>
            {p.linhasResumo.map((l) => (
              <div key={l.chave} className={l.sb ? 'r sb' : 'r'}><span>{l.rotulo}</span>{l.neg ? <span className="neg">{l.valor}</span> : <span>{l.valor}</span>}</div>
            ))}
            <div className="r"><span>Frete</span><span>{p.freteTexto}</span></div>
            <div className="r tot"><span>Total</span><span>{brl(p.total)}</span></div>
            {p.pix.ativo && p.pix.percentual > 0 && <div className="r sb"><span>Pagando no Pix: {p.pix.percentual}% de desconto</span><span className="neg">{brl(p.pix.total)}</span></div>}
          </div>
        </div>
      </div>
      {/* No checkout a barra de pagamento fica no FINAL da página (não fixa), para não cobrir frete e resumo */}
      <div className="foot flow"><div className="in">
        {p.economia > 0 && <div className="save">Você está economizando {brl(p.economia)} neste pedido</div>}
        {/* Opção "Pagar na Retirada" (quando a loja permite) */}
        {p.retirada.disponivel && (
          <label
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', marginBottom: 8, borderRadius: 12, cursor: 'pointer', background: '#fef9c3', border: `2px solid ${p.retirada.ativa ? '#eab308' : '#fde68a'}` }}
          >
            <input type="checkbox" checked={p.retirada.marcada} onChange={(e) => p.retirada.onMarcar(e.target.checked)} style={{ width: 18, height: 18 }} aria-label="Pagar na retirada" />
            <span style={{ display: 'flex', flexDirection: 'column' }}>
              <b style={{ fontSize: 15 }}>Pagar na Retirada</b>
              <small style={{ color: 'var(--muted)' }}>Você paga na loja na hora de retirar o pedido.</small>
            </span>
          </label>
        )}
        {p.retirada.ativa && (
          <button className="cta block" onClick={() => p.onPagar('pay_on_pickup')} disabled={p.ocupado || !p.podePagar} type="button">
            {p.ocupado ? 'Confirmando o pedido…' : 'Confirmar pedido (pagar na retirada)'}
          </button>
        )}
        {/* Um toque na forma de pagamento já cria o pedido e abre a página de pagamento (sem botão "Fazer pedido") */}
        {!p.retirada.ativa && p.pix.ativo && (
          <button className="cta block" onClick={() => p.onPagar('pix')} disabled={p.ocupado || !p.podePagar} type="button">
            {p.ocupado ? 'Abrindo o pagamento…' : `Pagar com Pix · ${brl(p.pix.total)}${p.pix.percentual > 0 ? ` (${p.pix.percentual}% off)` : ''}`}
          </button>
        )}
        {!p.retirada.ativa && p.cartao.ativo && (
          <button className={p.pix.ativo ? 'cta block alt' : 'cta block'} style={p.pix.ativo ? { marginTop: 8, background: 'transparent', color: 'var(--accent)', border: '1.5px solid var(--accent)' } : undefined} onClick={() => p.onPagar('card')} disabled={p.ocupado || !p.podePagar} type="button">
            {p.ocupado ? 'Abrindo o pagamento…' : `Pagar com cartão · ${brl(p.cartao.total)}`}
          </button>
        )}
        {!p.retirada.ativa && p.cartao.ativo && <div className="note" style={{ textAlign: 'center', marginTop: 6 }}>{p.cartao.info}</div>}
      </div></div>
    </>
  );
}
