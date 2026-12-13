// Loja da Live > Pré-cadastro: liga/desliga o formulário de entrada da vitrine e lista os leads
// (busca, exportar CSV, excluir a pedido da cliente).
// Usada na aba "Pré-cadastro" da tela Loja da Live (./Index.tsx). Banco: tabela `live_leads` (cadastros feitos
// na vitrine pela função `live-shop`); os interruptores gravam em live_shop_settings.features (precadastro, numero_sorte)
// pelo hook useLiveFeatures.

// ===== Seção: Tipos e ajudantes =====
import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useTenant } from '@/hooks/useTenant';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/hooks/use-toast';
import { Download, Search, Trash2 } from 'lucide-react';
import { formatPhone } from '@/lib/live-shop';
import { useLiveFeatures } from './useLiveFeatures';

/** Lead (cadastro) feito na entrada da vitrine. */
type Lead = { id: string; name: string; phone: string; email: string; lucky_number: number | null; created_at: string; updated_at: string };

/** Tamanho da página ao buscar leads (o Supabase devolve no máximo 1000 por vez). */
const PAGE = 1000;
/** Data/hora curta em horário de Brasília. */
const fmtDate = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));

/** Prepara uma célula do CSV: entre aspas, escapando aspas e neutralizando fórmulas do Excel (=, +, -, @). */
function csvCell(v: string) {
  const s = String(v ?? '');
  // evita fórmula no Excel e escapa aspas
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

// ===== Seção: Componente =====
/** Gerenciador de pré-cadastro: interruptores (pré-cadastro e número da sorte), lista de leads com busca, exportação CSV e exclusão. */
export function LiveLeadsManager() {
  const { tenant } = useTenant();
  const { features, loading: loadingFeatures, setFeature } = useLiveFeatures();
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(false);

  /** Carrega TODOS os leads da empresa, de 1000 em 1000, do mais novo para o mais antigo. */
  const load = useCallback(async () => {
    if (!tenant?.id) return;
    setLoading(true);
    const all: Lead[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from('live_leads' as any)
        .select('id, name, phone, email, lucky_number, created_at, updated_at')
        .eq('tenant_id', tenant.id).order('created_at', { ascending: false }).range(from, from + PAGE - 1);
      if (error) { toast({ title: 'Não foi possível carregar os leads', description: error.message, variant: 'destructive' }); break; }
      all.push(...((data as any[]) || []));
      if (!data || data.length < PAGE) break;
    }
    setLeads(all);
    setLoading(false);
  }, [tenant?.id]);

  useEffect(() => { load(); }, [load]);

  // Filtro da busca: nome/e-mail pelo texto; celular e número da sorte pelos dígitos digitados
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    const d = t.replace(/\D/g, '');
    if (!t) return leads;
    return leads.filter((l) => l.name.toLowerCase().includes(t) || l.email.includes(t)
      || (d && (l.phone.includes(d) || (l.lucky_number != null && String(l.lucky_number).includes(d)))));
  }, [leads, q]);

  /** Liga/desliga "precadastro" ou "numero_sorte" em live_shop_settings.features. */
  async function toggle(key: 'precadastro' | 'numero_sorte', on: boolean) {
    setSaving(true);
    try {
      await setFeature(key, on);
      const label = key === 'precadastro' ? 'Pré-cadastro' : 'Número da sorte';
      toast({ title: `${label} ${on ? 'ligado' : 'desligado'}` });
    } catch (e: any) {
      toast({ title: 'Não foi possível salvar', description: e?.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  /** Gera e baixa o CSV (separado por ";", com BOM para o Excel abrir acentos) só com os leads filtrados. */
  function exportCsv() {
    const rows = [['Nome', 'Celular', 'E-mail', 'Número da sorte', 'Cadastrado em', 'Atualizado em'].map(csvCell).join(';')];
    for (const l of filtered) rows.push([l.name, l.phone, l.email, l.lucky_number != null ? String(l.lucky_number).padStart(6, '0') : '', fmtDate(l.created_at), fmtDate(l.updated_at)].map(csvCell).join(';'));
    const blob = new Blob(['﻿' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leads-loja-da-live-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** Exclui um lead depois de confirmar (ex.: a cliente pediu para apagar os dados). */
  async function remove(lead: Lead) {
    if (!window.confirm(`Excluir o cadastro de ${lead.name}? Isso não pode ser desfeito.`)) return;
    const { error } = await supabase.from('live_leads' as any).delete().eq('id', lead.id);
    if (error) { toast({ title: 'Não foi possível excluir', description: error.message, variant: 'destructive' }); return; }
    setLeads((prev) => prev.filter((l) => l.id !== lead.id));
    toast({ title: 'Cadastro excluído' });
  }

  return (
    <div className="space-y-4">
      {/* Card: interruptor do pré-cadastro */}
      <Card className="p-4 flex items-start justify-between gap-4">
        <div>
          <Label htmlFor="ll-precadastro" className="text-base font-semibold">Pré-cadastro na entrada da vitrine</Label>
          <p className="text-sm text-muted-foreground mt-1">
            Ligado: a cliente informa nome, celular e e-mail (com aceite LGPD) antes de ver as ofertas. Cada cadastro vira um lead aqui embaixo.
          </p>
        </div>
        <Switch id="ll-precadastro" checked={features.precadastro === true} disabled={loadingFeatures || saving} onCheckedChange={(on) => toggle('precadastro', on)} />
      </Card>

      {/* Card: interruptor do número da sorte (depende do pré-cadastro ligado) */}
      <Card className="p-4 flex items-start justify-between gap-4">
        <div>
          <Label htmlFor="ll-sorte" className="text-base font-semibold">Número da sorte</Label>
          <p className="text-sm text-muted-foreground mt-1">
            Ligado: ao terminar o pré-cadastro a cliente recebe um número de 6 dígitos, único na sua loja e fixo por celular. Use a lista abaixo para fazer o sorteio.
          </p>
          {features.precadastro !== true && <p className="text-sm text-amber-600 mt-1">Ligue o pré-cadastro para usar o número da sorte.</p>}
        </div>
        <Switch id="ll-sorte" checked={features.precadastro === true && features.numero_sorte === true} disabled={loadingFeatures || saving || features.precadastro !== true} onCheckedChange={(on) => toggle('numero_sorte', on)} />
      </Card>

      {/* Card: lista de leads com busca e exportação */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2 justify-between">
          <h3 className="font-semibold">Leads <span className="text-muted-foreground font-normal">({leads.length})</span></h3>
          <div className="flex gap-2 items-center">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-8 w-56" placeholder="Buscar nome, celular, e-mail ou nº" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <Button variant="outline" onClick={exportCsv} disabled={!filtered.length}><Download className="w-4 h-4 mr-2" />Exportar CSV</Button>
          </div>
        </div>
        {loading ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : !filtered.length ? (
          <p className="text-sm text-muted-foreground">{leads.length ? 'Nenhum lead encontrado nessa busca.' : 'Nenhum lead ainda. Ligue o pré-cadastro e divulgue o link da live.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted-foreground border-b">
                <th className="py-2 pr-3">Nome</th><th className="py-2 pr-3">Celular</th><th className="py-2 pr-3">E-mail</th><th className="py-2 pr-3">Nº da sorte</th><th className="py-2 pr-3">Cadastro</th><th />
              </tr></thead>
              <tbody>
                {filtered.map((l) => (
                  <tr key={l.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">{l.name}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{formatPhone(l.phone)}</td>
                    <td className="py-2 pr-3">{l.email}</td>
                    <td className="py-2 pr-3 font-mono">{l.lucky_number != null ? String(l.lucky_number).padStart(6, '0') : '—'}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(l.created_at)}</td>
                    <td className="py-2 text-right">
                      <Button variant="ghost" size="icon" onClick={() => remove(l)} aria-label={`Excluir ${l.name}`}><Trash2 className="w-4 h-4" /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
