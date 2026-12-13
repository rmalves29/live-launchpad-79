/**
 * GiftsManager — cadastro de presentes por valor de compra ("ganhe X em compras acima de R$ Y").
 * Lista, cria, edita e exclui registros da tabela `gifts`, separados por canal: "bazar" (padrão) ou "live" (Loja da Live).
 * Cada presente tem: nome, descrição, foto (bucket `product-images`, pasta <empresa>/gifts), valor mínimo,
 * quantidade disponível (opcional), ativo e "aplicar automaticamente" na Loja da Live.
 * Na live, conta quantos já saíram em pedidos não cancelados (`orders.gift_name`) para mostrar "restam N".
 */
import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { useTenantContext } from '@/contexts/TenantContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Trash2, Plus, Edit, Gift, AlertCircle, ImagePlus, X } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';

/** Um presente da tabela `gifts`; `used` é calculado na tela (quantos já foram para pedidos). */
interface GiftItem {
  id: number;
  name: string;
  description?: string;
  minimum_purchase_amount: number;
  is_active: boolean;
  auto_apply?: boolean;
  quantity?: number | null;
  image_url?: string | null;
  used?: number;
  tenant_id?: string;
}

/** Componente da tela de presentes. Recebe o canal ('bazar' padrão ou 'live'). */
export const GiftsManager = ({ channel = 'bazar' }: { channel?: 'bazar' | 'live' } = {}) => {
  const { tenant } = useTenantContext();
  const tenantId = tenant?.id;
  const [gifts, setGifts] = useState<GiftItem[]>([]);
  const [isAddingGift, setIsAddingGift] = useState(false);
  const [editingGift, setEditingGift] = useState<GiftItem | null>(null);
  const [loading, setLoading] = useState(false);
  // false quando o banco antigo não tem a coluna tenant_id em `gifts` (mostra aviso vermelho).
  const [hasTenantColumn, setHasTenantColumn] = useState(true);
  const { toast } = useToast();

  // Estado do formulário (criar/editar). quantity vazio = sem limite.
  const [newGift, setNewGift] = useState({
    name: '',
    description: '',
    minimum_purchase_amount: 0,
    is_active: true,
    auto_apply: true,
    quantity: '' as string,
    image_url: '' as string
  });
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  /** Envia a foto do presente (JPG/PNG/WebP até 5 MB) para o Storage e guarda a URL pública no formulário. */
  const uploadImage = async (file?: File) => {
    if (!file || !tenantId) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast({ variant: 'destructive', title: 'Formato inválido', description: 'Use JPG, PNG ou WebP' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) { toast({ variant: 'destructive', title: 'Arquivo muito grande', description: 'Máximo 5 MB' }); return; }
    setUploading(true);
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const path = `${tenantId}/gifts/${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from('product-images').upload(path, file, { upsert: true });
    if (error) toast({ variant: 'destructive', title: 'Erro no upload', description: error.message });
    else {
      const { data } = supabase.storage.from('product-images').getPublicUrl(path);
      setNewGift((g) => ({ ...g, image_url: data.publicUrl }));
    }
    setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  // Carrega os presentes quando a empresa atual é conhecida.
  useEffect(() => {
    if (tenantId) {
      loadGifts();
    }
  }, [tenantId]);

  // Quantos brindes já foram para pedidos (não cancelados) da loja da live, para mostrar "restam N".
  const withUsage = async (list: GiftItem[]): Promise<GiftItem[]> => {
    if (channel !== 'live' || !tenantId) return list;
    return await Promise.all(list.map(async (g) => {
      if (g.quantity == null) return g;
      const { count } = await supabaseTenant.raw
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId)
        .eq('source', 'live_shop')
        .eq('is_cancelled', false)
        .eq('gift_name', g.name);
      return { ...g, used: count ?? 0 };
    }));
  };

  // ===== Seção: Carregar, salvar e excluir presentes =====
  /** Busca os presentes do canal, do menor para o maior valor mínimo. */
  const loadGifts = async () => {
    if (!tenantId) return;
    
    setLoading(true);
    try {
      // Tentar buscar com filtro de tenant_id
      const { data, error } = await supabaseTenant
        .from('gifts')
        .select('*')
        .eq('channel', channel)
        .order('minimum_purchase_amount', { ascending: true });

      if (error) {
        // Se erro for sobre tenant_id não existir, buscar sem filtro
        if (error.message?.includes('tenant_id')) {
          setHasTenantColumn(false);
          // ATENÇÃO: neste modo legado (supabaseTenant.raw) a busca não filtra por empresa e pode listar presentes de outras lojas.
          const { data: allData, error: allError } = await supabaseTenant.raw
            .from('gifts')
            .select('*')
            .eq('channel', channel)
            .order('minimum_purchase_amount', { ascending: true });
          
          if (allError) throw allError;
          setGifts(await withUsage((allData || []) as GiftItem[]));
        } else {
          throw error;
        }
      } else {
        setGifts(await withUsage((data || []) as GiftItem[]));
      }
    } catch (error: any) {
      console.error('Erro ao carregar brindes:', error);
      toast({
        variant: "destructive",
        title: "Erro",
        description: error?.message || "Erro ao carregar presentes"
      });
    } finally {
      setLoading(false);
    }
  };

  /** Valida (nome e valor mínimo obrigatórios) e grava o presente: update se editando, insert se novo. */
  const saveGift = async () => {
    if (!tenantId) {
      toast({
        variant: "destructive",
        title: "Erro",
        description: "Tenant não identificado"
      });
      return;
    }

    if (!newGift.name || !newGift.minimum_purchase_amount) {
      toast({
        variant: "destructive",
        title: "Erro",
        description: "Preencha todos os campos obrigatórios"
      });
      return;
    }

    try {
      const giftData: any = {
        name: newGift.name,
        description: newGift.description || null,
        minimum_purchase_amount: newGift.minimum_purchase_amount,
        is_active: newGift.is_active,
        auto_apply: newGift.auto_apply,
        quantity: newGift.quantity.trim() === '' ? null : Math.max(0, Math.floor(Number(newGift.quantity)) || 0),
        image_url: newGift.image_url || null,
        channel
      };

      // Adicionar tenant_id se a coluna existir
      if (hasTenantColumn) {
        giftData.tenant_id = tenantId;
      }

      if (editingGift) {
        const { error } = await supabaseTenant
          .from('gifts')
          .update(giftData)
          .eq('id', editingGift.id);

        if (error) throw error;
        toast({
          title: "Sucesso",
          description: "Presente atualizado com sucesso"
        });
      } else {
        const { error } = await supabaseTenant
          .from('gifts')
          .insert(giftData);

        if (error) throw error;
        toast({
          title: "Sucesso",
          description: "Presente criado com sucesso"
        });
      }

      resetForm();
      loadGifts();
    } catch (error: any) {
      console.error('Erro ao salvar brinde:', error);
      toast({
        variant: "destructive",
        title: "Erro",
        description: error.message || "Erro ao salvar presente"
      });
    }
  };

  /** Exclui o presente pelo id (sem pedir confirmação) e recarrega a lista. */
  const deleteGift = async (id: number) => {
    try {
      const { error } = await supabaseTenant
        .from('gifts')
        .delete()
        .eq('id', id);

      if (error) throw error;
      
      toast({
        title: "Sucesso",
        description: "Presente excluído com sucesso"
      });
      loadGifts();
    } catch (error: any) {
      console.error('Erro ao excluir brinde:', error);
      toast({
        variant: "destructive",
        title: "Erro",
        description: error?.message || "Erro ao excluir presente"
      });
    }
  };

  /** Limpa o formulário e fecha a área de criação/edição. */
  const resetForm = () => {
    setNewGift({
      name: '',
      description: '',
      minimum_purchase_amount: 0,
      is_active: true,
      auto_apply: true,
      quantity: '',
      image_url: ''
    });
    setIsAddingGift(false);
    setEditingGift(null);
  };

  /** Abre o formulário preenchido com os dados do presente escolhido. */
  const startEditing = (gift: GiftItem) => {
    setEditingGift(gift);
    setNewGift({
      name: gift.name,
      description: gift.description || '',
      minimum_purchase_amount: gift.minimum_purchase_amount,
      is_active: gift.is_active,
      auto_apply: gift.auto_apply !== false,
      quantity: gift.quantity == null ? '' : String(gift.quantity),
      image_url: gift.image_url || ''
    });
    setIsAddingGift(true);
  };

  // Sem empresa selecionada: só mostra o aviso.
  if (!tenantId) {
    return (
      <Card>
        <CardContent className="p-6">
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              Selecione uma empresa para gerenciar presentes
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>
    );
  }

  // ===== Seção: Tela =====
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          <div className="flex items-center">
            <Gift className="h-5 w-5 mr-2" />
            Gerenciar Presentes por Valor de Compra
          </div>
          <Button onClick={() => setIsAddingGift(true)} size="sm">
            <Plus className="h-4 w-4 mr-2" />
            Novo Presente
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Aviso: banco sem coluna tenant_id em gifts */}
        {!hasTenantColumn && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              A coluna tenant_id não existe na tabela gifts. Execute a migração SQL para corrigir o isolamento por tenant.
            </AlertDescription>
          </Alert>
        )}

        {/* Formulário de criar/editar presente */}
        {isAddingGift && (
          <Card className="p-4 border-2 border-dashed">
            <div className="space-y-4">
              <div>
                <Label htmlFor="name">Nome do Presente</Label>
                <Input
                  id="name"
                  value={newGift.name}
                  onChange={(e) => setNewGift({ ...newGift, name: e.target.value })}
                  placeholder="Chaveiro personalizado"
                />
              </div>
              
              <div>
                <Label htmlFor="description">Descrição (opcional)</Label>
                <Textarea
                  id="description"
                  value={newGift.description}
                  onChange={(e) => setNewGift({ ...newGift, description: e.target.value })}
                  placeholder="Descrição detalhada do presente..."
                />
              </div>

              {/* Foto do presente (input de arquivo escondido + botão) */}
              <div>
                <Label>Foto do presente (opcional)</Label>
                <div className="mt-1 flex items-center gap-3">
                  {newGift.image_url ? (
                    <div className="relative">
                      <img src={newGift.image_url} alt="Foto do presente" className="h-20 w-20 rounded-md border object-cover" />
                      <button type="button" aria-label="Remover foto" onClick={() => setNewGift({ ...newGift, image_url: '' })}
                        className="absolute -right-2 -top-2 rounded-full bg-destructive p-1 text-destructive-foreground"><X className="h-3 w-3" /></button>
                    </div>
                  ) : null}
                  <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => uploadImage(e.target.files?.[0])} />
                  <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => fileRef.current?.click()}>
                    <ImagePlus className="mr-2 h-4 w-4" />{uploading ? 'Enviando...' : newGift.image_url ? 'Trocar foto' : 'Enviar foto'}
                  </Button>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">Aparece para a cliente na Loja da Live e no checkout.</p>
              </div>

              <div>
                <Label htmlFor="minimum_purchase_amount">Valor Mínimo de Compra (R$)</Label>
                <Input
                  id="minimum_purchase_amount"
                  type="number"
                  value={newGift.minimum_purchase_amount}
                  onChange={(e) => setNewGift({ ...newGift, minimum_purchase_amount: parseFloat(e.target.value) || 0 })}
                  placeholder="100.00"
                  step="0.01"
                />
              </div>

              {/* Quantidade disponível. ATENÇÃO: o texto de ajuda abaixo usa a palavra "brinde"; o dono prefere "presente" nos textos. */}
              <div>
                <Label htmlFor="gift_quantity">Quantidade disponível (opcional)</Label>
                <Input
                  id="gift_quantity"
                  type="number"
                  min={0}
                  inputMode="numeric"
                  value={newGift.quantity}
                  onChange={(e) => setNewGift({ ...newGift, quantity: e.target.value })}
                  placeholder="Deixe vazio para não limitar"
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  Quando acabar, o brinde deixa de aparecer e de ser dado nos novos pedidos. Pedido cancelado devolve o brinde ao saldo.
                </p>
              </div>

              <div className="flex items-center space-x-2">
                <Switch
                  id="is_active"
                  checked={newGift.is_active}
                  onCheckedChange={(checked) => setNewGift({ ...newGift, is_active: checked })}
                />
                <Label htmlFor="is_active">Presente Ativo</Label>
              </div>

              <div className="flex items-center space-x-2">
                <Switch
                  id="auto_apply"
                  checked={newGift.auto_apply}
                  onCheckedChange={(checked) => setNewGift({ ...newGift, auto_apply: checked })}
                />
                <Label htmlFor="auto_apply">Aplicar automaticamente na Loja da Live ao atingir o valor mínimo</Label>
              </div>
            </div>

            <div className="flex justify-end space-x-2 mt-4">
              <Button variant="outline" onClick={resetForm}>
                Cancelar
              </Button>
              <Button onClick={saveGift}>
                {editingGift ? 'Atualizar' : 'Criar'} Presente
              </Button>
            </div>
          </Card>
        )}

        {/* Lista de presentes cadastrados (com saldo "restam N" quando há quantidade) */}
        <div className="space-y-2">
          {loading ? (
            <p>Carregando presentes...</p>
          ) : gifts.length === 0 ? (
            <p className="text-muted-foreground">Nenhum presente cadastrado</p>
          ) : (
            gifts.map((gift) => (
              <div key={gift.id} className="flex items-center justify-between p-3 border rounded">
                <div className="flex items-center space-x-4">
                  {gift.image_url ? (
                    <img src={gift.image_url} alt={gift.name} className="h-12 w-12 rounded-md border object-cover" />
                  ) : (
                    <Gift className="h-5 w-5 text-primary" />
                  )}
                  <div>
                    <div className="flex items-center space-x-2">
                      <span className="font-medium">{gift.name}</span>
                      <Badge variant={gift.is_active ? "default" : "secondary"}>
                        {gift.is_active ? 'Ativo' : 'Inativo'}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Compras acima de {formatCurrency(gift.minimum_purchase_amount)}
                      {gift.quantity != null && (
                        <span className={(gift.quantity - (gift.used ?? 0)) <= 0 ? ' ml-2 font-medium text-destructive' : ' ml-2 font-medium'}>
                          · {(gift.quantity - (gift.used ?? 0)) <= 0 ? 'esgotado' : `restam ${gift.quantity - (gift.used ?? 0)} de ${gift.quantity}`}
                        </span>
                      )}
                    </p>
                    {gift.description && (
                      <p className="text-sm text-muted-foreground mt-1">
                        {gift.description}
                      </p>
                    )}
                  </div>
                </div>
                
                <div className="flex items-center space-x-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => startEditing(gift)}
                  >
                    <Edit className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => deleteGift(gift.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  );
};