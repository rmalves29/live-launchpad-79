/**
 * Conexão do Cartzy com o OBS Studio (OBS WebSocket v5), mantida enquanto o app está aberto.
 * A conexão sai deste navegador direto para o OBS desta máquina (ws://localhost:4455). Nada passa pelos servidores do Cartzy.
 * A configuração (e a senha, só se "lembrar") fica no localStorage DESTE computador.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ObsClient, ObsError, obsHostProblem, obsUrl, type ObsStatus } from '@/lib/obs-websocket';
import { clampSeconds, purchasePopup } from '@/lib/obs-purchase-popup';

export interface ObsConfig {
  host: string;
  port: number;
  password: string;
  remember: boolean;
  autoConnect: boolean;
  /** pop-up de compra na live (página /obs/popup-compra no OBS) */
  purchasePopup: boolean;
  popupSeconds: number;
}

export type PurchaseInput = Parameters<typeof purchasePopup>[0];

export const DEFAULT_OBS_CONFIG: ObsConfig = {
  host: 'localhost',
  port: 4455,
  password: '',
  remember: false,
  autoConnect: false,
  purchasePopup: true,
  popupSeconds: 6,
};

const KEY = 'cartzy_obs_config_v1';

function loadConfig(): ObsConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!raw) return DEFAULT_OBS_CONFIG;
    // só a conexão: configurações antigas de pop-up/oferta relâmpago (removidos) são descartadas
    return {
      host: typeof raw.host === 'string' ? raw.host : DEFAULT_OBS_CONFIG.host,
      port: Number(raw.port) || DEFAULT_OBS_CONFIG.port,
      password: typeof raw.password === 'string' ? raw.password : '',
      remember: !!raw.remember,
      autoConnect: !!raw.autoConnect,
      purchasePopup: raw.purchasePopup !== false,
      popupSeconds: clampSeconds(raw.popupSeconds ?? DEFAULT_OBS_CONFIG.popupSeconds),
    };
  } catch { return DEFAULT_OBS_CONFIG; }
}

function saveConfig(c: ObsConfig) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...c, password: c.remember ? c.password : '' })); } catch { /* sem armazenamento: só não lembra */ }
}

interface ObsApi {
  status: ObsStatus;
  error: string;
  version: string;
  config: ObsConfig;
  scenes: string[];
  currentScene: string;
  setConfig: (c: ObsConfig) => void;
  connect: (c?: ObsConfig) => Promise<boolean>;
  disconnect: () => void;
  refreshScenes: () => Promise<void>;
  switchScene: (name: string) => Promise<void>;
  /** mostra o pop-up de compra no OBS; não faz nada se desligado ou sem conexão (nunca trava o lançamento do pedido) */
  announcePurchase: (p: PurchaseInput) => void;
  /** igual, mas para o botão de teste: devolve o erro */
  testPurchase: (p: PurchaseInput) => Promise<void>;
}

const noop = async () => {};
const Ctx = createContext<ObsApi>({
  status: 'desconectado', error: '', version: '', config: DEFAULT_OBS_CONFIG, scenes: [], currentScene: '',
  setConfig: () => {}, connect: async () => false, disconnect: () => {}, refreshScenes: noop, switchScene: noop,
  announcePurchase: () => {}, testPurchase: noop,
});

export const useObs = () => useContext(Ctx);

export function ObsProvider({ children }: { children: ReactNode }) {
  const clientRef = useRef<ObsClient>(new ObsClient());
  const [config, setConfigState] = useState<ObsConfig>(loadConfig);
  const cfgRef = useRef(config);
  const [status, setStatus] = useState<ObsStatus>('desconectado');
  const [error, setError] = useState('');
  const [version, setVersion] = useState('');
  const [scenes, setScenes] = useState<string[]>([]);
  const [currentScene, setCurrentScene] = useState('');

  const setConfig = useCallback((c: ObsConfig) => { cfgRef.current = c; setConfigState(c); saveConfig(c); }, []);

  const refreshScenes = useCallback(async () => {
    const c = clientRef.current;
    if (!c.connected) return;
    try { const r = await c.scenes(); setScenes(r.scenes); setCurrentScene(r.current); } catch (e) { setError((e as Error).message); }
  }, []);

  const connect = useCallback(async (override?: ObsConfig) => {
    const cfg = override || cfgRef.current;
    if (override) setConfig(override);
    const hostProblem = obsHostProblem(cfg.host);
    if (hostProblem) { setStatus('erro'); setError(hostProblem); setVersion(''); return false; }
    setStatus('conectando'); setError('');
    const c = clientRef.current;
    c.onClose = (reason) => { setStatus('desconectado'); setError(reason); setVersion(''); };
    try {
      const info = await c.connect(obsUrl(cfg.host, cfg.port), cfg.password);
      setVersion(info.obsVersion); setStatus('conectado');
      await refreshScenes();
      return true;
    } catch (e) {
      setStatus('erro'); setError(e instanceof ObsError ? e.message : (e as Error).message); setVersion('');
      return false;
    }
  }, [refreshScenes, setConfig]);

  const disconnect = useCallback(() => {
    clientRef.current.close();
    setStatus('desconectado'); setError(''); setVersion(''); setScenes([]); setCurrentScene('');
  }, []);

  const switchScene = useCallback(async (name: string) => {
    await clientRef.current.setScene(name);
    setCurrentScene(name);
  }, []);

  const testPurchase = useCallback(async (p: PurchaseInput) => {
    const c = clientRef.current;
    if (!c.connected) throw new ObsError('Conecte ao OBS primeiro.');
    await c.broadcast({ ...purchasePopup({ ...p, seconds: cfgRef.current.popupSeconds }) });
  }, []);

  const announcePurchase = useCallback((p: PurchaseInput) => {
    if (!cfgRef.current.purchasePopup || !clientRef.current.connected) return;
    testPurchase(p).catch((e) => console.warn('[OBS] pop-up de compra não enviado:', (e as Error).message));
  }, [testPurchase]);

  // reconecta sozinho ao abrir o app, se o usuário pediu
  useEffect(() => {
    if (config.autoConnect) void connect();
    return () => { clientRef.current.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const api = useMemo<ObsApi>(() => ({
    status, error, version, config, scenes, currentScene, setConfig, connect, disconnect, refreshScenes, switchScene, announcePurchase, testPurchase,
  }), [status, error, version, config, scenes, currentScene, setConfig, connect, disconnect, refreshScenes, switchScene, announcePurchase, testPurchase]);

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}
