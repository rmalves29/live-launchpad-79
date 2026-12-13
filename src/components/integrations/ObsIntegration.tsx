/**
 * OBS Studio: o Cartzy controla o OBS pela WebSocket do próprio OBS (a conexão sai deste navegador para o OBS desta máquina).
 * Aqui se configura a conexão, se troca de cena e se liga o pop-up de compra na live.
 */
import { useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { toast } from 'sonner';
import { Loader2, Plug, Unplug, RefreshCw, MonitorPlay, AlertTriangle, ShoppingBag, Copy } from 'lucide-react';
import { useObs } from '@/contexts/ObsContext';
import { clampSeconds, overlayUrl } from '@/lib/obs-purchase-popup';

const STATUS_BADGE = {
  desconectado: { text: 'Desconectado', cls: 'bg-muted text-muted-foreground' },
  conectando: { text: 'Conectando…', cls: 'bg-amber-500 text-white hover:bg-amber-500' },
  conectado: { text: 'Conectado ao OBS', cls: 'bg-emerald-600 text-white hover:bg-emerald-600' },
  erro: { text: 'Erro', cls: 'bg-destructive text-destructive-foreground hover:bg-destructive' },
} as const;

export default function ObsIntegration() {
  const obs = useObs();
  const { config, status } = obs;
  const connected = status === 'conectado';
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof config>) => obs.setConfig({ ...config, ...patch });

  async function connect() {
    setBusy(true);
    const ok = await obs.connect(config);
    setBusy(false);
    if (ok) toast.success('Conectado ao OBS.');
  }

  const badge = STATUS_BADGE[status];
  const popupUrl = overlayUrl(window.location.origin, config);

  async function copyUrl() {
    try { await navigator.clipboard.writeText(popupUrl); toast.success('Endereço copiado.'); }
    catch { toast.error('Não consegui copiar. Selecione o endereço e copie com Ctrl+C.'); }
  }

  async function testPopup() {
    try {
      await obs.testPurchase({ name: 'Maria Dias', city: 'Cascavel', state: 'PR', product: 'Produto de teste do Cartzy', image: null });
      toast.success('Pop-up de teste enviado. Olhe o OBS.');
    } catch (e) { toast.error((e as Error).message); }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2"><MonitorPlay className="h-5 w-5" /> OBS Studio</CardTitle>
            <Badge className={badge.cls}>{badge.text}{connected && obs.version ? ` · OBS ${obs.version}` : ''}</Badge>
          </div>
          <CardDescription>
            O Cartzy controla o OBS pela WebSocket do próprio OBS: troca de cena da live e pop-up de compra quando você lança um pedido.
            A conexão sai <b>deste navegador</b> direto para o OBS <b>deste computador</b>: o Cartzy precisa estar aberto na mesma máquina do OBS.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-md border p-3 text-sm space-y-1">
            <p className="font-medium">No OBS (versão 28 ou mais nova):</p>
            <ol className="list-decimal pl-5 text-muted-foreground space-y-0.5">
              <li>Abra <b>Ferramentas → Configurações do Servidor WebSocket</b>.</li>
              <li>Marque <b>Ativar servidor WebSocket</b> (porta padrão 4455).</li>
              <li>Marque <b>Ativar autenticação</b> e defina uma senha (recomendado). Clique em OK.</li>
              <li>Volte aqui, informe a senha e clique em <b>Conectar</b>.</li>
            </ol>
            <p className="text-xs text-muted-foreground pt-1">Funciona no Chrome e no Edge. O Safari bloqueia esse tipo de conexão.</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="obs_host">Endereço</Label>
              <Input id="obs_host" value={config.host} onChange={(e) => set({ host: e.target.value })} disabled={connected} placeholder="localhost" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="obs_port">Porta</Label>
              <Input id="obs_port" type="number" value={config.port} onChange={(e) => set({ port: Number(e.target.value) || 4455 })} disabled={connected} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="obs_pass">Senha do servidor</Label>
              <Input id="obs_pass" type="password" value={config.password} onChange={(e) => set({ password: e.target.value })} disabled={connected} autoComplete="off" placeholder="(sem senha)" />
            </div>
          </div>
          <div className="flex flex-wrap gap-6">
            <label className="flex items-center gap-2 text-sm"><Switch checked={config.remember} onCheckedChange={(v) => set({ remember: v })} />Lembrar a senha neste computador</label>
            <label className="flex items-center gap-2 text-sm"><Switch checked={config.autoConnect} onCheckedChange={(v) => set({ autoConnect: v })} />Conectar sozinho ao abrir o Cartzy</label>
          </div>

          {obs.error && status !== 'conectado' && (
            <Alert variant="destructive"><AlertTriangle className="h-4 w-4" /><AlertDescription>{obs.error}</AlertDescription></Alert>
          )}

          <div className="flex gap-2">
            {!connected ? (
              <Button onClick={connect} disabled={busy || status === 'conectando'}>
                {busy || status === 'conectando' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plug className="mr-2 h-4 w-4" />}Conectar
              </Button>
            ) : (
              <Button variant="outline" onClick={() => obs.disconnect()}><Unplug className="mr-2 h-4 w-4" />Desconectar</Button>
            )}
          </div>
        </CardContent>
      </Card>


      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base flex items-center gap-2"><ShoppingBag className="h-4 w-4" /> Pop-up de compra na live</CardTitle>
            <Switch checked={config.purchasePopup} onCheckedChange={(v) => set({ purchasePopup: v })} aria-label="Ligar pop-up de compra" />
          </div>
          <CardDescription>
            Ao lançar um pedido na tela da Live, aparece na transmissão um card com a foto do produto, o primeiro nome da cliente com a inicial do sobrenome, a cidade e o produto.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-md border p-3 text-sm space-y-1">
            <p className="font-medium">Para colocar no OBS (uma vez só):</p>
            <ol className="list-decimal pl-5 text-muted-foreground space-y-0.5">
              <li>Conecte ao OBS aqui em cima (o pop-up usa a mesma senha).</li>
              <li>Clique em <b>Copiar endereço</b>.</li>
              <li>No OBS, na cena da live: <b>Fontes → + → Navegador</b>. Cole o endereço em <b>URL</b>, largura <b>1080</b> e altura <b>1920</b> (ou o tamanho da sua tela de transmissão) e clique em OK.</li>
              <li>Deixe essa fonte <b>acima</b> da câmera na lista de fontes. Clique em <b>Testar pop-up</b>.</li>
            </ol>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="obs_popup_url">Endereço para o OBS</Label>
            <div className="flex gap-2">
              <Input id="obs_popup_url" readOnly value={popupUrl} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
              <Button type="button" variant="outline" onClick={copyUrl}><Copy className="h-4 w-4 mr-1" /> Copiar endereço</Button>
            </div>
            <p className="text-xs text-muted-foreground">O endereço leva a senha do OBS: não compartilhe. Se trocar a senha, copie de novo e atualize no OBS.</p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="obs_popup_secs">Tempo na tela (segundos)</Label>
              <Input id="obs_popup_secs" type="number" min={3} max={30} className="w-28" value={config.popupSeconds}
                onChange={(e) => set({ popupSeconds: clampSeconds(e.target.value) })} />
            </div>
            <Button type="button" onClick={testPopup} disabled={!connected}>Testar pop-up</Button>
          </div>
        </CardContent>
      </Card>

      {connected && (
        <Card>
            <CardHeader>
              <CardTitle className="text-base">Cenas</CardTitle>
              <CardDescription>Clique para trocar a cena do programa agora.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {obs.scenes.map((s) => (
                  <Button key={s} size="sm" variant={s === obs.currentScene ? 'default' : 'outline'}
                    onClick={() => obs.switchScene(s).catch((e) => toast.error(e.message))}>{s}</Button>
                ))}
                <Button size="icon" variant="ghost" onClick={() => obs.refreshScenes()} aria-label="Atualizar cenas"><RefreshCw className="h-4 w-4" /></Button>
              </div>
            </CardContent>
          </Card>
      )}
    </div>
  );
}
