// Loja da Live > Recursos da vitrine: liga/desliga e ajustes dos recursos menores da vitrine
// (cada recurso desligado some da vitrine inteira).
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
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
  const { tenant } = useTenant();
  const { features, loading, setFeature } = useLiveFeatures();
  const [fcOn, setFcOn] = useState(false);
  const [fcCode, setFcCode] = useState('');
  const [codes, setCodes] = useState<string[]>([]);

  useEffect(() => {
    const c: any = features.cupom_destaque || {};
    setFcOn(c.enabled === true);
    setFcCode(String(c.code || ''));
  }, [features.cupom_destaque]);

  useEffect(() => {
    if (!tenant?.id) return;
    supabase.from('coupons').select('code').eq('tenant_id', tenant.id).eq('channel', 'live').eq('is_active', true).is('affiliate_id' as any, null).order('code')
      .then(({ data }) => setCodes(((data as any[]) || []).map((c) => String(c.code))));
  }, [tenant?.id]);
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

      <Card className="p-4 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="vf-fc" className="text-base font-semibold">Cupom da live em destaque</Label>
            <p className="text-sm text-muted-foreground mt-1">
              O cupom aparece no topo da vitrine com o botão "Copiar". Ao copiar, a cliente vê "Cupom copiado — 5 minutos para usar" e o código já fica no campo do cupom.
              O prazo de validade do cupom continua o que está em Cupons.
            </p>
          </div>
          <Switch id="vf-fc" checked={fcOn} disabled={loading || saving === 'cupom_destaque' || (!fcOn && !fcCode)}
            onCheckedChange={async (on) => { if (await save('cupom_destaque', { enabled: on, code: fcCode }, 'Cupom em destaque')) setFcOn(on); }} />
        </div>
        <div className="flex items-end gap-2">
          <div className="w-64">
            <Label htmlFor="vf-fc-code">Cupom</Label>
            <select id="vf-fc-code" className="mt-1 w-full h-10 rounded-md border bg-background px-3 text-sm" value={fcCode} onChange={(e) => setFcCode(e.target.value)}>
              <option value="">{codes.length ? 'Escolha um cupom da live' : 'Nenhum cupom ativo da live'}</option>
              {codes.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <Button onClick={() => save('cupom_destaque', { enabled: fcOn && !!fcCode, code: fcCode }, 'Cupom em destaque')} disabled={saving === 'cupom_destaque'}>Salvar</Button>
        </div>
      </Card>
    </div>
  );
}
