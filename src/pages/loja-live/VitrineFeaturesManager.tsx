// Loja da Live > Recursos da vitrine: liga/desliga e ajustes dos recursos menores da vitrine
// (cada recurso desligado some da vitrine inteira).
import { useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/hooks/use-toast';
import { useLiveFeatures } from './useLiveFeatures';

const PROOF_MIN = 8;
const PROOF_MAX = 600;

export function VitrineFeaturesManager() {
  const { features, loading, setFeature } = useLiveFeatures();
  const [proofOn, setProofOn] = useState(false);
  const [proofSec, setProofSec] = useState('20');
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    const p: any = features.prova_social || {};
    setProofOn(p.enabled === true);
    if (Number(p.interval_sec) > 0) setProofSec(String(p.interval_sec));
  }, [features.prova_social]);

  async function save<K extends keyof typeof features>(key: K, value: (typeof features)[K], label: string) {
    setSaving(String(key));
    try {
      await setFeature(key, value);
      toast({ title: `${label} salvo` });
      return true;
    } catch (e: any) {
      toast({ title: 'Não foi possível salvar', description: e?.message, variant: 'destructive' });
      return false;
    } finally {
      setSaving(null);
    }
  }

  const proofValue = (enabled: boolean) => ({
    enabled,
    interval_sec: Math.min(PROOF_MAX, Math.max(PROOF_MIN, Math.floor(Number(proofSec) || 20))),
  });

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="vf-proof" className="text-base font-semibold">Prova social</Label>
            <p className="text-sm text-muted-foreground mt-1">
              Aviso no canto da vitrine: "Ana comprou Brinco Gota". Só vendas reais da live pagas nas últimas 24 horas, com o primeiro nome da cliente.
              A cliente pode tocar em "Não mostrar mais".
            </p>
          </div>
          <Switch id="vf-proof" checked={proofOn} disabled={loading || saving === 'prova_social'}
            onCheckedChange={async (on) => { if (await save('prova_social', proofValue(on), 'Prova social')) setProofOn(on); }} />
        </div>
        <div className="flex items-end gap-2">
          <div className="w-44">
            <Label htmlFor="vf-proof-sec">Intervalo entre avisos (segundos)</Label>
            <Input id="vf-proof-sec" className="mt-1" type="number" min={PROOF_MIN} max={PROOF_MAX} value={proofSec} onChange={(e) => setProofSec(e.target.value)} />
          </div>
          <Button onClick={() => save('prova_social', proofValue(proofOn), 'Prova social')} disabled={saving === 'prova_social'}>Salvar</Button>
        </div>
      </Card>
    </div>
  );
}
