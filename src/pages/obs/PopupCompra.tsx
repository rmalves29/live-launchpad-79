/**
 * Página do pop-up de compra, aberta DENTRO do OBS como fonte "Navegador".
 * Ela se conecta ao OBS WebSocket local (como o painel do Cartzy) e espera o aviso que o painel manda ao lançar um pedido.
 * Fundo transparente; nada é buscado do banco: tudo vem no aviso.
 * Configuração no endereço, depois do "#": senha, host, port; #demo=1 mostra um card de exemplo para posicionar.
 */
import { useEffect, useRef, useState } from 'react';
import { ObsClient, OBS_EVENTS_GENERAL, obsUrl } from '@/lib/obs-websocket';
import { readOverlayHash, readPurchasePopup, type PurchasePopup } from '@/lib/obs-purchase-popup';

const DEMO: PurchasePopup = {
  kind: 'cartzy_compra', nome: 'Maria D.', local: 'Cascavel/PR', produto: 'Kit Anel Regulável e Brinco Pequeno de Pedraria', imagem: '', segundos: 3600, // fica na tela para posicionar a fonte no OBS
};

export default function PopupCompra() {
  const [current, setCurrent] = useState<PurchasePopup | null>(null);
  const [visible, setVisible] = useState(false);
  const queue = useRef<PurchasePopup[]>([]);
  const busy = useRef(false);

  // fundo transparente para o OBS
  useEffect(() => {
    const prev = [document.documentElement.style.background, document.body.style.background];
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    document.title = 'Cartzy · Pop-up de compra';
    return () => { document.documentElement.style.background = prev[0]; document.body.style.background = prev[1]; };
  }, []);

  useEffect(() => {
    const cfg = readOverlayHash(window.location.hash);
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (fn: () => void, ms: number) => { timers.push(setTimeout(fn, ms)); };
    const reset = () => { timers.forEach(clearTimeout); queue.current = []; busy.current = false; };

    const next = () => {
      const p = queue.current.shift();
      if (!p) { busy.current = false; return; }
      busy.current = true;
      setCurrent(p);
      later(() => setVisible(true), 30);
      later(() => setVisible(false), p.segundos * 1000);
      later(next, p.segundos * 1000 + 600); // espera a saída antes do próximo
    };
    const push = (p: PurchasePopup) => { queue.current.push(p); if (!busy.current) next(); };

    if (cfg.demo) { push(DEMO); return reset; }

    const client = new ObsClient();
    client.onEvent = (type, data) => {
      if (type !== 'CustomEvent') return;
      const p = readPurchasePopup(data);
      if (p) push(p);
    };
    const connect = async () => {
      if (stopped) return;
      try {
        await client.connect(obsUrl(cfg.host, cfg.port), cfg.password, 6000, OBS_EVENTS_GENERAL);
      } catch (e) {
        // nada aparece na live; o motivo fica no console (OBS: Interagir > F12) e tenta de novo sozinho
        console.warn('[Cartzy pop-up] sem conexão com o OBS:', (e as Error).message);
        retry = setTimeout(connect, 5000);
      }
    };
    client.onClose = (reason) => { console.warn('[Cartzy pop-up]', reason); if (!stopped) retry = setTimeout(connect, 3000); };
    void connect();
    return () => { stopped = true; clearTimeout(retry); reset(); client.close(); };
  }, []);

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'transparent', pointerEvents: 'none', fontFamily: "'Inter', system-ui, sans-serif" }}>
      {current && (
        <div
          style={{
            position: 'absolute', left: 24, bottom: 24, width: 420, maxWidth: 'calc(100vw - 48px)',
            display: 'flex', alignItems: 'center', gap: 14, padding: 12,
            background: '#fff', borderRadius: 14, boxShadow: '0 10px 30px rgba(0,0,0,.18)',
            transform: visible ? 'translateX(0)' : 'translateX(-120%)', opacity: visible ? 1 : 0,
            transition: 'transform 450ms cubic-bezier(.2,.8,.2,1), opacity 450ms ease',
          }}
        >
          <div style={{ width: 104, height: 104, flex: '0 0 104px', borderRadius: 10, overflow: 'hidden', background: '#f3f4f6' }}>
            {current.imagem && <img src={current.imagem} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
          </div>
          <div style={{ minWidth: 0, lineHeight: 1.3 }}>
            <div style={{ fontWeight: 700, fontSize: 17, color: '#111827' }}>
              {current.nome}{current.local ? ` de ${current.local}` : ''}
            </div>
            <div style={{ color: '#dc2626', fontSize: 16, margin: '2px 0' }}>comprou</div>
            <div style={{ color: '#374151', fontSize: 16, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {current.produto}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
