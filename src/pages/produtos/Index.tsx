import { confirmar } from '@/lib/confirmar';
import { useState, useEffect } from 'react';
import { useDebounce } from '@/hooks/useDebounce';
import { useBuscaParam } from '@/hooks/useBuscaParam';
import { ListSkeleton } from '@/components/ui/list-skeleton';
import { FieldError, fieldErrorClass } from '@/components/ui/field-error';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { useConfirmDialog } from '@/hooks/useConfirmDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import { Loader2, Plus, Edit, Trash2, Upload, X, Search, Package, Download, FileSpreadsheet, Tags, FolderTree, Layers, Copy } from 'lucide-react';
import PrintLabelsDialog from '@/components/tenant/PrintLabelsDialog';
import CategoriasManagerDialog from '@/components/produtos/CategoriasManagerDialog';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { useAuth } from '@/hooks/useAuth';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import { formatCurrency } from '@/lib/utils';
import * as XLSX from 'xlsx';

interface Categoria {
  id: string;
  name: string;
  is_active: boolean;
}

interface Product {
  id: number;
  code: string;
  name: string;
  price: number;
  promotional_price?: number | null;
  observation?: string | null;
  sku_erp?: string | null;
  stock: number;
  color?: string;
  size?: string;
  image_url?: string;
  is_active: boolean;
  is_live: boolean;
  sale_type: 'LIVE' | 'BAZAR' | 'AMBOS';
  category_id?: string | null;
  parent_product_id?: number | null;
}

interface VariationRow {
  id?: number;
  color: string;
  size: string;
  code: string;
  price: string;
  promotional_price: string;
  stock: string;
}

const PRESET_SIZES = ['PP', 'P', 'M', 'G', 'GG'] as const;
const padVar = (n: number) => String(n).padStart(2, '0');
const buildVariationCode = (parentCode: string, index: number) =>
  `${(parentCode || '').trim()}-${padVar(index + 1)}`;
const variationLabel = (v: { color?: string; size?: string }) =>
  [v.color?.trim(), v.size?.trim()].filter(Boolean).join(' / ');

interface ImportRow {
  codigo: string;
  nome: string;
  preco: number;
  preco_promocional?: number;
  observacao?: string;
  sku_erp?: string;
  estoque?: number;
  cor?: string;
  tamanho?: string;
  tipo_venda?: string;
  imagem_url?: string;
}

