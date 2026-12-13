/**
 * Cliente mínimo do OBS WebSocket v5 (embutido no OBS 28+), feito para rodar no NAVEGADOR.
 * O OBS é local: a conexão sai do navegador desta máquina direto para ws://localhost:4455, nada passa pelos servidores do Cartzy.
 * Protocolo: Hello (op 0) -> Identify (op 1, com resposta ao desafio quando há senha) -> Identified (op 2) -> Request (op 6) / RequestResponse (op 7).
 */

export type ObsStatus = 'desconectado' | 'conectando' | 'conectado' | 'erro';

export interface ObsResult<T = any> {
  ok: boolean;
  code: number;
  comment?: string;
  data?: T;
}

export class ObsError extends Error {
  code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.name = 'ObsError';
    this.code = code;
  }
}

async function sha256Base64(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  let bin = '';
  new Uint8Array(digest).forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

/** Resposta ao desafio do OBS: base64(sha256(base64(sha256(senha + salt)) + desafio)). */
export async function obsAuthString(password: string, salt: string, challenge: string): Promise<string> {
  const secret = await sha256Base64(password + salt);
  return sha256Base64(secret + challenge);
}

/** Falha de rede antes de o OBS responder: o navegador não diz o motivo, então lista as causas reais em ordem. */
export const OBS_UNREACHABLE =
  'Não consegui chegar no OBS. Confira: 1) o OBS está aberto neste computador e fora do "modo de segurança" (olhe o título da janela); ' +
  '2) em Ferramentas > Configurações do Servidor WebSocket, "Ativar servidor WebSocket" está marcado e a porta é a mesma daqui; ' +
  '3) o Chrome está liberado para acessar este computador: clique no cadeado ao lado do endereço > Configurações do site > "Acesso à rede local" > Permitir, e recarregue a página.';

/** Endereço colado errado (link de transmissão rtmp/rtmps, http etc.): devolve a mensagem para a tela, ou '' se estiver ok. */
export function obsHostProblem(host: string): string {
  const h = host.trim().toLowerCase();
  if (/^rtmps?:\/\//.test(h)) return 'Esse é o link de transmissão da live (rtmp). Aqui vai o endereço do OBS: localhost.';
  if (/^https?:\/\//.test(h) || h.includes('/')) return 'Endereço inválido. Use localhost (o OBS precisa estar neste computador).';
  return '';
}

export function obsUrl(host: string, port: number): string {
  const h = host.trim().replace(/^wss?:\/\//i, '').replace(/\/+$/, '') || 'localhost';
  return `ws://${h}:${port}`;
}

/** Categoria "General" do OBS WebSocket: é por ela que chegam os CustomEvent (BroadcastCustomEvent). */
export const OBS_EVENTS_GENERAL = 1;

type Pending = { resolve: (r: ObsResult) => void; timer: ReturnType<typeof setTimeout> };

export class ObsClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private seq = 0;
  /** chamado quando a conexão cai depois de estabelecida */
  onClose?: (reason: string) => void;
  /** eventos do OBS (op 5): só chegam para as categorias pedidas em connect(…, eventSubscriptions) */
  onEvent?: (eventType: string, eventData: any) => void;

  private WS: typeof WebSocket;
  constructor(WS: typeof WebSocket = (globalThis as any).WebSocket) { this.WS = WS; }

  get connected() {
    return !!this.ws && this.ws.readyState === 1 && this.identified;
  }
  private identified = false;

  connect(url: string, password: string, timeoutMs = 6000, eventSubscriptions = 0): Promise<{ obsVersion: string; wsVersion: string }> {
    this.close();
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (m: string, code?: number) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        // solta os ouvintes antes de fechar: senão o "close" que vem depois troca o motivo real
        // por "A conexão com o OBS foi encerrada" e a lojista nunca vê o que corrigir
        const dead = this.ws;
        if (dead) {
          dead.onclose = null; dead.onerror = null; dead.onmessage = null;
          try { dead.close(); } catch { /* já fechado */ }
        }
        this.ws = null;
        this.identified = false;
        reject(new ObsError(m, code));
      };
      const timer = setTimeout(() => fail('O OBS não respondeu. Confira se ele está aberto e se o servidor WebSocket está ativado.'), timeoutMs);

      let ws: WebSocket;
      try {
        ws = new this.WS(url, 'obswebsocket.json');
      } catch (e) {
        return fail(`Endereço inválido: ${(e as Error).message}`);
      }
      this.ws = ws;

      ws.onerror = () => fail(OBS_UNREACHABLE);
      ws.onclose = (ev: CloseEvent) => {
        if (!settled) {
          fail(ev.code === 4009 ? 'Senha do OBS incorreta.' : `O OBS fechou a conexão (código ${ev.code}).`, ev.code);
          return;
        }
        this.identified = false;
        for (const [, p] of this.pending) { clearTimeout(p.timer); p.resolve({ ok: false, code: 0, comment: 'Conexão com o OBS encerrada' }); }
        this.pending.clear();
        this.onClose?.(ev.code === 4009 ? 'Senha do OBS incorreta.' : 'A conexão com o OBS foi encerrada.');
      };
      ws.onmessage = async (ev: MessageEvent) => {
        let msg: any;
        try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
        const { op, d } = msg || {};
        if (op === 0) {
          // Hello: com senha o OBS manda desafio
          const identify: any = { rpcVersion: 1, eventSubscriptions };
          if (d?.authentication) {
            if (!password) return fail('O OBS pede senha. Informe a senha do servidor WebSocket.');
            identify.authentication = await obsAuthString(password, d.authentication.salt, d.authentication.challenge);
          }
          ws.send(JSON.stringify({ op: 1, d: identify }));
        } else if (op === 2) {
          // Identified
          this.identified = true;
          const r = await this.request('GetVersion');
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ obsVersion: r.data?.obsVersion || '', wsVersion: r.data?.obsWebSocketVersion || '' });
        } else if (op === 5) {
          this.onEvent?.(d?.eventType, d?.eventData);
        } else if (op === 7) {
          const p = this.pending.get(d?.requestId);
          if (!p) return;
          this.pending.delete(d.requestId);
          clearTimeout(p.timer);
          p.resolve({ ok: !!d.requestStatus?.result, code: d.requestStatus?.code ?? 0, comment: d.requestStatus?.comment, data: d.responseData });
        }
      };
    });
  }

  request<T = any>(requestType: string, requestData?: Record<string, unknown>, timeoutMs = 8000): Promise<ObsResult<T>> {
    return new Promise((resolve) => {
      if (!this.ws || this.ws.readyState !== 1) return resolve({ ok: false, code: 0, comment: 'Não conectado ao OBS' });
      const requestId = `c${++this.seq}`;
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve({ ok: false, code: 0, comment: 'O OBS não respondeu a tempo' });
      }, timeoutMs);
      this.pending.set(requestId, { resolve: resolve as (r: ObsResult) => void, timer });
      this.ws.send(JSON.stringify({ op: 6, d: { requestType, requestId, ...(requestData ? { requestData } : {}) } }));
    });
  }

  close() {
    const ws = this.ws;
    this.ws = null;
    this.identified = false;
    if (ws) {
      ws.onclose = null; ws.onerror = null; ws.onmessage = null;
      try { ws.close(); } catch { /* já fechado */ }
    }
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.resolve({ ok: false, code: 0, comment: 'Conexão encerrada' }); }
    this.pending.clear();
  }

  // ---------- ações que o Cartzy usa ----------
  /** Manda um aviso para todos os clientes do OBS que assinam a categoria General (ex.: a página de pop-up de compra dentro do OBS). */
  async broadcast(eventData: Record<string, unknown>) {
    const r = await this.request('BroadcastCustomEvent', { eventData });
    if (!r.ok) throw new ObsError(r.comment || 'Não consegui mandar o aviso para o OBS', r.code);
  }

  async scenes(): Promise<{ current: string; scenes: string[] }> {
    const r = await this.request<{ currentProgramSceneName: string; scenes: Array<{ sceneName: string; sceneIndex: number }> }>('GetSceneList');
    if (!r.ok) throw new ObsError(r.comment || 'Não consegui listar as cenas');
    // o OBS devolve da última para a primeira (ordem inversa da tela)
    const names = [...(r.data?.scenes || [])].sort((a, b) => b.sceneIndex - a.sceneIndex).map((s) => s.sceneName);
    return { current: r.data?.currentProgramSceneName || '', scenes: names };
  }

  async setScene(sceneName: string) {
    const r = await this.request('SetCurrentProgramScene', { sceneName });
    if (!r.ok) throw new ObsError(r.comment || `Não consegui trocar para a cena "${sceneName}"`, r.code);
  }

  /** Fontes de texto do OBS (GDI+, FreeType 2…). */
  async textInputs(): Promise<string[]> {
    const r = await this.request<{ inputs: Array<{ inputName: string; inputKind: string }> }>('GetInputList');
    if (!r.ok) throw new ObsError(r.comment || 'Não consegui listar as fontes');
    return (r.data?.inputs || []).filter((i) => /text/i.test(i.inputKind)).map((i) => i.inputName);
  }

  async sceneItems(sceneName: string): Promise<Array<{ id: number; name: string; enabled: boolean }>> {
    const r = await this.request<{ sceneItems: Array<{ sceneItemId: number; sourceName: string; sceneItemEnabled: boolean }> }>('GetSceneItemList', { sceneName });
    if (!r.ok) throw new ObsError(r.comment || `Não consegui listar os itens da cena "${sceneName}"`);
    return (r.data?.sceneItems || []).map((i) => ({ id: i.sceneItemId, name: i.sourceName, enabled: i.sceneItemEnabled }));
  }

  async setText(inputName: string, text: string) {
    const r = await this.request('SetInputSettings', { inputName, inputSettings: { text }, overlay: true });
    if (!r.ok) throw new ObsError(r.comment || `Não consegui mudar o texto da fonte "${inputName}"`, r.code);
  }

  async setItemVisible(sceneName: string, sourceName: string, visible: boolean) {
    const id = await this.request<{ sceneItemId: number }>('GetSceneItemId', { sceneName, sourceName });
    if (!id.ok || id.data?.sceneItemId == null) {
      throw new ObsError(`A fonte "${sourceName}" não está direto na cena "${sceneName}" (se estiver dentro de um grupo, tire do grupo).`, id.code);
    }
    const r = await this.request('SetSceneItemEnabled', { sceneName, sceneItemId: id.data.sceneItemId, sceneItemEnabled: visible });
    if (!r.ok) throw new ObsError(r.comment || 'Não consegui mostrar/esconder a fonte', r.code);
  }
}
