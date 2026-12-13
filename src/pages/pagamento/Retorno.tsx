// Volta do pagamento (todos os gateways: ver supabase/functions/_shared/payment-return.ts).
// Esta página SÓ MOSTRA a situação: quem confirma o pagamento é o aviso (webhook) do gateway, nunca o navegador.
// Pedido da Loja da Live (live=1): espera a confirmação; com roleta, abre a roleta aqui e depois volta à vitrine;
// sem roleta, mostra "Pagamento aprovado" e volta à vitrine em 3 segundos.
// Rota pública /pagamento/retorno (src/App.tsx). Parâmetros da URL: status (success/failure/pending),
// tenant (slug da loja), live=1 (pedido da Loja da Live) e order (id do pedido). Para acompanhar o pedido usa
// a API pública da vitrine (`liveApi("roulette_watch")` -> função `live-shop`) e o localStorage gravado pela vitrine.

// ===== Seção: Constantes e ajudantes =====
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { CheckCircle, Clock, XCircle, ShoppingBag, Loader2 } from "lucide-react";
import { liveApi } from "@/lib/live-shop";
import RouletteSpin from "@/pages/live/RouletteSpin";
import "@/pages/live/live-shop.css";

/** Tempo até voltar sozinho para a vitrine depois do "aprovado". */
const REDIRECT_MS = 3000;
/** Tempo máximo esperando a confirmação do gateway antes de desistir e seguir. */
const WAIT_MS = 60_000;
/** Intervalo entre as consultas da situação do pedido. */
const POLL_MS = 3000;

/** Lê um valor JSON do localStorage (se não der, devolve o padrão). */
function readLS<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback; } catch { return fallback; }
}
/** Grava um valor JSON no localStorage (null apaga a chave); ignora erro de armazenamento. */
function writeLS(key: string, value: unknown) {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* segue */ }
}

/** Fases da tela: confirmando, mostrando a roleta, aprovado (volta à vitrine) ou só a mensagem fixa. */
type Phase = "checking" | "roulette" | "approved" | "static";

