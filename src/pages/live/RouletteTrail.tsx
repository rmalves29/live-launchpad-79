// Roleta da Loja da Live: trilha de progresso (modo "a cada R$ X") ou aviso do giro por compra.
// Só mostra; quem decide os giros de verdade é o servidor, no pagamento.
import { brl } from '@/lib/live-shop';
import { trailMilestones, type RouletteSettings } from '@/lib/live-roulette';

/** cfg = regras da roleta da loja; base = valor da compra até agora; spins = giros já garantidos; compact = versão menor. */
type Props = { cfg: RouletteSettings; base: number; spins: number; compact?: boolean };

/** Mostra a frase do topo e, no modo "a cada R$ X", a trilha de metas com quanto falta para o próximo giro. */
export default function RouletteTrail({ cfg, base, spins, compact }: Props) {
  // Metas da trilha (valor → nº de giros) e a próxima ainda não alcançada.
  const marks = trailMilestones(cfg, base);
  const next = marks.find((m) => !m.reached);
  const atMax = cfg.max > 0 && spins >= cfg.max;
  // Frase do topo: giros garantidos, ou a regra da roleta (por valor ou por compra).
  const headline = spins > 0
    ? `${spins} ${spins > 1 ? 'rodadas garantidas' : 'rodada garantida'} na roleta!${atMax ? ' Você chegou no máximo.' : ''}`
    : cfg.mode === 'per_value'
      ? `A cada ${brl(cfg.step)} em compras, 1 giro na roleta`
      : 'Comprou, girou: cada compra vale 1 giro na roleta';
  return (
    <div className={`rtrail${compact ? ' compact' : ''}`} role="status" aria-live="polite">
      <div className="rt-head">
        <span aria-hidden="true">🎡</span>
        <b>{headline}</b>
      </div>
      {marks.length > 0 && (
        <>
          {/* Trilha de metas (cada bolinha = uma meta de giros) */}
          <ol className="rt-track" aria-label="Metas da roleta">
            {marks.map((m) => (
              <li key={m.spins} className={m.reached ? 'on' : ''}>
                <span className="dot" aria-hidden="true">{m.reached ? '✓' : ''}</span>
                <span className="lb">{m.spins} {m.spins > 1 ? 'giros' : 'giro'}</span>
                <span className="vl">{brl(m.value)}</span>
              </li>
            ))}
          </ol>
          {next && !atMax && <p className="rt-next">Faltam <b>{brl(Math.max(0, next.value - base))}</b> para {next.spins} {next.spins > 1 ? 'giros' : 'giro'}</p>}
        </>
      )}
    </div>
  );
}
