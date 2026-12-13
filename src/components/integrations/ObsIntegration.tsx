/**
 * OBS Studio: o Cartzy controla o OBS pela WebSocket do próprio OBS (a conexão sai deste navegador para o OBS desta máquina).
 * Aqui se configura a conexão e se troca de cena.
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
import { Loader2, Plug, Unplug, RefreshCw, MonitorPlay, AlertTriangle } from 'lucide-react';
import { useObs } from '@/contexts/ObsContext';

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

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2"><MonitorPlay className="h-5 w-5" /> OBS Studio</CardTitle>
            <Badge className={badge.cls}>{badge.text}{connected && obs.version ? ` · OBS ${obs.version}` : ''}</Badge>
          </div>
          <CardDescription>
            O Cartzy controla o OBS pela WebSocket do próprio OBS: troca de cena da live direto por aqui.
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
