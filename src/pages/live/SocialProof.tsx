// Loja da Live: prova social. Aviso discreto "Ana comprou Brinco Gota" com vendas reais (pagas nas últimas 24 h).
// Sem botão de oferta. "Não mostrar mais" vale para este aparelho.
import { useEffect, useRef, useState } from 'react';
import { liveApi } from '@/lib/live-shop';

/** Uma venda para o aviso: nome da cliente, item comprado e há quantos minutos. */
type Sale = { name: string; item: string; ago_min: number };
type Props = { slug: string; intervalSec: number };

// Tempo que cada aviso fica na tela e intervalo para buscar vendas novas.
const SHOW_MS = 5000;
const REFRESH_MS = 60_000;

/** Converte minutos em texto: "agora mesmo", "há X min" ou "há X h". */
const agoText = (m: number) => (m < 1 ? 'agora mesmo' : m < 60 ? `há ${m} min` : `há ${Math.floor(m / 60)} h`);

/** Lê do aparelho se a cliente pediu "Não mostrar mais" (localStorage). */
function readOff(key: string) {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}

/** Aviso flutuante de prova social. Busca vendas na API da live (ação recent_sales) e mostra uma por vez. */
export default function SocialProof({ slug, intervalSec }: Props) {
  const offKey = `live_noproof_${slug}`;
  const [off, setOff] = useState(() => readOff(offKey));
  const [sales, setSales] = useState<Sale[]>([]);
  const [current, setCurrent] = useState<Sale | null>(null);
  const idx = useRef(0);

  // busca as vendas ao abrir e a cada minuto
  useEffect(() => {
    if (off) return;
    let alive = true;
    const load = () => liveApi('recent_sales', slug, {})
      .then((r: any) => { if (alive && r?.ok && Array.isArray(r.sales)) setSales(r.sales); })
      .catch(() => undefined);
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => { alive = false; clearInterval(t); };
  }, [slug, off]);

  // um aviso por vez: aparece, fica alguns segundos e some; o próximo vem no intervalo da loja
  useEffect(() => {
    if (off || !sales.length) return;
    let hide: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      const s = sales[idx.current % sales.length];
      idx.current += 1;
      setCurrent(s);
      hide = setTimeout(() => setCurrent(null), Math.min(SHOW_MS, intervalSec * 1000 - 1000));
    };
    const first = setTimeout(show, 3000);
    const t = setInterval(show, Math.max(8, intervalSec) * 1000);
    return () => { clearTimeout(first); clearInterval(t); if (hide) clearTimeout(hide); };
  }, [sales, intervalSec, off]);

  if (off || !current) return null;
  return (
    <div className="sproof" role="status" aria-live="polite">
      <span className="sp-ic" aria-hidden="true">🛍</span>
      <div className="sp-tx">
        <b>{current.name}</b> comprou <b>{current.item}</b>
        <small>{agoText(current.ago_min)}</small>
      </div>
      {/* Botão que desliga os avisos neste aparelho */}
      <button type="button" className="sp-off" onClick={() => { try { localStorage.setItem(offKey, '1'); } catch { /* ignora */ } setOff(true); }}>
        Não mostrar mais
      </button>
    </div>
  );
}