const Produtos = () => {
  const { toast } = useToast();
  const { confirm, confirmDialogElement } = useConfirmDialog();
  const { profile } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 300);
  useBuscaParam(setSearchTerm); // veio da busca geral do topo
  // true depois de tentar salvar com campo obrigatório vazio: liga os avisos embaixo de cada campo
  const [showRequired, setShowRequired] = useState(false);
  useEffect(() => { if (!isDialogOpen) setShowRequired(false); }, [isDialogOpen]);
  const [selectedProducts, setSelectedProducts] = useState<number[]>([]);
  const [saleTypeFilter, setSaleTypeFilter] = useState<'ALL' | 'LIVE' | 'BAZAR'>('ALL');
  const [importing, setImporting] = useState(false);
  const [isLabelsOpen, setIsLabelsOpen] = useState(false);
  const [isCategoriasOpen, setIsCategoriasOpen] = useState(false);
  
  // Paginação
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [categoriaFilter, setCategoriaFilter] = useState<string>('ALL');
  const [bulkCategoryValue, setBulkCategoryValue] = useState<string>('');
  const [assigningCategory, setAssigningCategory] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [importUpdateOnly, setImportUpdateOnly] = useState(false);
  const [importResults, setImportResults] = useState<{
    updated: number;
    inserted: number;
    insertedCodes: string[];
    notFoundUpdateOnly: string[];
    errors: string[];
    skipped: number;
    skippedDetails: string[];
  } | null>(null);

  const [formData, setFormData] = useState({
    code: '',
    sku_erp: '',
    name: '',
    price: '',
    promotional_price: '',
    observation: '',
    stock: '',
    color: '',
    size: '',
    image_url: '',
    is_active: true,
    is_live: false,
    sale_type_bazar: true,
    sale_type_live: false
  });
  const [variations, setVariations] = useState<VariationRow[]>([]);
  const [variationCounts, setVariationCounts] = useState<Record<number, number>>({});
  const [childrenByParent, setChildrenByParent] = useState<Record<number, Product[]>>({});
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  // Aguarda o tenant estar definido antes de carregar produtos
  useEffect(() => {
    const currentTenantId = (supabaseTenant as any).getTenantId?.();
    if (currentTenantId) {
      loadProducts();
      loadCategorias();
    } else {
      // Verificar novamente após um breve delay (tenant pode estar carregando)
      const checkTenant = setInterval(() => {
        const tenantId = (supabaseTenant as any).getTenantId?.();
        if (tenantId) {
          clearInterval(checkTenant);
          loadProducts();
          loadCategorias();
        }
      }, 100);
      
      // Limpar intervalo após 5 segundos se tenant não carregar
      setTimeout(() => {
        clearInterval(checkTenant);
        setLoading(false);
      }, 5000);
      
      return () => clearInterval(checkTenant);
    }
  }, []);

  // Resetar paginação quando filtros mudam
  useEffect(() => {
    setPage(1);
  }, [debouncedSearchTerm, saleTypeFilter, categoriaFilter]);

  const loadCategorias = async () => {
    try {
      const { data, error } = await (supabaseTenant as any)
        .from('product_categories')
        .select('id, name, is_active')
        .order('name', { ascending: true });
      if (error) throw error;
      setCategorias((data || []) as Categoria[]);
    } catch (e) {
      console.warn('[Produtos] Falha ao carregar categorias:', e);
    }
  };

  const loadProducts = async () => {
    const currentTenantId = (supabaseTenant as any).getTenantId?.();
    console.log('🔍 [Produtos] Carregando produtos para tenant:', currentTenantId);
    
    try {
      setLoading(true);
      // ATENÇÃO: mesmo com range grande, o PostgREST pode impor um max-rows (comum: 1000).
      // Então buscamos em páginas de 1000 e concatenamos até acabar.
      // O teto era 9.999: loja com mais produtos que isso deixava de ver (e de achar na busca) os mais antigos.
      const pageSize = 1000;
      const maxTotal = 100000;

      let all: Product[] = [];
      let from = 0;
      let totalCount: number | null = null;

      while (all.length < maxTotal) {
        const to = Math.min(from + pageSize - 1, maxTotal - 1);

        const { data, error, count } = await supabaseTenant
          .from('products')
          .select('*', { count: from === 0 ? 'exact' : undefined })
          .order('created_at', { ascending: false })
          .order('id', { ascending: false }) // desempate: importação em massa grava vários no mesmo instante
          .range(from, to);

        if (error) throw error;
        if (from === 0) totalCount = count ?? null;

        const chunk = (data ?? []) as Product[];
        all = all.concat(chunk);

        // Se veio menos do que pageSize, acabou.
        if (chunk.length < pageSize) break;

        from += pageSize;
      }

      console.log(
        '📦 [Produtos] Produtos carregados:',
        all.length,
        '| count(exact):',
        totalCount,
        '| pagesize:',
        pageSize
      );

      // Separa filhos (variações) dos pais para exibir só os pais na lista
      const parents = all.filter((p) => !p.parent_product_id);
      const counts: Record<number, number> = {};
      const stockSum: Record<number, number> = {};
      const childMap: Record<number, Product[]> = {};
      for (const p of all) {
        if (p.parent_product_id) {
          counts[p.parent_product_id] = (counts[p.parent_product_id] || 0) + 1;
          stockSum[p.parent_product_id] = (stockSum[p.parent_product_id] || 0) + (p.stock || 0);
          (childMap[p.parent_product_id] ||= []).push(p);
        }
      }
      // Sobrescreve o estoque do pai com a soma das variações (quando houver)
      const parentsWithSum = parents.map((p) =>
        counts[p.id] > 0 ? { ...p, stock: stockSum[p.id] || 0 } : p
      );
      setVariationCounts(counts);
      setChildrenByParent(childMap);
      setProducts(parentsWithSum);
    } catch (error: any) {
      console.error('Error loading products:', error);
      toast({
        title: 'Erro',
        description: error?.message || 'Erro ao carregar produtos',
        variant: 'destructive'
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!formData.code || !formData.name || !formData.price) {
      setShowRequired(true);
      toast({
        title: 'Falta preencher',
        description: [!formData.code && 'Código', !formData.name && 'Nome', !formData.price && 'Preço'].filter(Boolean).join(', '),
        variant: 'destructive'
      });
      return;
    }
    setShowRequired(false);

    if (!formData.sale_type_bazar && !formData.sale_type_live) {
      toast({
        title: 'Erro',
        description: 'Selecione pelo menos um tipo de venda',
        variant: 'destructive'
      });
      return;
    }

    // Garantir que um tenant esteja definido no cliente multi-tenant
    const currentTenantId = (supabaseTenant as any).getTenantId?.();
    if (!currentTenantId) {
      toast({
        title: 'Defina a empresa',
        description: 'Acesse pelo subdomínio da empresa ou selecione um tenant no simulador.',
        variant: 'destructive'
      });
      return;
    }

    try {
      setUploading(true);
      
      let imageUrl = formData.image_url || null;
      
      // Upload new image if selected
      if (selectedFile) {
        imageUrl = await uploadImage(selectedFile);
      }

      // Determinar sale_type baseado nos checkboxes
      let saleType: 'BAZAR' | 'LIVE' | 'AMBOS' = 'BAZAR';
      if (formData.sale_type_bazar && formData.sale_type_live) {
        saleType = 'AMBOS';
      } else if (formData.sale_type_live) {
        saleType = 'LIVE';
      } else {
        saleType = 'BAZAR';
      }

      // Validar variações
      const cleanVariations = variations
        .map((v) => ({ ...v, color: v.color.trim(), size: v.size.trim(), code: v.code.trim() }))
        .filter((v) => v.color || v.size || v.code);
      const hasVars = cleanVariations.length > 0;
      for (const v of cleanVariations) {
        if (!v.color && !v.size) {
          throw new Error('Cada variação precisa de cor e/ou tamanho.');
        }
        if (!v.code) {
          throw new Error(`Variação "${variationLabel(v)}" está sem código.`);
        }
        if (!v.price || isNaN(parseFloat(v.price))) {
          throw new Error(`Variação "${variationLabel(v)}" está sem preço válido.`);
        }
      }
      const varPairs = cleanVariations.map((v) => `${v.color.toLowerCase()}|${v.size.toLowerCase()}`);
      if (new Set(varPairs).size !== varPairs.length) {
        throw new Error('Há variações repetidas (mesma cor e tamanho).');
      }
      const varCodes = cleanVariations.map((v) => v.code.toLowerCase());
      if (new Set(varCodes).size !== varCodes.length) {
        throw new Error('Há códigos de variação duplicados.');
      }

      const productData = {
        code: formData.code,
        sku_erp: formData.sku_erp.trim() || null,
        name: formData.name,
        price: parseFloat(formData.price),
        promotional_price: formData.promotional_price ? parseFloat(formData.promotional_price) : null,
        observation: formData.observation.trim() || null,
        // Quando há variações, o estoque real fica nas variações; o pai vira "template"
        stock: hasVars ? 0 : (parseInt(formData.stock) || 0),
        // Com variações, cor e tamanho ficam em cada variação (filho), não no pai
        color: hasVars ? null : formData.color || null,
        size: hasVars ? null : formData.size || null,
        image_url: imageUrl,
        // Respeita a escolha do usuário — o pai pode ficar ativo mesmo com variações
        is_active: formData.is_active,
        is_live: formData.is_live,
        sale_type: saleType
      };

      let parentId: number | null = editingProduct?.id ?? null;

      if (editingProduct) {
        const { error } = await supabaseTenant
          .from('products')
          .update(productData)
          .eq('id', editingProduct.id);
        if (error) throw error;
      } else {
        const { data: inserted, error } = await supabaseTenant
          .from('products')
          .insert([productData])
          .select('id')
          .single();
        if (error) throw error;
        parentId = (inserted as any)?.id ?? null;
      }

      // Sincronizar variações (produtos-filhos)
      if (parentId) {
        // Buscar filhos existentes
        const { data: existingChildren, error: exErr } = await supabaseTenant
          .from('products')
          .select('id')
          .eq('parent_product_id', parentId);
        if (exErr) throw exErr;

        const keepIds = new Set(cleanVariations.map((v) => v.id).filter(Boolean) as number[]);
        const toDelete = (existingChildren || [])
          .map((c: any) => c.id as number)
          .filter((id) => !keepIds.has(id));

        if (toDelete.length > 0) {
          const { error: delErr } = await supabaseTenant
            .from('products')
            .delete()
            .in('id', toDelete);
          if (delErr) throw delErr;
        }

        for (const v of cleanVariations) {
          const childData: any = {
            tenant_id: currentTenantId,
            parent_product_id: parentId,
            code: v.code,
            name: `${formData.name} - ${variationLabel(v)}`,
            price: parseFloat(v.price),
            promotional_price: v.promotional_price ? parseFloat(v.promotional_price) : null,
            observation: formData.observation.trim() || null,
            stock: parseInt(v.stock) || 0,
            color: v.color || null,
            size: v.size || null,
            image_url: imageUrl,
            is_active: formData.is_active,
            is_live: formData.is_live,
            sale_type: saleType,
            category_id: (editingProduct as any)?.category_id ?? null,
          };
          if (v.id) {
            const { error: uErr } = await supabaseTenant
              .from('products')
              .update(childData)
              .eq('id', v.id);
            if (uErr) throw uErr;
          } else {
            const { error: iErr } = await supabaseTenant
              .from('products')
              .insert([childData]);
            if (iErr) throw iErr;
          }
        }
      }

      toast({
        title: editingProduct ? 'Produto atualizado' : 'Produto cadastrado',
        description: hasVars
          ? `${productData.code} salvo com ${cleanVariations.length} variação(ões).`
          : `${productData.code} salvo com sucesso.`,
      });

      setIsDialogOpen(false);
      setEditingProduct(null);
      setFormData({
        code: '',
        sku_erp: '',
        name: '',
        price: '',
        promotional_price: '',
        observation: '',
        stock: '',
        color: '',
        size: '',
        image_url: '',
        is_active: true,
        is_live: false,
        sale_type_bazar: true,
        sale_type_live: false
      });
      setVariations([]);
      setSelectedFile(null);
      loadProducts();
    } catch (error: any) {
      console.error('Error saving product:', error);
      toast({
        title: 'Erro',
        description: error.message || 'Erro ao salvar produto',
        variant: 'destructive'
      });
    } finally {
      setUploading(false);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      // Validate file size (max 5MB)
      if (file.size > 5 * 1024 * 1024) {
        toast({
          title: 'Erro',
          description: 'Arquivo muito grande. Máximo 5MB.',
          variant: 'destructive'
        });
        return;
      }
      
      // Validate file type
      if (!file.type.startsWith('image/')) {
        toast({
          title: 'Erro',
          description: 'Selecione apenas arquivos de imagem.',
          variant: 'destructive'
        });
        return;
      }
      
      setSelectedFile(file);
    }
  };

  const uploadImage = async (file: File): Promise<string | null> => {
    try {
      const fileExt = file.name.split('.').pop();
      const fileName = `${Date.now()}-${Math.random().toString(36).substring(2)}.${fileExt}`;
      const filePath = `products/${fileName}`;

      const { data, error } = await supabaseTenant.storage
        .from('product-images')
        .upload(filePath, file);

      if (error) throw error;

      const { data: urlData } = supabaseTenant.storage
        .from('product-images')
        .getPublicUrl(filePath);

      return urlData.publicUrl;
    } catch (error) {
      console.error('Error uploading image:', error);
      throw error;
    }
  };

  const handleEdit = async (product: Product) => {
    setEditingProduct(product);
    const saleType = product.sale_type || 'BAZAR';
    setFormData({
        code: product.code,
        sku_erp: (product as any).sku_erp || '',
        name: product.name,
        price: product.price.toString(),
        promotional_price: product.promotional_price?.toString() || '',
        observation: product.observation || '',
        stock: product.stock.toString(),
        color: product.color || '',
        size: product.size || '',
        image_url: product.image_url || '',
        is_active: product.is_active,
        is_live: !!product.is_live,
        sale_type_bazar: saleType === 'BAZAR' || saleType === 'AMBOS',
        sale_type_live: saleType === 'LIVE' || saleType === 'AMBOS'
    });
    setSelectedFile(null);
    setVariations([]);

    // Carrega variações do produto (se houver)
    try {
      const { data: children, error } = await supabaseTenant
        .from('products')
        .select('id, code, color, size, price, promotional_price, stock')
        .eq('parent_product_id', product.id)
        .order('id', { ascending: true });
      if (error) throw error;
      if (children && children.length > 0) {
        setVariations(
          (children as any[]).map((c) => ({
            id: c.id,
            color: c.color || '',
            size: c.size || '',
            code: c.code,
            price: c.price?.toString() ?? '',
            promotional_price: c.promotional_price?.toString() ?? '',
            stock: c.stock?.toString() ?? '0',
          }))
        );
      }
    } catch (e) {
      console.warn('[Produtos] Falha ao carregar variações:', e);
    }

    setIsDialogOpen(true);
  };

  // Helpers de variações
  const addVariation = (size: string = '', color: string = '') => {
    const trimmed = size.trim().toUpperCase();
    const trimmedColor = color.trim();
    if (
      (trimmed || trimmedColor) &&
      variations.some(
        (v) => v.size.trim().toUpperCase() === trimmed && v.color.trim().toLowerCase() === trimmedColor.toLowerCase()
      )
    ) {
      toast({ title: 'Variação já adicionada', description: variationLabel({ color: trimmedColor, size: trimmed }) });
      return;
    }
    const newIndex = variations.length;
    setVariations([
      ...variations,
      {
        color: trimmedColor,
        size: trimmed,
        code: buildVariationCode(formData.code, newIndex),
        price: formData.price,
        promotional_price: formData.promotional_price,
        stock: '0',
      },
    ]);
  };

  const updateVariation = (index: number, patch: Partial<VariationRow>) => {
    setVariations((prev) => prev.map((v, i) => (i === index ? { ...v, ...patch } : v)));
  };

  const removeVariation = (index: number) => {
    setVariations((prev) => prev.filter((_, i) => i !== index));
  };

  // Regenera códigos automáticos quando o código do pai muda
  useEffect(() => {
    if (variations.length === 0) return;
    setVariations((prev) =>
      prev.map((v, i) => ({ ...v, code: buildVariationCode(formData.code, i) }))
    );
     
  }, [formData.code]);


  const handleDelete = async (id: number) => {
    const confirmed = await confirm({
      description: 'Deseja excluir este produto?',
      confirmText: 'Excluir',
      variant: 'destructive',
    });
    if (!confirmed) return;

    try {
      const { error } = await supabaseTenant
        .from('products')
        .delete()
        .eq('id', id);

      if (error) throw error;

      toast({
        title: 'Produto excluído',
        description: 'Produto removido com sucesso'
      });
      
      loadProducts();
    } catch (error: any) {
      console.error('Error deleting product:', error);
      toast({
        title: 'Erro',
        description: error?.message || 'Erro ao excluir produto',
        variant: 'destructive'
      });
    }
  };

  const handleDuplicate = async (product: Product) => {
    const currentTenantId = (supabaseTenant as any).getTenantId?.();
    if (!currentTenantId) {
      toast({
        title: 'Selecione uma empresa',
        description: 'Acesse pelo subdomínio ou selecione um tenant no simulador.',
        variant: 'destructive',
      });
      return;
    }

    try {
      const match = (product.code || '').match(/^(.*?)(\d+)$/);
      const prefix = match ? match[1] : (product.code || '');
      const padLen = match ? match[2].length : 0;

      let maxNum = 0;
      for (const p of products) {
        const m = (p.code || '').match(/^(.*?)(\d+)$/);
        if (!m) continue;
        if (m[1].toLowerCase() !== prefix.toLowerCase()) continue;
        const n = parseInt(m[2], 10);
        if (!isNaN(n) && n > maxNum) maxNum = n;
      }
      const originalNum = match ? parseInt(match[2], 10) : 0;
      const nextNum = Math.max(maxNum, originalNum) + 1;
      const newCode = `${prefix}${String(nextNum).padStart(padLen, '0')}`;

      const newProduct: any = {
        tenant_id: currentTenantId,
        code: newCode,
        name: `${product.name} (Cópia)`,
        price: product.price,
        promotional_price: product.promotional_price ?? null,
        observation: product.observation ?? null,
        sku_erp: (product as any).sku_erp ?? null,
        stock: product.stock ?? 0,
        color: product.color ?? null,
        size: product.size ?? null,
        image_url: product.image_url ?? null,
        is_active: product.is_active,
        is_live: product.is_live,
        sale_type: product.sale_type || 'BAZAR',
        category_id: product.category_id ?? null,
      };

      const { error } = await supabaseTenant.from('products').insert([newProduct]);
      if (error) throw error;

      toast({
        title: 'Produto duplicado',
        description: `Novo código: ${newCode}`,
      });
      loadProducts();
    } catch (error: any) {
      console.error('Error duplicating product:', error);
      toast({
        title: 'Erro ao duplicar',
        description: error?.message || 'Não foi possível duplicar o produto',
        variant: 'destructive',
      });
    }
  };

  const handleDeleteSelected = async () => {
    if (selectedProducts.length === 0) {
      toast({
        title: 'Nenhum produto selecionado',
        description: 'Selecione pelo menos um produto para deletar',
        variant: 'destructive'
      });
      return;
    }

    const confirmed = await confirm({
      description: `Deseja excluir ${selectedProducts.length} produto(s)?`,
      confirmText: 'Excluir',
      variant: 'destructive',
    });
    if (!confirmed) return;

    try {
      const { error } = await supabaseTenant
        .from('products')
        .delete()
        .in('id', selectedProducts);

      if (error) throw error;

      toast({
        title: 'Produtos excluídos',
        description: `${selectedProducts.length} produto(s) removido(s) com sucesso`
      });
      
      setSelectedProducts([]);
      loadProducts();
    } catch (error: any) {
      console.error('Error deleting products:', error);
      toast({
        title: 'Erro',
        description: error?.message || 'Erro ao excluir produtos',
        variant: 'destructive'
      });
    }
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedProducts(paginatedProducts.map(p => p.id));
    } else {
      setSelectedProducts([]);
    }
  };

  const handleSelectProduct = (productId: number, checked: boolean) => {
    if (checked) {
      setSelectedProducts([...selectedProducts, productId]);
    } else {
      setSelectedProducts(selectedProducts.filter(id => id !== productId));
    }
  };

  const handleAssignCategory = async (categoryIdValue: string) => {
    if (selectedProducts.length === 0) return;
    // "__none__" significa remover categoria (set null)
    const newCategoryId = categoryIdValue === '__none__' ? null : categoryIdValue;
    const targetName =
      newCategoryId === null
        ? 'sem categoria'
        : categorias.find((c) => c.id === newCategoryId)?.name || 'categoria';

    const confirmed = await confirm({
      description: `Aplicar "${targetName}" a ${selectedProducts.length} produto(s)?`,
      confirmText: 'Aplicar',
    });
    if (!confirmed) return;

    setAssigningCategory(true);
    try {
      const { error } = await (supabaseTenant as any)
        .from('products')
        .update({ category_id: newCategoryId })
        .in('id', selectedProducts);
      if (error) throw error;

      toast({
        title: 'Categoria atualizada',
        description: `${selectedProducts.length} produto(s) atualizado(s).`,
      });
      setBulkCategoryValue('');
      setSelectedProducts([]);
      loadProducts();
    } catch (e: any) {
      console.error('Erro ao atribuir categoria:', e);
      toast({
        title: 'Erro',
        description: e?.message || 'Falha ao atribuir categoria',
        variant: 'destructive',
      });
    } finally {
      setAssigningCategory(false);
    }
  };

  const filteredProducts = products.filter(product => {
    const term = debouncedSearchTerm.toLowerCase().trim();
    const matchesSearch =
      !term ||
      product.name.toLowerCase().includes(term) ||
      product.code.toLowerCase().includes(term) ||
      (product.sku_erp || '').toLowerCase().includes(term) ||
      (childrenByParent[product.id] || []).some(
        (c) =>
          c.code.toLowerCase().includes(term) ||
          c.name.toLowerCase().includes(term) ||
          (c.sku_erp || '').toLowerCase().includes(term)
      );
    const matchesType = saleTypeFilter === 'ALL' || 
      product.sale_type === saleTypeFilter || 
      (product.sale_type === 'AMBOS' && (saleTypeFilter === 'BAZAR' || saleTypeFilter === 'LIVE'));
    const matchesCategoria =
      categoriaFilter === 'ALL' ||
      (categoriaFilter === '__none__' ? !product.category_id : product.category_id === categoriaFilter);
    return matchesSearch && matchesType && matchesCategoria;
  });

  // Paginação
  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedProducts = filteredProducts.slice((safePage - 1) * pageSize, safePage * pageSize);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL'
    }).format(value);
  };

  // Exportar produtos para Excel
  const handleExportProducts = () => {
    const dataToExport = (filteredProducts.length > 0 ? filteredProducts : products).map(p => ({
      codigo: p.code,
      nome: p.name,
      preco: p.price,
      preco_promocional: p.promotional_price || '',
      observacao: p.observation || '',
      sku_erp: p.sku_erp || '',
      estoque: p.stock,
      cor: p.color || '',
      tamanho: p.size || '',
      tipo_venda: p.sale_type || 'BAZAR',
      ativo: p.is_active ? 'Sim' : 'Não',
      imagem_url: p.image_url || '',
    }));

    if (dataToExport.length === 0) {
      toast({
        title: 'Nenhum produto',
        description: 'Não há produtos para exportar.',
        variant: 'destructive',
      });
      return;
    }

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    ws['!cols'] = [
      { wch: 12 }, { wch: 35 }, { wch: 10 }, { wch: 15 }, { wch: 30 }, { wch: 18 },
      { wch: 10 }, { wch: 15 }, { wch: 12 }, { wch: 12 }, { wch: 8 }, { wch: 50 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Produtos');
    XLSX.writeFile(wb, `produtos_${new Date().toISOString().slice(0, 10)}.xlsx`);

    toast({ title: 'Exportação concluída', description: `${dataToExport.length} produto(s) exportado(s).` });
  };

  // Download template Excel
  const downloadTemplate = () => {
    const templateData = [
      {
        codigo: 'C001',
        nome: 'Produto Exemplo 1',
        preco: 99.90,
        preco_promocional: 79.90,
        observacao: 'Material premium',
        sku_erp: 'ERP-001',
        estoque: 10,
        cor: 'Azul',
        tamanho: 'M',
        tipo_venda: 'BAZAR',
        imagem_url: ''
      },
      {
        codigo: 'C002',
        nome: 'Produto Exemplo 2',
        preco: 149.90,
        preco_promocional: '',
        observacao: '',
        sku_erp: '',
        estoque: 5,
        cor: 'Vermelho',
        tamanho: 'G',
        tipo_venda: 'LIVE',
        imagem_url: ''
      },
      {
        codigo: 'C003',
        nome: 'Produto Exemplo 3',
        preco: 199.90,
        preco_promocional: 169.90,
        observacao: 'Edição limitada',
        sku_erp: 'ERP-003',
        estoque: 15,
        cor: 'Preto',
        tamanho: 'P',
        tipo_venda: 'AMBOS',
        imagem_url: ''
      }
    ];

    const ws = XLSX.utils.json_to_sheet(templateData);
    
    // Set column widths
    ws['!cols'] = [
      { wch: 12 }, // codigo
      { wch: 30 }, // nome
      { wch: 10 }, // preco
      { wch: 15 }, // preco_promocional
      { wch: 30 }, // observacao
      { wch: 18 }, // sku_erp
      { wch: 10 }, // estoque
      { wch: 15 }, // cor
      { wch: 12 }, // tamanho
      { wch: 12 }, // tipo_venda
      { wch: 50 }  // imagem_url
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Produtos');
    XLSX.writeFile(wb, 'modelo_importacao_produtos.xlsx');

    toast({
      title: 'Modelo baixado',
      description: 'Preencha a planilha e importe os produtos'
    });
  };

  // Import products from Excel
  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const currentTenantId = (supabaseTenant as any).getTenantId?.();
    if (!currentTenantId) {
      toast({
        title: 'Erro',
        description: 'Tenant não definido',
        variant: 'destructive'
      });
      return;
    }

    setImporting(true);
    setImportProgress(0);
    setImportResults(null);

    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data);
      // Usa a aba que estava aberta quando o arquivo foi salvo (não sempre a primeira).
      const activeIdx = Number((workbook as any).Workbook?.WBView?.[0]?.activeTab ?? 0);
      const sheetName = workbook.SheetNames[activeIdx] ?? workbook.SheetNames[0];
      if (workbook.SheetNames.length > 1) {
        const ok = await confirmar(
          `Esta planilha tem ${workbook.SheetNames.length} abas (${workbook.SheetNames.join(', ')}).\n\n` +
          `Vamos importar a aba "${sheetName}". Continuar?\n\n` +
          `Se for outra aba, cancele, deixe só a aba certa no arquivo e envie de novo.`
        );
        if (!ok) { setImporting(false); return; }
      }
      const worksheet = workbook.Sheets[sheetName];
      // raw:false faz o xlsx aplicar formatação (preserva zeros à esquerda e evita 51461 virar 51461.0)
      const rawData = XLSX.utils.sheet_to_json<Record<string, any>>(worksheet, { raw: false, defval: '' });

      // Normalizar nomes das colunas: remover acentos, lowercase, trim
      const normalizeKey = (key: string) =>
        key.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, '_');

      const columnMap: Record<string, string> = {
        'codigo': 'codigo', 'cod': 'codigo', 'code': 'codigo', 'sku': 'codigo',
        'nome': 'nome', 'name': 'nome', 'produto': 'nome', 'descricao': 'nome',
        'preco': 'preco', 'price': 'preco', 'valor': 'preco',
        'estoque': 'estoque', 'stock': 'estoque', 'qtd': 'estoque', 'quantidade': 'estoque',
        'cor': 'cor', 'color': 'cor',
        'tamanho': 'tamanho', 'size': 'tamanho', 'tam': 'tamanho',
        'preco_promocional': 'preco_promocional', 'promotional_price': 'preco_promocional', 'promo': 'preco_promocional', 'precopromocional': 'preco_promocional',
        'observacao': 'observacao', 'observation': 'observacao', 'obs': 'observacao',
        'sku_erp': 'sku_erp', 'skuerp': 'sku_erp', 'erp': 'sku_erp', 'sku_erp_code': 'sku_erp',
        'tipo_venda': 'tipo_venda', 'tipo': 'tipo_venda',
        'imagem_url': 'imagem_url', 'imagem': 'imagem_url', 'image': 'imagem_url', 'image_url': 'imagem_url',
      };

      const jsonData: ImportRow[] = rawData.map((rawRow) => {
        const mapped: any = {};
        for (const [key, value] of Object.entries(rawRow)) {
          const normalized = normalizeKey(key);
          const target = columnMap[normalized] || normalized;
          mapped[target] = value;
        }
        return mapped as ImportRow;
      });

      if (jsonData.length === 0) {
        toast({
          title: 'Erro',
          description: 'Planilha vazia ou formato inválido',
          variant: 'destructive'
        });
        setImporting(false);
        return;
      }

      const errors: string[] = [];
      const skippedDetails: string[] = [];
      const insertedCodes: string[] = [];
      const notFoundUpdateOnly: string[] = [];
      // Prévia antes de gravar: evita importar o arquivo errado (ex.: "Produtos.csv" no lugar de "Produtos (2).csv")
      {
        const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
        const valid = jsonData.filter((r) => r.codigo && r.nome && String(r.preco ?? '').trim() !== '');
        const existing: { code: string; name: string }[] = [];
        for (let from = 0; ; from += 1000) {
          const { data: page } = await supabaseTenant.from('products').select('code, name').range(from, from + 999);
          existing.push(...((page || []) as any));
          if (!page || page.length < 1000) break;
        }
        const byCode = new Map(existing.map((p) => [norm(p.code), p.name]));
        const names = new Set(existing.map((p) => norm(p.name)));
        const overwrite = valid.filter((r) => byCode.has(norm(r.codigo)) && norm(byCode.get(norm(r.codigo))) !== norm(r.nome));
        const sameName = valid.filter((r) => !byCode.has(norm(r.codigo)) && names.has(norm(r.nome)));
        const codes = valid.map((r) => String(r.codigo).trim());
        const lines = [
          `Arquivo: ${file.name}`,
          `Produtos encontrados: ${valid.length}` + (jsonData.length !== valid.length ? ` (${jsonData.length - valid.length} linhas incompletas serão ignoradas)` : ''),
          codes.length ? `Códigos: ${codes.slice(0, 3).join(', ')}${codes.length > 3 ? ` … ${codes[codes.length - 1]}` : ''}` : '',
        ];
        if (overwrite.length) {
          lines.push('', `⚠️ ${overwrite.length} código(s) já existem com OUTRO produto e serão SUBSTITUÍDOS:`,
            ...overwrite.slice(0, 5).map((r) => `• ${r.codigo}: "${String(byCode.get(norm(r.codigo))).slice(0, 40)}" → "${String(r.nome).slice(0, 40)}"`));
        }
        if (sameName.length) {
          lines.push('', `⚠️ ${sameName.length} produto(s) já estão cadastrados com o mesmo nome e outro código (vão ficar duplicados).`);
        }
        lines.push('', 'Confirma a importação?');
        if (!await confirmar(lines.filter((l) => l !== undefined).join('\n'))) {
          setImporting(false);
          if (e.target) e.target.value = '';
          return;
        }
      }

      let updatedCount = 0;
      let insertedCount = 0;
      let skippedCount = 0;

      for (let i = 0; i < jsonData.length; i++) {
        const row = jsonData[i];
        setImportProgress(Math.round(((i + 1) / jsonData.length) * 100));

        // Validate required fields
        if (!row.codigo || !row.nome || row.preco === undefined || String(row.preco).trim() === '') {
          const missing: string[] = [];
          if (!row.codigo) missing.push('codigo');
          if (!row.nome) missing.push('nome');
          if (row.preco === undefined || String(row.preco).trim() === '') missing.push('preco');
          const rowPreview = row.codigo || row.nome || `(vazia)`;
          skippedDetails.push(`Linha ${i + 2} (${rowPreview}): faltando ${missing.join(', ')}`);
          skippedCount++;
          continue;
        }

        // Parse sale type
        let saleType: 'BAZAR' | 'LIVE' | 'AMBOS' = 'BAZAR';
        const tipoVenda = (row.tipo_venda || '').toString().toUpperCase().trim();
        if (tipoVenda === 'LIVE') {
          saleType = 'LIVE';
        } else if (tipoVenda === 'AMBOS') {
          saleType = 'AMBOS';
        }

        const promoPrice = row.preco_promocional != null && String(row.preco_promocional).trim() !== ''
          ? parseFloat(String(row.preco_promocional).replace(',', '.'))
          : null;

        const productData = {
          code: String(row.codigo).trim(),
          name: String(row.nome).trim(),
          price: parseFloat(String(row.preco).replace(',', '.')),
          promotional_price: isNaN(promoPrice as number) ? null : promoPrice,
          observation: row.observacao ? String(row.observacao).trim() : null,
          sku_erp: row.sku_erp ? String(row.sku_erp).trim() : null,
          stock: (() => {
            const raw = String(row.estoque ?? '').trim();
            if (raw === '') return 0;
            const n = parseInt(raw, 10);
            return Number.isFinite(n) && n >= 0 ? n : 0;
          })(),
          color: row.cor ? String(row.cor).trim() : null,
          size: row.tamanho ? String(row.tamanho).trim() : null,
          image_url: row.imagem_url ? String(row.imagem_url).trim() : null,
          is_active: true,
          sale_type: saleType
        };

        // Busca por código exato OU com espaços/case diferentes (ilike pega trailing spaces).
        // Filtramos em JS pra garantir match por código normalizado (trim + lowercase).
        const { data: candidates } = await supabaseTenant
          .from('products')
          .select('id, code')
          .ilike('code', `%${productData.code}%`);

        const target = productData.code.toLowerCase();
        const matches = (candidates || []).filter(
          (p: any) => String(p.code || '').trim().toLowerCase() === target
        );

        if (matches.length > 0) {
          // Atualiza TODOS os registros com esse código (incluindo duplicatas com espaço sobrando)
          const ids = matches.map((m: any) => m.id);
          const { error } = await supabaseTenant
            .from('products')
            .update(productData)
            .in('id', ids);

          if (error) {
            errors.push(`Linha ${i + 2}: Erro ao atualizar ${productData.code} - ${error.message}`);
          } else {
            updatedCount++;
          }
        } else {
          // Modo "somente atualização": não cria produtos novos
          if (importUpdateOnly) {
            notFoundUpdateOnly.push(`Linha ${i + 2}: código "${productData.code}" não encontrado (não inserido)`);
            continue;
          }
          // Insert new product
          const { error } = await supabaseTenant
            .from('products')
            .insert([productData]);

          if (error) {
            errors.push(`Linha ${i + 2}: Erro ao inserir ${productData.code} - ${error.message}`);
          } else {
            insertedCount++;
            insertedCodes.push(productData.code);
          }
        }
      }

      setImportResults({
        updated: updatedCount,
        inserted: insertedCount,
        insertedCodes,
        notFoundUpdateOnly,
        errors,
        skipped: skippedCount,
        skippedDetails,
      });

      const totalOk = updatedCount + insertedCount;
      const hasIssues = errors.length > 0 || skippedCount > 0 || notFoundUpdateOnly.length > 0;
      if (!hasIssues) {
        toast({
          title: 'Importação concluída',
          description: `${updatedCount} atualizado(s), ${insertedCount} inserido(s)`
        });
      } else {
        const parts = [`${updatedCount} atualizado(s)`, `${insertedCount} inserido(s)`];
        if (notFoundUpdateOnly.length > 0) parts.push(`${notFoundUpdateOnly.length} não encontrado(s)`);
        if (skippedCount > 0) parts.push(`${skippedCount} pulado(s)`);
        if (errors.length > 0) parts.push(`${errors.length} erro(s)`);
        toast({
          title: errors.length > 0 ? 'Importação com erros' : 'Importação parcial',
          description: parts.join(', '),
          variant: errors.length > 0 ? 'destructive' : undefined
        });
      }

      loadProducts();
    } catch (error: any) {
      console.error('Import error:', error);
      toast({
        title: 'Erro na importação',
        description: error.message || 'Erro ao processar arquivo',
        variant: 'destructive'
      });
    } finally {
      setImporting(false);
      // Reset file input
      e.target.value = '';
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <div className="container mx-auto px-4 py-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-3xl font-bold flex items-center">
              <Package className="h-8 w-8 mr-3 text-primary" />
              Produtos
            </h1>
            <p className="text-muted-foreground mt-2">
              Gerencie o catálogo de produtos
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => setIsCategoriasOpen(true)}>
              <FolderTree className="h-4 w-4 mr-2" />
              Categorias
            </Button>
            <Button variant="outline" onClick={() => setIsLabelsOpen(true)}>
              <Tags className="h-4 w-4 mr-2" />
              Imprimir Etiquetas{selectedProducts.length > 0 ? ` (${selectedProducts.length})` : ''}
            </Button>
            <Button variant="outline" onClick={handleExportProducts}>
              <Download className="h-4 w-4 mr-2" />
              Exportar
            </Button>
            {/* Import Dialog */}
            <Dialog open={isImportDialogOpen} onOpenChange={setIsImportDialogOpen}>
              <DialogTrigger asChild>
                <Button variant="outline">
                  <FileSpreadsheet className="h-4 w-4 mr-2" />
                  Importar
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                  <DialogTitle>Importar Produtos</DialogTitle>
                  <DialogDescription>
                    Importe produtos em massa usando uma planilha Excel
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <div className="p-4 bg-muted rounded-lg">
                    <h4 className="font-medium mb-2">Passo 1: Baixe o modelo</h4>
                    <p className="text-sm text-muted-foreground mb-3">
                      Baixe a planilha modelo, preencha com seus produtos e importe.
                    </p>
                    <Button variant="outline" onClick={downloadTemplate} className="w-full">
                      <Download className="h-4 w-4 mr-2" />
                      Baixar Planilha Modelo
                    </Button>
                  </div>

                  <div className="p-4 bg-muted rounded-lg">
                    <h4 className="font-medium mb-2">Passo 2: Importe a planilha</h4>
                    <p className="text-sm text-muted-foreground mb-3">
                      Selecione o arquivo Excel (.xlsx) preenchido com seus produtos.
                    </p>
                    <div className="flex items-start gap-2 mb-3 p-2 rounded bg-background border">
                      <Checkbox
                        id="update-only-mode"
                        checked={importUpdateOnly}
                        onCheckedChange={(v) => setImportUpdateOnly(v === true)}
                        disabled={importing}
                      />
                      <div className="grid gap-0.5 leading-none">
                        <Label htmlFor="update-only-mode" className="text-sm font-medium cursor-pointer">
                          Modo somente atualização
                        </Label>
                        <p className="text-xs text-muted-foreground">
                          Códigos não encontrados não serão inseridos como novos. Útil para zerar estoque sem criar duplicatas.
                        </p>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Input
                        type="file"
                        accept=".xlsx,.xls"
                        onChange={handleImportFile}
                        disabled={importing}
                        className="cursor-pointer"
                      />
                      {importing && (
                        <div className="space-y-2">
                          <Progress value={importProgress} className="h-2" />
                          <p className="text-sm text-center text-muted-foreground">
                            Importando... {importProgress}%
                          </p>
                        </div>
                      )}
                    </div>
                  </div>

                  {importResults && (
                    <div className="p-4 rounded-lg border">
                      <h4 className="font-medium mb-2">Resultado da Importação</h4>
                      <div className="space-y-2">
                        <p className="text-sm text-green-600">
                          ✓ {importResults.updated} produto(s) atualizado(s)
                        </p>
                        {importResults.inserted > 0 && (
                          <p className="text-sm text-blue-600">
                            ➕ {importResults.inserted} produto(s) inserido(s) como novo(s)
                          </p>
                        )}
                        {importResults.notFoundUpdateOnly.length > 0 && (
                          <p className="text-sm text-orange-600">
                            ⊘ {importResults.notFoundUpdateOnly.length} código(s) não encontrado(s) (modo somente atualização)
                          </p>
                        )}
                        {importResults.skipped > 0 && (
                          <p className="text-sm text-yellow-600">
                            ⚠ {importResults.skipped} linha(s) pulada(s) por campos obrigatórios vazios
                          </p>
                        )}
                        {importResults.errors.length > 0 && (
                          <p className="text-sm text-destructive">
                            ✗ {importResults.errors.length} erro(s) ao salvar
                          </p>
                        )}
                        {(importResults.errors.length > 0 ||
                          importResults.skippedDetails.length > 0 ||
                          importResults.notFoundUpdateOnly.length > 0 ||
                          importResults.insertedCodes.length > 0) && (
                          <div className="max-h-60 overflow-y-auto mt-2 space-y-1 border-t pt-2">
                            {importResults.insertedCodes.length > 0 && (
                              <details className="text-xs">
                                <summary className="text-blue-600 cursor-pointer font-medium">
                                  ➕ Ver códigos inseridos como novos ({importResults.insertedCodes.length}) — revise se houve erro de digitação
                                </summary>
                                <div className="pl-3 pt-1 font-mono text-blue-600">
                                  {importResults.insertedCodes.join(', ')}
                                </div>
                              </details>
                            )}
                            {importResults.notFoundUpdateOnly.map((detail, idx) => (
                              <p key={`nf-${idx}`} className="text-xs text-orange-600 font-mono">
                                ⊘ {detail}
                              </p>
                            ))}
                            {importResults.skippedDetails.map((detail, idx) => (
                              <p key={`skip-${idx}`} className="text-xs text-yellow-600 font-mono">
                                ⚠ {detail}
                              </p>
                            ))}
                            {importResults.errors.map((error, idx) => (
                              <p key={`err-${idx}`} className="text-xs text-destructive font-mono">
                                ✗ {error}
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="text-sm text-muted-foreground">
                    <p><strong>Colunas obrigatórias:</strong> codigo, nome, preco</p>
                    <p><strong>Colunas opcionais:</strong> estoque, cor, tamanho, tipo_venda, imagem_url</p>
                    <p><strong>Tipos de venda:</strong> BAZAR, LIVE, AMBOS</p>
                    <p className="mt-2 text-xs">
                      * Produtos com mesmo código serão atualizados
                    </p>
                  </div>
                </div>
              </DialogContent>
            </Dialog>

            {/* New Product Dialog */}
            <Dialog open={isDialogOpen} onOpenChange={(open) => {
              setIsDialogOpen(open);
              if (!open) {
                setEditingProduct(null);
                setVariations([]);
              }
            }}>
              <DialogTrigger asChild>
                <Button onClick={() => { setEditingProduct(null); setVariations([]); }}>
                  <Plus className="h-4 w-4 mr-2" />
                  Novo Produto
                </Button>
              </DialogTrigger>
            <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col gap-0 p-0">
              <DialogHeader className="p-6 pb-2 flex-shrink-0">
                <DialogTitle>
                  {editingProduct ? 'Editar Produto' : 'Novo Produto'}
                </DialogTitle>
                <DialogDescription>
                  Preencha as informações do produto
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 overflow-y-auto flex-1 min-h-0 px-6 pb-6">
                <div>
                  <Label htmlFor="code">Código *</Label>
                  <Input
                    id="code"
                    value={formData.code}
                    onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                    placeholder="Ex: C001"
                    aria-invalid={showRequired && !formData.code}
                    className={showRequired && !formData.code ? fieldErrorClass : undefined}
                  />
                  <FieldError message={showRequired && !formData.code && 'Informe o código do produto.'} />
                </div>

                <div>
                  <Label htmlFor="sku_erp">SKU ERP (código no Bling)</Label>
                  <Input
                    id="sku_erp"
                    value={formData.sku_erp}
                    onChange={(e) => setFormData({ ...formData, sku_erp: e.target.value })}
                    placeholder="Opcional. Ex: 70021"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    É o código deste produto no Bling. O código acima (C...) continua sendo o que a cliente digita na live e no grupo.
                  </p>
                </div>
                
                <div>
                  <Label htmlFor="name">Nome *</Label>
                  <Input
                    id="name"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    placeholder="Nome do produto"
                    aria-invalid={showRequired && !formData.name}
                    className={showRequired && !formData.name ? fieldErrorClass : undefined}
                  />
                  <FieldError message={showRequired && !formData.name && 'Informe o nome do produto.'} />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="price">Preço *</Label>
                    <Input
                      id="price"
                      type="number"
                      step="0.01"
                      value={formData.price}
                      onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                      placeholder="0.00"
                      aria-invalid={showRequired && !formData.price}
                      className={showRequired && !formData.price ? fieldErrorClass : undefined}
                    />
                    <FieldError message={showRequired && !formData.price && 'Informe o preço.'} />
                  </div>
                  <div>
                    <Label htmlFor="stock">
                      Estoque {variations.length > 0 && <span className="text-xs text-muted-foreground">(usa o estoque das variações)</span>}
                    </Label>
                    <Input
                      id="stock"
                      type="number"
                      value={variations.length > 0 ? String(variations.reduce((s, v) => s + (parseInt(v.stock) || 0), 0)) : formData.stock}
                      onChange={(e) => setFormData({ ...formData, stock: e.target.value })}
                      placeholder={variations.length > 0 ? 'Somado das variações' : '0'}
                      disabled={variations.length > 0}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="promotional_price">Preço Promocional (R$)</Label>
                  <Input
                    id="promotional_price"
                    type="number"
                    step="0.01"
                    value={formData.promotional_price}
                    onChange={(e) => setFormData({ ...formData, promotional_price: e.target.value })}
                    placeholder="Opcional - deixe vazio se não houver promoção"
                  />
                </div>

                <div>
                  <Label htmlFor="observation">Observação</Label>
                  <Textarea
                    id="observation"
                    value={formData.observation}
                    onChange={(e) => setFormData({ ...formData, observation: e.target.value })}
                    placeholder="Observação opcional (ex: material, detalhes do produto)"
                    rows={2}
                  />
                </div>

                <div>
                  <Label>Tipo de Venda *</Label>
                  <div className="flex flex-col gap-2 mt-2">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="sale_type_bazar"
                        checked={formData.sale_type_bazar}
                        onCheckedChange={(checked) => setFormData({ ...formData, sale_type_bazar: checked as boolean })}
                      />
                      <Label htmlFor="sale_type_bazar" className="font-normal cursor-pointer">
                        BAZAR (Pedidos Manual)
                      </Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="sale_type_live"
                        checked={formData.sale_type_live}
                        onCheckedChange={(checked) => setFormData({ ...formData, sale_type_live: checked as boolean })}
                      />
                      <Label htmlFor="sale_type_live" className="font-normal cursor-pointer">
                        LIVE
                      </Label>
                    </div>
                  </div>
                  {!formData.sale_type_bazar && !formData.sale_type_live && (
                    <p className="text-xs text-destructive mt-1">Selecione pelo menos um tipo</p>
                  )}
                </div>

                {variations.length === 0 && (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="color">Cor</Label>
                    <Input
                      id="color"
                      value={formData.color}
                      onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                      placeholder="Ex: Azul"
                    />
                  </div>
                  
                  <div>
                    <Label htmlFor="size">Tamanho</Label>
                    <Input
                      id="size"
                      value={formData.size}
                      onChange={(e) => setFormData({ ...formData, size: e.target.value })}
                      placeholder="Ex: M"
                    />
                  </div>
                </div>
                )}

                {/* Variações (cor e/ou tamanho) */}
                <div className="rounded-lg border p-4 space-y-3 bg-muted/30">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-primary" />
                    <Label className="text-sm font-semibold">Variações (cor e tamanho)</Label>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Cada variação vira um SKU próprio (ex: <code className="font-mono">{formData.code || 'P001'}-01</code>) com estoque e preço individuais, e pode ter cor, tamanho ou os dois. Preços são pré-preenchidos a partir do produto principal.
                  </p>

                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="default" onClick={() => addVariation()}>
                      + Adicionar variação
                    </Button>
                    {PRESET_SIZES.map((sz) => {
                      const already = variations.some((v) => !v.color.trim() && v.size.toUpperCase() === sz);
                      return (
                        <Button
                          key={sz}
                          type="button"
                          size="sm"
                          variant={already ? 'secondary' : 'outline'}
                          disabled={already}
                          onClick={() => addVariation(sz)}
                        >
                          + {sz}
                        </Button>
                      );
                    })}
                  </div>

                  {variations.length > 0 && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-12 gap-2 text-[11px] font-medium text-muted-foreground px-1">
                        <div className="col-span-2">Cor</div>
                        <div className="col-span-1">Tam.</div>
                        <div className="col-span-2">Código</div>
                        <div className="col-span-2">Preço</div>
                        <div className="col-span-2">Promo</div>
                        <div className="col-span-2">Estoque</div>
                        <div className="col-span-1"></div>
                      </div>
                      {variations.map((v, i) => (
                        <div key={i} className="grid grid-cols-12 gap-2 items-center">
                          <Input
                            className="col-span-2 h-9"
                            placeholder="Ex: Prata"
                            value={v.color}
                            onChange={(e) => updateVariation(i, { color: e.target.value })}
                          />
                          <Input
                            className="col-span-1 h-9 px-2"
                            placeholder="M"
                            value={v.size}
                            onChange={(e) => updateVariation(i, { size: e.target.value.toUpperCase() })}
                          />
                          <Input
                            className="col-span-2 h-9 font-mono text-xs"
                            value={v.code}
                            onChange={(e) => updateVariation(i, { code: e.target.value })}
                          />
                          <Input
                            className="col-span-2 h-9"
                            type="number"
                            step="0.01"
                            value={v.price}
                            onChange={(e) => updateVariation(i, { price: e.target.value })}
                          />
                          <Input
                            className="col-span-2 h-9"
                            type="number"
                            step="0.01"
                            value={v.promotional_price}
                            onChange={(e) => updateVariation(i, { promotional_price: e.target.value })}
                          />
                          <Input
                            className="col-span-2 h-9"
                            type="number"
                            value={v.stock}
                            onChange={(e) => updateVariation(i, { stock: e.target.value })}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="col-span-1 h-9 w-9 text-destructive"
                            onClick={() => removeVariation(i)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                      <p className="text-[11px] text-muted-foreground">
                        Quando há variações, o produto principal fica oculto para venda — o cliente escolhe uma variação pelo código.
                      </p>
                    </div>
                  )}
                </div>


                <div>
                  <Label htmlFor="image">Imagem do Produto</Label>
                  <div className="space-y-2">
                    <Input
                      id="image"
                      type="file"
                      accept="image/*"
                      onChange={handleFileSelect}
                      className="cursor-pointer"
                    />
                    {selectedFile && (
                      <div className="flex items-center space-x-2 text-sm text-muted-foreground">
                        <Upload className="h-4 w-4" />
                        <span>{selectedFile.name}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedFile(null)}
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                    {formData.image_url && !selectedFile && (
                      <div className="flex items-center space-x-2">
                        <img 
                          src={formData.image_url} 
                          alt="Preview" 
                          className="h-10 w-10 object-cover rounded"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                        <span className="text-sm text-muted-foreground">Imagem atual</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <div className="flex items-center space-x-2">
                    <Switch
                      id="is_active"
                      checked={formData.is_active}
                      onCheckedChange={(checked) => setFormData({ ...formData, is_active: checked })}
                    />
                    <Label htmlFor="is_active">Produto ativo</Label>
                  </div>

                  <div className="flex items-center space-x-2">
                    <Switch
                      id="is_live"
                      checked={formData.is_live}
                      onCheckedChange={(checked) => setFormData({ ...formData, is_live: checked })}
                    />
                    <Label htmlFor="is_live" className="text-primary font-bold">Mostrar na Vitrine (Live)</Label>
                  </div>
                </div>

                <div className="flex justify-end space-x-2">
                  <Button variant="outline" onClick={() => setIsDialogOpen(false)}>
                    Cancelar
                  </Button>
                  <Button onClick={handleSave} disabled={uploading}>
                    {uploading ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        {selectedFile ? 'Enviando...' : 'Salvando...'}
                      </>
                    ) : (
                      editingProduct ? 'Atualizar' : 'Cadastrar'
                    )}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                <span>Lista de Produtos ({filteredProducts.length})</span>
                {selectedProducts.length > 0 && (
                  <>
                    <Select
                      value={bulkCategoryValue}
                      onValueChange={(v) => {
                        setBulkCategoryValue(v);
                        handleAssignCategory(v);
                      }}
                      disabled={assigningCategory}
                    >
                      <SelectTrigger className="w-[240px] h-9">
                        <SelectValue
                          placeholder={
                            assigningCategory
                              ? 'Aplicando...'
                              : `Atribuir categoria (${selectedProducts.length})`
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Remover categoria</SelectItem>
                        {categorias
                          .filter((c) => c.is_active)
                          .map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.name}
                            </SelectItem>
                          ))}
                        {categorias.length === 0 && (
                          <div className="px-2 py-1.5 text-xs text-muted-foreground">
                            Nenhuma categoria. Crie em "Categorias".
                          </div>
                        )}
                      </SelectContent>
                    </Select>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={handleDeleteSelected}
                    >
                      <Trash2 className="h-4 w-4 mr-2" />
                      Deletar ({selectedProducts.length})
                    </Button>
                  </>
                )}
              </div>
              <div className="flex items-center space-x-2">
                <Select value={String(pageSize)} onValueChange={(v) => { setPageSize(Number(v)); setPage(1); }}>
                  <SelectTrigger className="w-[100px]">
                    <SelectValue placeholder="Itens" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="25">25</SelectItem>
                    <SelectItem value="50">50</SelectItem>
                    <SelectItem value="100">100</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={categoriaFilter} onValueChange={setCategoriaFilter}>
                  <SelectTrigger className="w-[180px]">
                    <SelectValue placeholder="Categoria" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">Todas as categorias</SelectItem>
                    <SelectItem value="__none__">Sem categoria</SelectItem>
                    {categorias.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={saleTypeFilter} onValueChange={(value: 'ALL' | 'LIVE' | 'BAZAR') => setSaleTypeFilter(value)}>
                  <SelectTrigger className="w-[160px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">Todos os Tipos</SelectItem>
                    <SelectItem value="BAZAR">Bazar</SelectItem>
                    <SelectItem value="LIVE">Live</SelectItem>
                  </SelectContent>
                </Select>
                <Search className="h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Buscar por nome, código ou SKU do ERP..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="max-w-sm"
                />
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <ListSkeleton label="Carregando produtos" />
            ) : filteredProducts.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                Nenhum produto encontrado
              </div>
            ) : (
              <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[50px]">
                          <Checkbox
                            checked={selectedProducts.length === paginatedProducts.length && paginatedProducts.length > 0}
                            onCheckedChange={handleSelectAll}
                          />
                        </TableHead>
                        <TableHead>Imagem</TableHead>
                        <TableHead>Código</TableHead>
                        <TableHead>Nome</TableHead>
                        <TableHead>Variações</TableHead>
                        <TableHead>Preço</TableHead>
                        <TableHead>Preço promocional</TableHead>
                        <TableHead>Estoque</TableHead>
                        <TableHead>Tipo de Evento</TableHead>
                        <TableHead>Categoria</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Ações</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedProducts.map((product) => (
                        <TableRow key={product.id}>
                          <TableCell>
                            <Checkbox
                              checked={selectedProducts.includes(product.id)}
                              onCheckedChange={(checked) => handleSelectProduct(product.id, checked as boolean)}
                            />
                          </TableCell>
                          <TableCell>
                            <ZoomableImage
                              src={product.image_url || ''}
                              alt={product.name}
                              className="h-12 w-12"
                              containerClassName="h-12 w-12 rounded"
                              fallback={
                                <div className="h-12 w-12 bg-muted rounded flex items-center justify-center">
                                  <Package className="h-6 w-6 text-muted-foreground" />
                                </div>
                              }
                            />
                          </TableCell>
                          <TableCell className="font-mono">{product.code}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <span>{product.name}</span>
                              {variationCounts[product.id] > 0 && (
                                <Badge variant="secondary" className="gap-1">
                                  <Layers className="h-3 w-3" />
                                  {variationCounts[product.id]} tam.
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="text-sm">
                              {product.color && <div>Cor: {product.color}</div>}
                              {product.size && <div>Tam: {product.size}</div>}
                              {!product.color && !product.size && <div className="text-muted-foreground">-</div>}
                            </div>
                          </TableCell>
                          <TableCell className={product.promotional_price && product.promotional_price > 0 && product.promotional_price < product.price ? 'text-muted-foreground line-through' : ''}>{formatCurrency(product.price)}</TableCell>
                          <TableCell>
                            {product.promotional_price && product.promotional_price > 0 && product.promotional_price < product.price
                              ? <span className="font-semibold text-emerald-700">{formatCurrency(product.promotional_price)}</span>
                              : <span className="text-muted-foreground">—</span>}
                          </TableCell>
                          <TableCell>{product.stock}</TableCell>
                          <TableCell>
                            {product.sale_type === 'AMBOS' ? (
                              <div className="flex gap-1">
                                <Badge variant="outline">BAZAR</Badge>
                                <Badge variant="destructive">LIVE</Badge>
                              </div>
                            ) : (
                              <Badge variant={product.sale_type === 'LIVE' ? 'destructive' : 'outline'}>
                                {product.sale_type}
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell>
                            {(() => {
                              const cat = categorias.find((c) => c.id === product.category_id);
                              return cat ? (
                                <Badge variant="secondary">{cat.name}</Badge>
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              );
                            })()}
                          </TableCell>
                          <TableCell>
                            <Badge variant={product.is_active ? 'default' : 'secondary'}>
                              {product.is_active ? 'Ativo' : 'Inativo'}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end space-x-2">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleEdit(product)}
                              >
                                <Edit className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleDuplicate(product)}
                                title="Duplicar produto"
                              >
                                <Copy className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleDelete(product.id)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {/* Controles de Paginação */}
                  {filteredProducts.length > 0 && (
                    <div className="flex items-center justify-between mt-4 px-1">
                      <div className="text-sm text-muted-foreground">
                        Página {safePage} de {totalPages} ({paginatedProducts.length} de {filteredProducts.length} produtos)
                      </div>
                      <div className="flex items-center space-x-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setPage(1)}
                          disabled={safePage <= 1}
                        >
                          {'<<'}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setPage(p => Math.max(1, p - 1))}
                          disabled={safePage <= 1}
                        >
                          {'<'}
                        </Button>
                        {Array.from({ length: totalPages }, (_, i) => i + 1)
                          .filter(p => {
                            if (totalPages <= 5) return true;
                            if (p === 1 || p === totalPages) return true;
                            if (Math.abs(p - safePage) <= 1) return true;
                            return false;
                          })
                          .map((p, idx, arr) => (
                            <div key={p} className="flex items-center">
                              {idx > 0 && arr[idx - 1] !== p - 1 && (
                                <span className="px-2 text-muted-foreground">...</span>
                              )}
                              <Button
                                variant={p === safePage ? 'default' : 'outline'}
                                size="sm"
                                onClick={() => setPage(p)}
                              >
                                {p}
                              </Button>
                            </div>
                          ))}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                          disabled={safePage >= totalPages}
                        >
                          {'>'}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setPage(totalPages)}
                          disabled={safePage >= totalPages}
                        >
                          {'>>'}
                        </Button>
                      </div>
                    </div>
                  )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      {confirmDialogElement}
      <PrintLabelsDialog open={isLabelsOpen} onOpenChange={setIsLabelsOpen} products={products} preSelectedIds={selectedProducts} />
      <CategoriasManagerDialog
        open={isCategoriasOpen}
        onOpenChange={setIsCategoriasOpen}
        onChanged={() => {
          loadCategorias();
          loadProducts();
        }}
      />
      
    </div>
  );
};

export default Produtos;
