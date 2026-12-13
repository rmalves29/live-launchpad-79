/**
 * Janela "Categorias de produtos" (aberta na tela de Produtos: pages/produtos/Index.tsx).
 * Permite criar, ativar/desativar e excluir categorias da loja, e mostra quantos produtos há em cada uma.
 * Banco: tabela `product_categories` e contagem em `products.category_id`, sempre via supabaseTenant
 * (cliente que já filtra pela loja atual).
 */
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Switch } from '@/components/ui/switch';
import { Loader2, Plus, Trash2, FolderTree } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useConfirmDialog } from '@/hooks/useConfirmDialog';
import { supabaseTenant } from '@/lib/supabase-tenant';

/** Uma categoria como a tela mostra (products_count é calculado aqui, não vem do banco). */
export interface Categoria {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  products_count?: number;
}

/** Propriedades: aberto/fechado, callback para fechar e aviso ao pai quando algo mudou (para recarregar a lista). */
interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged?: () => void;
}

/** Gera o slug da categoria: minúsculas, sem acento, só letras/números separados por hífen ("Anéis Promo" -> "aneis-promo"). */
const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

/** Diálogo de gerenciamento das categorias da loja. */
export default function CategoriasManagerDialog({ open, onOpenChange, onChanged }: Props) {
  const { toast } = useToast();
  const { confirm, confirmDialogElement } = useConfirmDialog();
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<Categoria[]>([]);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  // ===== Seção: Carregar categorias e contagem de produtos =====
  const load = async () => {
    setLoading(true);
    try {
      const { data, error } = await (supabaseTenant as any)
        .from('product_categories')
        .select('id, name, slug, is_active')
        .order('name', { ascending: true });
      if (error) throw error;

      // Conta produtos por categoria
      const ids = (data || []).map((c: any) => c.id);
      let counts: Record<string, number> = {};
      if (ids.length) {
        // ATENÇÃO: esta consulta não tem limite/paginação; com mais de 1000 produtos o Supabase corta o resultado e a contagem fica menor que a real.
        const { data: prods } = await (supabaseTenant as any)
          .from('products')
          .select('category_id')
          .in('category_id', ids);
        (prods || []).forEach((p: any) => {
          if (p.category_id) counts[p.category_id] = (counts[p.category_id] || 0) + 1;
        });
      }

      setItems((data || []).map((c: any) => ({ ...c, products_count: counts[c.id] || 0 })));
    } catch (e: any) {
      console.error(e);
      toast({ title: 'Erro', description: e?.message || 'Falha ao carregar categorias', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  // Recarrega sempre que o diálogo é aberto
  useEffect(() => {
    if (open) load();
  }, [open]);

  // ===== Seção: Ações (criar, ativar/desativar, excluir) =====
  /** Cria a categoria com o nome digitado (slug gerado automaticamente) na loja atual. */
  const handleCreate = async () => {
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    try {
      const tenantId = (supabaseTenant as any).getTenantId?.();
      const { error } = await (supabaseTenant as any)
        .from('product_categories')
        .insert({ name, slug: slugify(name), tenant_id: tenantId, is_active: true });
      if (error) throw error;
      setNewName('');
      await load();
      onChanged?.();
      toast({ title: 'Categoria criada' });
    } catch (e: any) {
      toast({ title: 'Erro', description: e?.message || 'Falha ao criar', variant: 'destructive' });
    } finally {
      setCreating(false);
    }
  };

  /** Liga/desliga a categoria. */
  const handleToggle = async (cat: Categoria) => {
    try {
      const { error } = await (supabaseTenant as any)
        .from('product_categories')
        .update({ is_active: !cat.is_active })
        .eq('id', cat.id);
      if (error) throw error;
      await load();
      onChanged?.();
    } catch (e: any) {
      toast({ title: 'Erro', description: e?.message || 'Falha ao atualizar', variant: 'destructive' });
    }
  };

  /** Pergunta confirmação e exclui a categoria. */
  const handleDelete = async (cat: Categoria) => {
    const ok = await confirm({
      description: `Excluir categoria "${cat.name}"? Os produtos vinculados ficarão sem categoria.`,
      confirmText: 'Excluir',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      const { error } = await (supabaseTenant as any)
        .from('product_categories')
        .delete()
        .eq('id', cat.id);
      if (error) throw error;
      await load();
      onChanged?.();
      toast({ title: 'Categoria removida' });
    } catch (e: any) {
      toast({ title: 'Erro', description: e?.message || 'Falha ao excluir', variant: 'destructive' });
    }
  };

  // ===== Seção: Tela =====
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderTree className="h-5 w-5 text-primary" />
              Categorias de produtos
            </DialogTitle>
            <DialogDescription>
              Use categorias para agrupar produtos (ex: "Anéis", "Promo") e aplicar promoções em lote.
            </DialogDescription>
          </DialogHeader>

          {/* Campo para criar nova categoria */}
          <div className="flex gap-2 py-2">
            <Input
              placeholder="Nova categoria (ex: Anéis)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreate();
              }}
            />
            <Button onClick={handleCreate} disabled={creating || !newName.trim()}>
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              <span className="ml-2">Criar</span>
            </Button>
          </div>

          {/* Lista: carregando, vazia ou tabela de categorias */}
          <div className="flex-1 overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin mr-2" /> Carregando...
              </div>
            ) : items.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground text-sm">
                Nenhuma categoria criada ainda.
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nome</TableHead>
                    <TableHead className="w-[120px]">Produtos</TableHead>
                    <TableHead className="w-[100px]">Ativa</TableHead>
                    <TableHead className="w-[80px] text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell>{c.products_count}</TableCell>
                      <TableCell>
                        <Switch checked={c.is_active} onCheckedChange={() => handleToggle(c)} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button variant="ghost" size="sm" onClick={() => handleDelete(c)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </DialogContent>
      </Dialog>
      {/* Diálogo de confirmação usado na exclusão */}
      {confirmDialogElement}
    </>
  );
}