// ===== Seção: Componente =====
/** Tela de volta do pagamento: mostra a situação e, para pedidos da Loja da Live, acompanha a confirmação e a roleta. */
const Retorno = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // Lê os parâmetros da URL e monta os links de volta (vitrine da live ou catálogo)
  const status = (params.get("status") || "").toLowerCase();
  const tenantSlug = params.get("tenant");
  const fromLive = params.get("live") === "1" && !!tenantSlug;
  const liveLink = tenantSlug ? `/t/${tenantSlug}/live` : "/";
  const catalogLink = tenantSlug ? (fromLive ? liveLink : `/t/${tenantSlug}`) : "/";

  // pedido + celular guardados pela vitrine antes de ir para o pagamento (mesmo aparelho)
  const watchKey = tenantSlug ? `live_paid_watch_${tenantSlug}` : "";
  const watch = fromLive ? readLS<{ order_id: number; phone: string } | null>(watchKey, null) : null;
  const orderId = Number(params.get("order")) || Number(watch?.order_id) || 0;
  const phone = watch?.phone || (tenantSlug ? String(readLS<string | null>(`live_phone_${tenantSlug}`, null) || "") : "");
  const canWatch = fromLive && (status === "success" || status === "pending") && !!orderId && phone.length >= 10;

  // Fase inicial: acompanha se for pedido da live com pedido+celular conhecidos; senão mostra direto o resultado
  const [phase, setPhase] = useState<Phase>(canWatch ? "checking" : fromLive && status === "success" ? "approved" : "static");
  const [spin, setSpin] = useState<{ prizes: string[]; wheel: string[]; colors?: string[]; ring?: string } | null>(null);
  const started = useRef(Date.now());

  // espera a confirmação do gateway (só consulta o pedido; nada aqui marca pagamento)
  useEffect(() => {
    if (phase !== "checking" || !tenantSlug) return;
    let stop = false;
    let timer: number | undefined;
    // Consulta a situação; ao confirmar pago, abre a roleta se houver giros ainda não vistos, senão segue para "aprovado"
    const tick = async () => {
      if (stop) return;
      if (Date.now() - started.current > WAIT_MS) { setPhase("approved"); return; }
      const r: any = await liveApi("roulette_watch", tenantSlug, { order_id: orderId, phone }).catch(() => null);
      if (stop) return;
      if (r?.ok && r.status === "paid") {
        writeLS(watchKey, null); // a vitrine não precisa mais acompanhar
        const prizes: string[] = Array.isArray(r.prizes) ? r.prizes : [];
        const seen = Number(readLS<number>(`live_roulette_seen_${tenantSlug}_${orderId}`, 0)) || 0;
        if (prizes.length && seen < prizes.length) { setSpin({ prizes, wheel: Array.isArray(r.wheel) ? r.wheel : [], colors: Array.isArray(r.colors) ? r.colors : undefined, ring: typeof r.ring === 'string' ? r.ring : undefined }); setPhase("roulette"); }
        else setPhase("approved");
        return;
      }
      // Erro da API (exceto limite de requisições) encerra a espera; senão consulta de novo em 3 s
      if (r && !r.ok && r.code !== "RATE_LIMITED") { setPhase("approved"); return; }
      timer = window.setTimeout(tick, POLL_MS);
    };
    tick();
    return () => { stop = true; if (timer) window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // sem roleta (ou confirmação demorando): mostra a mensagem e volta à vitrine da live em 3 s
  useEffect(() => {
    if (phase !== "approved" || !fromLive) return;
    const t = window.setTimeout(() => navigate(liveLink, { replace: true }), REDIRECT_MS);
    return () => window.clearTimeout(t);
  }, [phase, fromLive, liveLink, navigate]);

  // ===== Seção: Textos por status =====
  const statusConfig: Record<string, { title: string; desc: string; icon: typeof CheckCircle; color: string; bg: string }> = {
    success: {
      title: "Pagamento aprovado! ✅",
      desc: fromLive ? "Recebemos seu pagamento. Voltando para a vitrine em instantes..." : "Recebemos seu pagamento. Estamos preparando seu pedido.",
      icon: CheckCircle, color: "text-green-600", bg: "bg-green-50 border-green-200",
    },
    failure: {
      title: "Pagamento não aprovado",
      desc: "Não conseguimos aprovar o pagamento. Tente novamente ou use outro método de pagamento.",
      icon: XCircle, color: "text-red-600", bg: "bg-red-50 border-red-200",
    },
    pending: {
      title: "Pagamento em análise ⏳",
      desc: fromLive
        ? "O pagamento está sendo processado. Voltando para a vitrine: quando confirmar, você recebe o aviso."
        : "Recebemos seu pedido e o pagamento está sendo processado. Você será notificado assim que for confirmado.",
      icon: Clock, color: "text-amber-600", bg: "bg-amber-50 border-amber-200",
    },
  };
  const config = statusConfig[status] || { title: "Retorno de pagamento", desc: "Recebemos o retorno do pagamento.", icon: Clock, color: "text-gray-600", bg: "bg-gray-50 border-gray-200" };
  const Icon = config.icon;

  useEffect(() => { document.title = `${config.title} | Pagamento`; }, [config.title]);

  // ===== Seção: Telas =====
  // Tela da roleta (pedido da live pago com giros); ao fechar volta à vitrine
  if (phase === "roulette" && spin && tenantSlug) {
    return (
      <div className="ls-root" style={{ minHeight: "100vh" }}>
        <RouletteSpin
          orderId={orderId}
          prizes={spin.prizes}
          wheel={spin.wheel}
          colors={spin.colors}
          ring={spin.ring}
          celebrate
          seen={Number(readLS<number>(`live_roulette_seen_${tenantSlug}_${orderId}`, 0)) || 0}
          onSeen={(n) => writeLS(`live_roulette_seen_${tenantSlug}_${orderId}`, n)}
          onClose={() => navigate(liveLink, { replace: true })}
        />
      </div>
    );
  }

  // Tela "Confirmando seu pagamento…" enquanto espera o gateway
  if (phase === "checking") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <div className="max-w-md w-full rounded-xl border-2 p-8 text-center bg-gray-50 border-gray-200">
          <Loader2 className="mx-auto h-12 w-12 mb-4 animate-spin text-muted-foreground" />
          <h1 className="text-xl font-bold mb-2">Confirmando seu pagamento…</h1>
          <p className="text-muted-foreground">Isso leva só alguns segundos.</p>
          <Link to={liveLink} className="inline-block mt-6 text-sm underline text-muted-foreground">Voltar para a vitrine</Link>
        </div>
      </div>
    );
  }

  // Tela padrão: ícone, título e texto do status + botão de voltar (e "Tentar novamente" se falhou fora da live)
  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="max-w-md w-full">
        <div className={`rounded-xl border-2 p-8 text-center ${config.bg}`}>
          <Icon className={`mx-auto h-16 w-16 mb-4 ${config.color}`} />
          <h1 className="text-2xl font-bold mb-2">{config.title}</h1>
          <p className="text-muted-foreground mb-6">{config.desc}</p>
          <div className="flex flex-col gap-3">
            <Link
              to={catalogLink}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary text-primary-foreground px-6 py-3 font-medium hover:opacity-90 transition"
            >
              <ShoppingBag className="h-5 w-5" />
              {fromLive ? "Voltar para a vitrine" : "Voltar ao catálogo"}
            </Link>
            {status === "failure" && !fromLive && (
              <Link
                to={tenantSlug ? `/t/${tenantSlug}/checkout` : catalogLink}
                className="inline-flex items-center justify-center rounded-lg border border-border px-6 py-3 font-medium hover:bg-accent transition"
              >
                Tentar novamente
              </Link>
            )}
          </div>
        </div>
        <p className="text-xs text-center text-muted-foreground mt-4">Em caso de dúvidas, entre em contato com a loja.</p>
      </div>
    </div>
  );
};

export default Retorno;
