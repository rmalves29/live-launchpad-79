import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, ShoppingBag, User, Package, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { useDebounce } from '@/hooks/useDebounce';
import { useTenant } from '@/hooks/useTenant';
import { formatCurrency } from '@/lib/utils';
import { formatPhoneForDisplay } from '@/lib/phone-utils';

type Resultado = {
  key: string;
  tipo: 'pedido' | 'cliente' | 'produto';
  titulo: string;
  detalhe: string;
  destino: string;
};

const GRUPOS: { tipo: Resultado['tipo']; label: string; Icon: typeof Search }[] = [
  { tipo: 'pedido', label: 'Pedidos', Icon: ShoppingBag },
  { tipo: 'cliente', label: 'Clientes', Icon: User },
  { tipo: 'produto', label: 'Produtos', Icon: Package },
];

// O termo entra dentro de um filtro .or() do PostgREST: vírgula, parênteses e curingas quebrariam o filtro
const limpar = (t: string) => t.replace(/[,()%*\\"]/g, ' ').replace(/\s+/g, ' ').trim();

async function buscar(termo: string): Promise<Resultado[]> {
  const t = limpar(termo).replace(/^[#@]/, '');
  if (t.length < 2) return [];
  const digitos = t.replace(/\D/g, '');
  const soNumero = /^\d+$/.test(t);

  const pedidosQ = supabaseTenant
    .from('orders')
    .select('id, customer_name, customer_phone, total_amount, is_paid, is_cancelled')
    .or(
      soNumero
        ? `id.eq.${t},customer_phone.ilike.%${t}%`
        : digitos.length >= 4
          ? `customer_name.ilike.%${t}%,customer_phone.ilike.%${digitos}%`
          : `customer_name.ilike.%${t}%`,
    )
    .order('created_at', { ascending: false })
    .limit(5);

  const clientesQ = supabaseTenant
    .from('customers')
    .select('id, name, phone, instagram')
    .or(
      [`name.ilike.%${t}%`, `instagram.ilike.%${t}%`, digitos.length >= 4 ? `phone.ilike.%${digitos}%` : '']
        .filter(Boolean)
        .join(','),
    )
    .limit(5);

  const produtosQ = supabaseTenant
    .from('products')
    .select('id, name, code, price, stock')
    .or(`name.ilike.%${t}%,code.ilike.%${t}%`)
    .limit(5);

  const [pedidos, clientes, produtos] = await Promise.all([pedidosQ, clientesQ, produtosQ]);
  const out: Resultado[] = [];

  for (const p of (pedidos.data || []) as any[]) {
    const situacao = p.is_cancelled ? 'Cancelado' : p.is_paid ? 'Pago' : 'Aguardando pagamento';
    out.push({
      key: `pedido-${p.id}`,
      tipo: 'pedido',
      titulo: `#${p.id} · ${p.customer_name || formatPhoneForDisplay(p.customer_phone || '')}`,
      detalhe: `${formatCurrency(p.total_amount)} · ${situacao}`,
      destino: `/pedidos?busca=${p.id}`,
    });
  }
  for (const c of (clientes.data || []) as any[]) {
    out.push({
      key: `cliente-${c.id}`,
      tipo: 'cliente',
      titulo: c.name || formatPhoneForDisplay(c.phone || ''),
      detalhe: [c.phone ? formatPhoneForDisplay(c.phone) : '', c.instagram ? `@${String(c.instagram).replace(/^@/, '')}` : '']
        .filter(Boolean)
        .join(' · '),
      destino: `/clientes?busca=${encodeURIComponent(c.phone || c.name || '')}`,
    });
  }
  for (const pr of (produtos.data || []) as any[]) {
    out.push({
      key: `produto-${pr.id}`,
      tipo: 'produto',
      titulo: `${pr.code} · ${pr.name}`,
      detalhe: `${formatCurrency(pr.price)} · estoque ${pr.stock ?? 0}`,
      destino: `/produtos?busca=${encodeURIComponent(pr.code || pr.name || '')}`,
    });
  }
  return out;
}

/** Busca geral: acha pedido, cliente ou produto de qualquer tela. Abre pelo botão ou por Ctrl+K. */
export function GlobalSearch({ compact = false }: { compact?: boolean }) {
  const navigate = useNavigate();
  const { tenant } = useTenant();
  const [open, setOpen] = useState(false);
  const [termo, setTermo] = useState('');
  const debounced = useDebounce(termo, 300);
  const [resultados, setResultados] = useState<Resultado[]>([]);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) {
      setTermo('');
      setResultados([]);
      setErro(false);
    }
  }, [open]);

  useEffect(() => {
    const meu = ++seq.current;
    if (!open || limpar(debounced).length < 2) {
      setResultados([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setErro(false);
    buscar(debounced)
      .then((r) => {
        if (seq.current !== meu) return;
        setResultados(r);
        setAtivo(0);
      })
      .catch(() => {
        if (seq.current === meu) setErro(true);
      })
      .finally(() => {
        if (seq.current === meu) setLoading(false);
      });
  }, [debounced, open]);

  if (!tenant) return null;

  const ir = (r: Resultado) => {
    setOpen(false);
    navigate(r.destino);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAtivo((i) => Math.min(i + 1, resultados.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAtivo((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && resultados[ativo]) {
      e.preventDefault();
      ir(resultados[ativo]);
    }
  };

  const digitando = termo !== debounced;
  const termoCurto = limpar(termo).length < 2;

  return (
    <>
      {compact ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Buscar pedido, cliente ou produto"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[#374151] hover:bg-[#f3f4f6]"
        >
          <Search className="h-5 w-5" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mr-auto flex h-9 w-full max-w-[340px] items-center gap-2 rounded-md border border-[#e5e7eb] bg-[#f9fafb] px-3 text-left text-[13px] text-[#6b7280] hover:border-[#c7d2fe] hover:bg-white"
        >
          <Search className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate">Buscar pedido, cliente ou produto</span>
          <kbd className="rounded border border-[#e5e7eb] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#9ca3af]">Ctrl K</kbd>
        </button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-[12%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0">
          <DialogTitle className="sr-only">Busca geral</DialogTitle>
          <div className="flex items-center gap-2 border-b border-[#e5e7eb] px-4">
            {loading || digitando ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#9ca3af]" />
            ) : (
              <Search className="h-4 w-4 shrink-0 text-[#9ca3af]" />
            )}
            <input
              autoFocus
              value={termo}
              onChange={(e) => setTermo(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Nº do pedido, nome, telefone, @ ou código do produto"
              className="h-12 w-full bg-transparent pr-8 text-[15px] outline-none placeholder:text-[#9ca3af]"
            />
          </div>

          <div className="max-h-[60vh] overflow-y-auto p-2">
            {termoCurto ? (
              <p className="px-3 py-6 text-center text-sm text-[#6b7280]">Digite pelo menos 2 letras ou números.</p>
            ) : erro ? (
              <p className="px-3 py-6 text-center text-sm text-red-600">Não foi possível buscar agora. Tente de novo.</p>
            ) : resultados.length === 0 && !loading && !digitando ? (
              <p className="px-3 py-6 text-center text-sm text-[#6b7280]">Nada encontrado para “{termo.trim()}”.</p>
            ) : (
              GRUPOS.map(({ tipo, label, Icon }) => {
                const itens = resultados.filter((r) => r.tipo === tipo);
                if (!itens.length) return null;
                return (
                  <div key={tipo} className="mb-1">
                    <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[#9ca3af]">{label}</p>
                    {itens.map((r) => {
                      const idx = resultados.indexOf(r);
                      return (
                        <button
                          key={r.key}
                          type="button"
                          onClick={() => ir(r)}
                          onMouseEnter={() => setAtivo(idx)}
                          className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left ${idx === ativo ? 'bg-[#eef2ff]' : ''}`}
                        >
                          <Icon className="h-4 w-4 shrink-0 text-[#6366f1]" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-[#111827]">{r.titulo}</span>
                            {r.detalhe && <span className="block truncate text-xs text-[#6b7280]">{r.detalhe}</span>}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default GlobalSearch;
