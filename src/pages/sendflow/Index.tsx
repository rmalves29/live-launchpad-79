/**
 * Tela SendFlow (rota /sendflow) — envio automático de produtos para os grupos de WhatsApp da loja.
 *
 * O lojista escolhe GRUPOS (só onde o número conectado é administrador), PRODUTOS (com estoque),
 * a ORDEM de envio (arrastando), o TEXTO (template com variáveis {{nome}}, {{codigo}}, {{valor}}...)
 * e as PAUSAS anti-bloqueio. Ao clicar em "Enviar", o trabalho vai para o servidor: a tela pode
 * ser fechada que o envio continua.
 *
 * Quem usa: rota /sendflow em src/App.tsx (precisa de login da loja e do recurso "sendflow" liberado).
 * Tabelas lidas aqui: products, fe_groups, sendflow_tasks (último envio por grupo), integration_whatsapp,
 * modelos de mensagem (via src/lib/whatsapp-templates, tipo "SENDFLOW").
 * Funções do servidor chamadas daqui: uazapi-instance-manager / zapi-proxy (status da conexão),
 * fe-list-groups (sincronizar grupos) e, pelo hook useBackendSendFlow, sendflow-runner.
 *
 * ==================== FLUXO COMPLETO DO SENDFLOW (da tela até o grupo) ====================
 *
 *  [ESTA TELA]
 *    1. Ao abrir: loadProducts (products), loadGroups (fe_groups), loadTemplate e checkWhatsAppConnection.
 *    2. Lojista marca grupos e produtos; os produtos marcados entram em "Ordem de Envio" (prioritizedProductIds).
 *    3. Clica em "Enviar" (ou "Agendar Envio") -> handleSendMessages():
 *         valida a seleção, monta a lista de produtos na ordem e de grupos, e chama
 *         backendSendFlow.startSendFlowJob(...).
 *
 *  [Hook src/hooks/useBackendSendFlow.ts — startSendFlowJob]
 *    4. Confere a conexão do WhatsApp (zapi-proxy, action "status").
 *    5. Cria o envio em sending_jobs (status "running" ou "scheduled") com template e pausas em job_data.
 *    6. Cria a fila em sendflow_tasks: 1 tarefa "pending" por (produto x grupo), em ordem ("sequence").
 *    7. Envio imediato: chama a função sendflow-runner.  Agendado: não chama nada agora;
 *       o pg_cron roda sendflow-check-scheduled a cada minuto e, na hora marcada, chama sendflow-runner.
 *
 *  [Servidor]
 *    8. sendflow-runner repassa para sendflow-process (o motor).
 *    9. sendflow-process percorre a fila: para cada tarefa monta o texto do produto, envia pelo
 *       WhatsApp DA LOJA (Z-API ou uazapi), marca a tarefa "completed"/"error", grava em sendflow_history,
 *       atualiza o progresso em sending_jobs e faz as pausas entre grupos e entre produtos.
 *       Detalhes passo a passo: cabeçalho de supabase/functions/sendflow-process/index.ts.
 *   10. sendflow-watchdog reanima envios que ficaram 10 min sem andar.
 *
 *  [De volta nesta tela]
 *   11. SendingProgressLive: mostra o envio em andamento (lê sending_jobs + sendflow_tasks) com
 *       Pausar / Cancelar / Retomar. Retomar -> handleResumeJob -> useBackendSendFlow.resumeSendFlowJob
 *       -> sendflow-runner de novo.
 *   12. SendingControl: cartão de envio pausado/agendado com "Continuar" ou "Cancelar".
 *   13. ScheduledSendsList: envios agendados (pausar, editar horário/texto, cancelar).
 *   14. SendflowTodayHistory: o que já foi enviado hoje (sendflow_history).
 * ==========================================================================================
 */

// ===== Seção: Importações =====
import { useState, useEffect, useCallback, useRef } from 'react';
import { supabaseTenant } from '@/lib/supabase-tenant';
import { useToast } from '@/hooks/use-toast';
import { useTenant } from '@/hooks/useTenant';
import { useDebounce } from '@/hooks/useDebounce';
import { useBackendSendFlow } from '@/hooks/useBackendSendFlow';
import type { SendingJob } from '@/hooks/useSendingJob';
import { getLatestWhatsAppTemplate, saveWhatsAppTemplate } from '@/lib/whatsapp-templates';
import SendingControl from '@/components/SendingControl';
import SendingProgressLive from '@/components/SendingProgressLive';
import SendflowTodayHistory from '@/components/sendflow/SendflowTodayHistory';
import ScheduledSendsList from '@/components/sendflow/ScheduledSendsList';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2, Send, Save, Users, Package, Clock, RefreshCw, CheckCircle2, XCircle, Search, Pause, Play, Square, GripVertical, CalendarClock } from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ZoomableImage } from '@/components/ui/zoomable-image';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

// ===== Seção: Tipos e componente da lista "Ordem de Envio" =====
/** Produto como aparece na tela (linha de products). */
interface Product {
  id: number;
  code: string;
  name: string;
  color?: string;
  size?: string;
  price: number;
  image_url?: string;
  stock?: number;
}

/** Grupo de WhatsApp listado na tela (vem de fe_groups). */
interface WhatsAppGroup {
  id: string;
  name: string;
  participantCount?: number;
}

// Componente Sortable para cada produto na lista de priorização
/**
 * Linha arrastável da lista "Ordem de Envio": mostra posição, foto, código e nome.
 * Dá para arrastar pela alça ou clicar no número e digitar a nova posição.
 * Recebe o produto, a posição atual (index), o total e onPositionChange(productId, novaPosição).
 */
function SortableProductItem({ 
  product, 
  index, 
  totalItems,
  onPositionChange 
}: { 
  product: Product; 
  index: number;
  totalItems: number;
  onPositionChange: (productId: number, newPosition: number) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(String(index + 1));
  
  // Liga o item ao arrastar-e-soltar (@dnd-kit).
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: product.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 50 : undefined,
  };

  /** Confirma a posição digitada (se for válida e diferente) e volta a mostrar o selo. */
  const handlePositionSubmit = () => {
    const newPos = parseInt(editValue, 10);
    if (!isNaN(newPos) && newPos >= 1 && newPos <= totalItems && newPos !== index + 1) {
      onPositionChange(product.id, newPos);
    }
    setIsEditing(false);
    setEditValue(String(index + 1));
  };

  /** Enter confirma a posição; Esc cancela a edição. */
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handlePositionSubmit();
    } else if (e.key === 'Escape') {
      setIsEditing(false);
      setEditValue(String(index + 1));
    }
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex items-center justify-between p-3 rounded-lg border bg-card ${
        isDragging ? 'shadow-lg opacity-90 bg-accent' : 'hover:bg-accent/50'
      }`}
    >
      <div className="flex items-center gap-3">
        {/* Alça de arrastar */}
        <div
          {...attributes}
          {...listeners}
          className="cursor-grab active:cursor-grabbing p-1 hover:bg-muted rounded"
          title="Arraste para reordenar"
        >
          <GripVertical className="h-4 w-4 text-muted-foreground" />
        </div>
        {/* Posição: campo editável ou selo clicável */}
        {isEditing ? (
          <Input
            type="number"
            min={1}
            max={totalItems}
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onBlur={handlePositionSubmit}
            onKeyDown={handleKeyDown}
            className="w-14 h-7 text-center font-mono text-sm"
            autoFocus
          />
        ) : (
          <Badge 
            variant="secondary" 
            className="font-mono w-10 justify-center cursor-pointer hover:bg-primary hover:text-primary-foreground transition-colors"
            onClick={() => {
              setEditValue(String(index + 1));
              setIsEditing(true);
            }}
            title="Clique para editar a posição"
          >
            {index + 1}º
          </Badge>
        )}
        {/* Foto do produto (ou ícone, se não tiver) */}
        {product.image_url ? (
          <img
            src={product.image_url}
            alt={product.name}
            className="w-8 h-8 object-cover rounded"
          />
        ) : (
          <div className="w-8 h-8 bg-muted rounded flex items-center justify-center">
            <Package className="h-4 w-4 text-muted-foreground" />
          </div>
        )}
        <span className="font-mono text-sm text-muted-foreground">{product.code}</span>
        <span className="font-medium">{product.name}</span>
      </div>
    </div>
  );
}

/** Variáveis que o lojista pode clicar para inserir no template (o servidor troca pelos dados do produto). */
const TEMPLATE_VARIABLES = ['codigo', 'nome', 'cor', 'tamanho', 'valor', 'valor_original', 'valor_promo', 'observacao', 'variacoes'];

// ===== Seção: Tela principal do SendFlow =====
/** Componente da tela /sendflow. */
export default function SendFlow() {
  const { toast } = useToast();
  const { tenant } = useTenant();
  const backendSendFlow = useBackendSendFlow();

  // Estados principais
  const [products, setProducts] = useState<Product[]>([]);
  const [groups, setGroups] = useState<WhatsAppGroup[]>([]);
  const [selectedProducts, setSelectedProducts] = useState<Set<number>>(new Set());
  const [prioritizedProductIds, setPrioritizedProductIds] = useState<number[]>([]); // Ordem de prioridade dos produtos
  const [selectedGroups, setSelectedGroups] = useState<Set<string>>(new Set());
  const [messageTemplate, setMessageTemplate] = useState('');
  const templateRef = useRef<HTMLTextAreaElement>(null);

  // Insere {{variavel}} (sem espaços) na posição do cursor do template.
  const insertTemplateVariable = (name: string) => {
    const token = `{{${name}}}`;
    const el = templateRef.current;
    const start = el?.selectionStart ?? messageTemplate.length;
    const end = el?.selectionEnd ?? messageTemplate.length;
    setMessageTemplate(messageTemplate.slice(0, start) + token + messageTemplate.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };
  // Pausas escolhidas na tela; vão para job_data e são usadas pelo sendflow-process.
  const [perGroupDelaySeconds, setPerGroupDelaySeconds] = useState(10);
  const [perProductDelayMinutes, setPerProductDelayMinutes] = useState(3);
  
  // Estados para delays randomizados (anti-bloqueio)
  const [useRandomDelay, setUseRandomDelay] = useState(true); // Ativado por padrão
  const [minGroupDelaySeconds, setMinGroupDelaySeconds] = useState(3);
  const [maxGroupDelaySeconds, setMaxGroupDelaySeconds] = useState(15);
  
  // Estados de agendamento
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleTime, setScheduleTime] = useState('');
  
  // Estados de controle
  const [loading, setLoading] = useState(false);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [sending, setSending] = useState(false);
  const [whatsappConnected, setWhatsappConnected] = useState(false);
  const [checkingConnection, setCheckingConnection] = useState(false);
  const [showResumeControl, setShowResumeControl] = useState(true);
  
  // Estados de busca
  const [groupSearch, setGroupSearch] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [saleTypeFilter, setSaleTypeFilter] = useState<'ALL' | 'BAZAR' | 'LIVE'>('ALL');
  const [groupSortMode, setGroupSortMode] = useState<'name' | 'recent'>('name');
  const [lastSentByGroup, setLastSentByGroup] = useState<Record<string, string>>({});
  const [lastJobGroups, setLastJobGroups] = useState<{ id: string; name: string }[] | null>(null);
  const [lastJobWasScheduled, setLastJobWasScheduled] = useState(false);
  
  // Debounce para buscas
  const debouncedGroupSearch = useDebounce(groupSearch, 300);
  const debouncedProductSearch = useDebounce(productSearch, 300);
  
  // Helper para extrair número do código (C001 -> 1, C100 -> 100)
  const extractCodeNumber = (code: string): number => {
    const match = code.match(/[Cc]?(\d+)/);
    return match ? parseInt(match[1], 10) : 0;
  };
  
  // Filtros
  // Grupos: filtra pela busca e ordena por nome (A-Z) ou pelos que receberam envio mais recente.
  const filteredGroups = groups
    .filter(group => group.name.toLowerCase().includes(debouncedGroupSearch.toLowerCase()))
    .sort((a, b) => {
      if (groupSortMode === 'recent') {
        const ta = lastSentByGroup[a.id] ? new Date(lastSentByGroup[a.id]).getTime() : 0;
        const tb = lastSentByGroup[b.id] ? new Date(lastSentByGroup[b.id]).getTime() : 0;
        if (tb !== ta) return tb - ta;
      }
      return a.name.localeCompare(b.name);
    });
  
  // Produtos da tabela: só produtos-pai com estoque (somando as variações), filtrados pela busca
  // (a busca também acha pelo código/nome da variação) e ordenados pelo número do código.
  const filteredProducts = (() => {
    const term = debouncedProductSearch.toLowerCase().trim();
    const parents = products.filter((p: any) => !p.parent_product_id);
    const parentsById = new Map(parents.map((p) => [p.id, p]));
    // If search matches a child (variation) code/name, map it back to the parent
    const parentIdsFromChildren = new Set<number>();
    if (term) {
      for (const p of products as any[]) {
        if (!p.parent_product_id) continue;
        if (
          p.code?.toLowerCase().includes(term) ||
          p.name?.toLowerCase().includes(term)
        ) {
          if (parentsById.has(p.parent_product_id)) {
            parentIdsFromChildren.add(p.parent_product_id);
          }
        }
      }
    }
    // Estoque efetivo: se o produto tem variações ativas, soma o estoque delas
    const childStockByParent = new Map<number, number>();
    for (const p of products as any[]) {
      if (!p.parent_product_id) continue;
      childStockByParent.set(
        p.parent_product_id,
        (childStockByParent.get(p.parent_product_id) ?? 0) + Number(p.stock ?? 0)
      );
    }
    return parents
      .filter((product: any) => {
        const childStock = childStockByParent.get(product.id);
        const effective = childStock !== undefined ? childStock : Number(product.stock ?? 0);
        return effective > 0;
      })
      .filter((product) => {
        if (!term) return true;
        return (
          product.name.toLowerCase().includes(term) ||
          product.code.toLowerCase().includes(term) ||
          parentIdsFromChildren.has(product.id)
        );
      })
      .sort((a, b) => extractCodeNumber(a.code) - extractCodeNumber(b.code));
  })();
  
  // Lista de produtos priorizados para exibição (garantir sem duplicatas)
  const prioritizedProducts = [...new Set(prioritizedProductIds)]
    .map(id => products.find(p => p.id === id))
    .filter((p): p is Product => p !== undefined);

  // ===== Seção: Carregamento de dados (produtos, template, grupos e conexão) =====
  // Carregar dados iniciais
  useEffect(() => {
    if (tenant?.id) {
      loadProducts();
      loadTemplate();
      loadGroups();
      checkWhatsAppConnection();
    }
  }, [tenant?.id, saleTypeFilter]);

  /**
   * Confere se o WhatsApp da loja está conectado DE VERDADE: lê integration_whatsapp e pergunta
   * ao provedor (uazapi-instance-manager ou zapi-proxy). Atualiza whatsappConnected.
   */
  const checkWhatsAppConnection = async () => {
    if (!tenant?.id) return;

    setCheckingConnection(true);
    try {
      // Descobre o provider ativo
      const { data: integ, error: integErr } = await supabaseTenant.raw
        .from('integration_whatsapp')
        .select('is_active, provider, zapi_instance_id, uazapi_url, uazapi_token')
        .eq('tenant_id', tenant.id)
        .maybeSingle();

      if (integErr || !integ?.is_active) {
        setWhatsappConnected(false);
        return;
      }

      // Verifica status REAL na API do provider (não só flags do DB)
      if (integ.provider === 'uazapi') {
        if (!integ.uazapi_url || !integ.uazapi_token) {
          setWhatsappConnected(false);
          return;
        }
        const { data, error } = await supabaseTenant.raw.functions.invoke('uazapi-instance-manager', {
          body: { action: 'status', tenant_id: tenant.id }
        });
        if (error) {
          setWhatsappConnected(false);
          return;
        }
        setWhatsappConnected(!!data?.connected);
      } else {
        if (!integ.zapi_instance_id) {
          setWhatsappConnected(false);
          return;
        }
        const { data, error } = await supabaseTenant.raw.functions.invoke('zapi-proxy', {
          body: { action: 'status', tenant_id: tenant.id }
        });
        if (error) {
          setWhatsappConnected(false);
          return;
        }
        setWhatsappConnected(!!data?.connected);
      }
    } catch (error) {
      console.log('WhatsApp não conectado');
      setWhatsappConnected(false);
    } finally {
      setCheckingConnection(false);
    }
  };


  /**
   * Carrega os produtos ativos da loja (filtrando por Bazar/Live se escolhido), em páginas de 1000
   * até 9999, e também os produtos-pai inativos que têm variações ativas. Limpa a seleção.
   */
  const loadProducts = async () => {
    try {
      setLoading(true);
      let query = supabaseTenant
        .from('products')
        .select('*', { count: 'exact' })
        .eq('is_active', true);

      // Aplicar filtro de tipo de venda
      if (saleTypeFilter === 'BAZAR') {
        query = query.in('sale_type', ['BAZAR', 'AMBOS']);
      } else if (saleTypeFilter === 'LIVE') {
        query = query.in('sale_type', ['LIVE', 'AMBOS']);
      }

      // Mesma regra do /produtos: PostgREST pode impor max-rows (1000).
      // Pagina em lotes e concatena até 9999.
      const pageSize = 1000;
      const maxTotal = 9999;

      let all: Product[] = [];
      let from = 0;
      let totalCount: number | null = null;

      while (all.length < maxTotal) {
        const to = Math.min(from + pageSize - 1, maxTotal - 1);
        const { data, error, count } = await query.order('code').range(from, to);
        if (error) throw error;
        if (from === 0) totalCount = count ?? null;

        const chunk = (data ?? []) as Product[];
        all = all.concat(chunk);
        if (chunk.length < pageSize) break;
        from += pageSize;
      }

      console.log('📦 [SendFlow] Produtos carregados:', all.length, '| count(exact):', totalCount, '| pagesize:', pageSize);

      // Buscar produtos-pai (mesmo inativos) referenciados por variações ativas,
      // para que apareçam na listagem quando o pai foi desativado após criar filhos.
      const parentIdsFromChildren = Array.from(
        new Set(
          all
            .map((p: any) => p.parent_product_id)
            .filter((id: any) => id != null && !all.some((x: any) => x.id === id))
        )
      );

      if (parentIdsFromChildren.length > 0) {
        const { data: parentData, error: parentErr } = await supabaseTenant
          .from('products')
          .select('*')
          .in('id', parentIdsFromChildren as number[]);
        if (!parentErr && parentData) {
          all = all.concat(parentData as Product[]);
        }
      }

      setProducts(all);
      setSelectedProducts(new Set()); // Limpar seleção ao mudar filtro
      setPrioritizedProductIds([]); // Limpar priorização ao mudar filtro
    } catch (error) {
      console.error('Erro ao carregar produtos:', error);
      toast({
        title: 'Erro',
        description: 'Erro ao carregar produtos',
        variant: 'destructive'
      });
    } finally {
      setLoading(false);
    }
  };

  /** Carrega o último template "SENDFLOW" salvo pela loja; se não houver, usa um modelo padrão. */
  const loadTemplate = async () => {
    try {
      const data = await getLatestWhatsAppTemplate('SENDFLOW', tenant?.id);

      if (data) {
        setMessageTemplate(data.content);
      } else {
        const defaultTemplate = 
          '🛍️ *{{nome}}* ({{codigo}})\n\n' +
          '🎨 Cor: {{cor}}\n' +
          '📏 Tamanho: {{tamanho}}\n' +
          '💰 Valor: {{valor}}\n\n' +
          '📱 Para comprar, digite apenas o código: *{{codigo}}*';
        setMessageTemplate(defaultTemplate);
      }
    } catch (error) {
      console.error('Erro ao carregar template:', error);
    }
  };

  /**
   * Carrega os grupos onde o número é administrador (fe_groups.is_admin) e a data do último envio
   * de cada grupo (sendflow_tasks concluídas). Com forceSync=true, antes sincroniza com o WhatsApp (fe-list-groups).
   */
  const loadGroups = async (forceSync = false) => {
    if (!tenant?.id) return;

    setLoadingGroups(true);
    try {
      // Optionally trigger a live sync that repopulates is_admin from the provider
      if (forceSync) {
        const { data: syncResult, error: syncError } = await supabaseTenant.raw.functions.invoke('fe-list-groups', {
          body: { tenant_id: tenant.id, admin_only: true }
        });
        if (syncError) {
          console.warn('[sendflow] fe-list-groups error:', syncError.message);
        } else if (syncResult?.warning) {
          toast({ title: 'Atenção', description: syncResult.warning });
        }
      }

      // Load ONLY groups where the connected number is admin
      const { data, error } = await supabaseTenant.raw
        .from('fe_groups')
        .select('group_jid, group_name, participant_count, is_admin')
        .eq('tenant_id', tenant.id)
        .eq('is_admin', true)
        .order('group_name');

      if (error) throw error;

      const groupsList: WhatsAppGroup[] = (data || []).map((g: any) => ({
        id: g.group_jid,
        name: g.group_name || g.group_jid,
        participantCount: g.participant_count || undefined,
      }));

      setGroups(groupsList);

      // Load last-sent timestamp per group from sendflow_tasks
      try {
        const { data: sentTasks } = await supabaseTenant.raw
          .from('sendflow_tasks')
          .select('group_id, completed_at')
          .eq('tenant_id', tenant.id)
          .eq('status', 'completed')
          .not('completed_at', 'is', null)
          .order('completed_at', { ascending: false })
          .limit(2000);
        const map: Record<string, string> = {};
        for (const t of (sentTasks || []) as any[]) {
          if (t.group_id && !map[t.group_id]) map[t.group_id] = t.completed_at;
        }
        setLastSentByGroup(map);
      } catch (e) {
        console.warn('[sendflow] load last-sent failed', e);
      }

      if (groupsList.length === 0) {
        toast({
          title: 'Nenhum grupo de admin encontrado',
          description: forceSync
            ? 'O número conectado não é administrador de nenhum grupo sincronizado.'
            : 'Clique em "Atualizar" para sincronizar os grupos do WhatsApp.',
        });
      }
    } catch (error: any) {
      console.log('Erro ao carregar grupos:', error?.message);
      setGroups([]);
    } finally {
      setLoadingGroups(false);
    }
  };

  // ===== Seção: Ações do lojista (template, seleção e ordem) =====
  /** Salva o template atual como modelo "SENDFLOW" da loja e recarrega. */
  const saveTemplate = async () => {
    if (!messageTemplate.trim()) {
      toast({
        title: 'Erro',
        description: 'Digite um template de mensagem',
        variant: 'destructive'
      });
      return;
    }

    try {
      await saveWhatsAppTemplate({
        content: messageTemplate,
        title: 'SendFlow - Divulgação em Grupos',
        type: 'SENDFLOW',
        tenantId: tenant?.id,
      });

      await loadTemplate();

      toast({
        title: 'Sucesso',
        description: 'Template salvo com sucesso',
      });
    } catch (error) {
      console.error('Erro ao salvar template:', error);
      toast({
        title: 'Erro',
        description: 'Erro ao salvar template',
        variant: 'destructive'
      });
    }
  };

  /** Marca/desmarca um produto; ao marcar entra no fim da "Ordem de Envio", ao desmarcar sai dela. */
  const toggleProduct = (productId: number) => {
    const newSelection = new Set(selectedProducts);
    if (newSelection.has(productId)) {
      newSelection.delete(productId);
      // Remover da lista de priorização
      setPrioritizedProductIds(prev => prev.filter(id => id !== productId));
    } else {
      newSelection.add(productId);
      // Adicionar ao final da lista de priorização apenas se não existir (usar Set para garantir)
      setPrioritizedProductIds(prev => {
        const uniqueIds = new Set(prev);
        if (uniqueIds.has(productId)) return prev;
        return [...prev, productId];
      });
    }
    setSelectedProducts(newSelection);
  };

  /** Marca todos os produtos visíveis (na ordem do código) ou desmarca todos. */
  const toggleAllProducts = () => {
    if (selectedProducts.size === filteredProducts.length) {
      setSelectedProducts(new Set());
      setPrioritizedProductIds([]);
    } else {
      const allIds = filteredProducts.map(p => p.id);
      setSelectedProducts(new Set(allIds));
      // Garantir IDs únicos na ordem atual (código)
      setPrioritizedProductIds([...new Set(allIds)]);
    }
  };
  
  // Drag & Drop sensors
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );
  
  // Handler para drag & drop
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      setPrioritizedProductIds((items) => {
        const oldIndex = items.indexOf(active.id as number);
        const newIndex = items.indexOf(over.id as number);

        return arrayMove(items, oldIndex, newIndex);
      });
    }
  };

  // Função para mudar a posição de um produto diretamente pelo número
  const handlePositionChange = (productId: number, newPosition: number) => {
    setPrioritizedProductIds((items) => {
      const currentIndex = items.indexOf(productId);
      if (currentIndex === -1) return items;
      
      // newPosition é 1-indexed, precisamos converter para 0-indexed
      const targetIndex = Math.max(0, Math.min(newPosition - 1, items.length - 1));
      
      if (currentIndex === targetIndex) return items;
      
      return arrayMove(items, currentIndex, targetIndex);
    });
  };

  /** Marca/desmarca um grupo. */
  const toggleGroup = (groupId: string) => {
    const newSelection = new Set(selectedGroups);
    if (newSelection.has(groupId)) {
      newSelection.delete(groupId);
    } else {
      newSelection.add(groupId);
    }
    setSelectedGroups(newSelection);
  };

  // Seleciona/desmarca APENAS os grupos visíveis na lista (respeitando a busca)
  const toggleAllGroups = () => {
    const visibleIds = filteredGroups.map(g => g.id);
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedGroups.has(id));
    const newSelection = new Set(selectedGroups);
    if (allVisibleSelected) {
      visibleIds.forEach(id => newSelection.delete(id));
    } else {
      visibleIds.forEach(id => newSelection.add(id));
    }
    setSelectedGroups(newSelection);
  };

  /** Formata preço: 59.9 -> "R$ 59,90". */
  const formatPrice = (price: number) => {
    return `R$ ${price.toFixed(2).replace('.', ',')}`;
  };

  // ===== Seção: Enviar (começo do fluxo SendFlow) =====
  // Handler principal para iniciar envio (processado no backend)
  /**
   * Clique em "Enviar"/"Agendar Envio": valida a seleção, calcula o horário agendado (horário de Brasília)
   * e chama useBackendSendFlow.startSendFlowJob, que cria o job + a fila e dispara o servidor.
   * Se deu certo, guarda os grupos para a confirmação e limpa a seleção.
   */
  const handleSendMessages = async () => {
    // Validações antes de enviar.
    if (selectedProducts.size === 0) {
      toast({ title: 'Erro', description: 'Selecione pelo menos um produto', variant: 'destructive' });
      return;
    }
    if (selectedGroups.size === 0) {
      toast({ title: 'Erro', description: 'Selecione pelo menos um grupo', variant: 'destructive' });
      return;
    }
    if (!messageTemplate.trim()) {
      toast({ title: 'Erro', description: 'Digite um template de mensagem', variant: 'destructive' });
      return;
    }
    if (scheduleEnabled && (!scheduleDate || !scheduleTime)) {
      toast({ title: 'Erro', description: 'Defina a data e hora do agendamento', variant: 'destructive' });
      return;
    }
    
    // Build scheduled ISO string in Brasilia timezone
    let scheduledAt: string | null = null;
    if (scheduleEnabled && scheduleDate && scheduleTime) {
      scheduledAt = `${scheduleDate}T${scheduleTime}:00-03:00`;
      const scheduledDate = new Date(scheduledAt);
      if (scheduledDate <= new Date()) {
        toast({ title: 'Erro', description: 'A data/hora do agendamento deve ser no futuro', variant: 'destructive' });
        return;
      }
    }

    setSending(true);

    try {
      // Preparar dados do job mantendo a ordem priorizada
      const orderedProductIds = prioritizedProductIds.filter(id => selectedProducts.has(id));
      const selectedGroupArray = [...new Set(Array.from(selectedGroups))];
      
      console.log('📋 Ordem de envio determinada:', orderedProductIds);

      // Prepare product/group info for task generation
      const selectedProductList = orderedProductIds
        .map(id => products.find(p => p.id === id))
        .filter((p): p is Product => p !== undefined)
        .map(p => ({ id: p.id, code: p.code }));

      const selectedGroupList = selectedGroupArray.map(gid => {
        const group = groups.find(g => g.id === gid);
        return { id: gid, name: group?.name || gid };
      });

      // Iniciar job no backend com task queue
      const jobId = await backendSendFlow.startSendFlowJob(
        {
          productIds: orderedProductIds,
          groupIds: selectedGroupArray,
          messageTemplate,
          perGroupDelaySeconds,
          perProductDelayMinutes: perProductDelayMinutes || 3,
          useRandomDelay,
          minGroupDelaySeconds,
          maxGroupDelaySeconds
        },
        selectedProductList,
        selectedGroupList,
        scheduledAt
      );

      if (jobId) {
        // Guardar os grupos que entraram neste envio antes de limpar a seleção,
        // para exibir a confirmação de "para quais grupos foi enviado" abaixo do botão.
        setLastJobGroups(selectedGroupList);
        setLastJobWasScheduled(!!scheduledAt);

        // Limpar seleções após iniciar
        setSelectedProducts(new Set());
        setSelectedGroups(new Set());
        setPrioritizedProductIds([]);
      }
    } catch (error: any) {
      console.error('Erro ao iniciar envio:', error);
      toast({
        title: 'Erro',
        description: error.message || 'Erro ao iniciar envio',
        variant: 'destructive'
      });
    } finally {
      setSending(false);
    }
  };

  // Handler para retomar job pausado/interrompido
  const handleResumeJob = useCallback(async (job: SendingJob) => {
    await backendSendFlow.resumeSendFlowJob(job.id);
  }, [backendSendFlow]);

  // ===== Seção: Tela (JSX) =====
  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-foreground" style={{ fontFamily: "'Space Grotesk', Inter, sans-serif" }}>
            SendFlow
          </h1>
          <p className="text-muted-foreground mt-1">Envio automatizado de produtos para grupos do WhatsApp</p>
        </div>
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={checkWhatsAppConnection}
            disabled={checkingConnection}
            className="rounded-xl"
          >
            {checkingConnection ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            <span className="ml-2">Verificar Conexão</span>
          </Button>
          <div
            className={`flex items-center gap-2 px-4 py-2 rounded-xl border text-sm font-medium ${
              whatsappConnected
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-400'
                : 'bg-destructive/10 border-destructive/20 text-destructive'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${whatsappConnected ? 'bg-emerald-500 animate-pulse' : 'bg-destructive'}`}></span>
            {whatsappConnected ? 'WhatsApp Conectado' : 'WhatsApp Desconectado'}
          </div>
        </div>
      </div>

      {/* Progresso em tempo real de envio em outro dispositivo (com opção de retomar se travado) */}
      {!sending && (
        <SendingProgressLive jobType="sendflow" onResumeJob={(job) => handleResumeJob(job as any)} onNewSend={() => {
          // Reset is already done since selections were cleared on send start
        }} />
      )}

      {/* Card para retomar envio pausado */}
      {showResumeControl && !sending && (
        <SendingControl 
          jobType="sendflow" 
          onResume={handleResumeJob}
        />
      )}

      {/* Aviso de WhatsApp desconectado */}
      {!whatsappConnected && (
        <Card className="border-destructive">
          <CardHeader>
            <CardTitle className="text-destructive">⚠️ WhatsApp Desconectado</CardTitle>
            <CardDescription>
              Conecte o WhatsApp na página "Conexão WhatsApp" antes de enviar mensagens
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {/* Duas colunas: Grupos (esquerda) e Produtos (direita) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Grupos do WhatsApp */}
        <Card className="rounded-2xl border-border/60 bg-card/70 backdrop-blur-xl shadow-sm">
        <CardHeader>
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-primary/10 text-primary rounded-lg">
                <Users className="h-5 w-5" />
              </div>
              <CardTitle>Grupos do WhatsApp</CardTitle>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => loadGroups(true)}
                disabled={loadingGroups}
              >
                {loadingGroups ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                <span className="ml-2">Atualizar</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={toggleAllGroups}
                disabled={filteredGroups.length === 0}
              >
                {filteredGroups.length > 0 && filteredGroups.every(g => selectedGroups.has(g.id))
                  ? (groupSearch ? 'Desmarcar Visíveis' : 'Desmarcar Todos')
                  : (groupSearch ? 'Selecionar Visíveis' : 'Selecionar Todos')}
              </Button>
            </div>
          </div>
          <CardDescription>
            Apenas grupos onde o número conectado é <strong>administrador</strong> ({selectedGroups.size} selecionado(s))
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* Resumo dos grupos selecionados (inclui os que não estão visíveis na busca) */}
          {selectedGroups.size > 0 && (
            <div className="mb-4 rounded-lg border border-border/60 bg-muted/40 p-3">
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-sm font-medium">
                  Vai enviar para {selectedGroups.size} grupo(s):
                </p>
                <Button variant="ghost" size="sm" onClick={() => setSelectedGroups(new Set())}>
                  Limpar seleção
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {Array.from(selectedGroups).map((gid) => {
                  const g = groups.find(gr => gr.id === gid);
                  return (
                    <span
                      key={gid}
                      className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-background px-2.5 py-1 text-xs"
                    >
                      {g?.name || gid}
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() => toggleGroup(gid)}
                        aria-label={`Remover ${g?.name || gid}`}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            </div>
          )}
          {/* Campo de busca de grupos + ordenação */}
          <div className="flex flex-col sm:flex-row gap-2 mb-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Buscar grupos..."
                value={groupSearch}
                onChange={(e) => setGroupSearch(e.target.value)}
                className="pl-10"
              />
            </div>
            <Select value={groupSortMode} onValueChange={(v: 'name' | 'recent') => setGroupSortMode(v)}>
              <SelectTrigger className="w-full sm:w-56">
                <SelectValue placeholder="Ordenar por" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="name">Ordenar: Nome (A-Z)</SelectItem>
                <SelectItem value="recent">Ordenar: Últimos enviados</SelectItem>
              </SelectContent>
            </Select>
          </div>
          
          {/* Lista de grupos (carregando / vazia / lista com caixas de marcar) */}
          {loadingGroups ? (
            <div className="flex justify-center items-center py-8">
              <Loader2 className="h-8 w-8 animate-spin" />
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Users className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>{groups.length === 0 ? 'Nenhum grupo encontrado' : 'Nenhum grupo corresponde à busca'}</p>
              {groups.length === 0 && <p className="text-sm">Certifique-se de que o WhatsApp está conectado</p>}
            </div>
          ) : (
            <div className="space-y-3 max-h-64 overflow-y-auto">
              {filteredGroups.map((group) => (
                <div
                  key={group.id}
                  className="flex items-center space-x-3 p-3 rounded-lg border hover:bg-accent cursor-pointer"
                  onClick={() => toggleGroup(group.id)}
                >
                  <Checkbox
                    checked={selectedGroups.has(group.id)}
                    onCheckedChange={() => toggleGroup(group.id)}
                  />
                  <div className="flex-1">
                    <p className="font-medium">{group.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {group.participantCount !== undefined && group.participantCount > 0 
                        ? `${group.participantCount} participantes` 
                        : 'Grupo do WhatsApp'}
                      {lastSentByGroup[group.id] && (
                        <span className="ml-2 text-xs">
                          · Último envio: {new Date(lastSentByGroup[group.id]).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      )}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
        </Card>

        {/* Produtos */}
        <Card className="rounded-2xl border-border/60 bg-card/70 backdrop-blur-xl shadow-sm">
        <CardHeader>
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-primary/10 text-primary rounded-lg">
                <Package className="h-5 w-5" />
              </div>
              <CardTitle>Produtos</CardTitle>
            </div>
            <div className="flex items-center gap-2">
              <Select value={saleTypeFilter} onValueChange={(value: 'ALL' | 'BAZAR' | 'LIVE') => setSaleTypeFilter(value)}>
                <SelectTrigger className="w-[130px]">
                  <SelectValue placeholder="Tipo de Evento" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Todos</SelectItem>
                  <SelectItem value="BAZAR">Bazar</SelectItem>
                  <SelectItem value="LIVE">Live</SelectItem>
                </SelectContent>
              </Select>
              {/* ATENÇÃO: o texto do botão compara com products.length (todos, inclusive variações e sem estoque), mas a ação usa só os produtos visíveis; o texto pode não mudar para "Desmarcar Todos". */}
              <Button
                variant="outline"
                size="sm"
                onClick={toggleAllProducts}
                disabled={products.length === 0}
              >
                {selectedProducts.size === products.length ? 'Desmarcar Todos' : 'Selecionar Todos'}
              </Button>
            </div>
          </div>
          <CardDescription>
            Selecione os produtos que serão enviados ({selectedProducts.size} selecionado(s))
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* Campo de busca de produtos */}
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Buscar por nome ou código..."
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
              className="pl-10"
            />
          </div>
          
          {/* Tabela de produtos (clique na linha marca/desmarca) */}
          {loading ? (
            <div className="flex justify-center items-center py-8">
              <Loader2 className="h-8 w-8 animate-spin" />
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Package className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>{products.length === 0 ? 'Nenhum produto cadastrado' : 'Nenhum produto corresponde à busca'}</p>
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12"></TableHead>
                    <TableHead className="w-16">Foto</TableHead>
                    <TableHead>Código</TableHead>
                    <TableHead>Nome</TableHead>
                    <TableHead>Cor</TableHead>
                    <TableHead>Tamanho</TableHead>
                    <TableHead>Preço</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredProducts.map((product) => (
                    <TableRow
                      key={product.id}
                      className="cursor-pointer hover:bg-accent"
                      onClick={() => toggleProduct(product.id)}
                    >
                      <TableCell>
                        <Checkbox
                          checked={selectedProducts.has(product.id)}
                          onCheckedChange={() => toggleProduct(product.id)}
                        />
                      </TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <ZoomableImage
                          src={product.image_url || ''}
                          alt={product.name}
                          className="w-10 h-10"
                          containerClassName="w-10 h-10 rounded"
                          fallback={
                            <div className="w-10 h-10 bg-muted rounded flex items-center justify-center">
                              <Package className="h-4 w-4 text-muted-foreground" />
                            </div>
                          }
                        />
                      </TableCell>
                      <TableCell className="font-mono">{product.code}</TableCell>
                      <TableCell className="font-medium">{product.name}</TableCell>
                      <TableCell>{product.color || '-'}</TableCell>
                      <TableCell>{product.size || '-'}</TableCell>
                      <TableCell>{formatPrice(product.price)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
        </Card>
      </div>

      {/* Ordem de Envio / Priorização com Drag & Drop */}
      {prioritizedProducts.length > 0 && (
        <Card className="rounded-2xl border-border/60 bg-card/70 backdrop-blur-xl shadow-sm">
          <CardHeader>
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-primary/10 text-primary rounded-lg">
                  <GripVertical className="h-5 w-5" />
                </div>
                <CardTitle>Ordem de Envio</CardTitle>
              </div>
              <Badge variant="outline">
                {prioritizedProducts.length} produto(s) selecionado(s)
              </Badge>
            </div>
            <CardDescription>
              Arraste os produtos para reorganizar a ordem de envio. O primeiro da lista será enviado primeiro.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={prioritizedProductIds}
                strategy={verticalListSortingStrategy}
              >
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {prioritizedProducts.map((product, index) => (
                    <SortableProductItem
                      key={product.id}
                      product={product}
                      index={index}
                      totalItems={prioritizedProducts.length}
                      onPositionChange={handlePositionChange}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          </CardContent>
        </Card>
      )}

      {/* Template de Mensagem */}
      <Card className="rounded-2xl border-border/60 bg-card/70 backdrop-blur-xl shadow-sm">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-primary/10 text-primary rounded-lg">
              <Send className="h-5 w-5" />
            </div>
            <CardTitle>Template de Mensagem</CardTitle>
          </div>
          <CardDescription className="pt-1">
            Clique numa variável para inserir no texto, na posição do cursor.
          </CardDescription>
          <div className="flex flex-wrap gap-1.5 pt-2">
            {TEMPLATE_VARIABLES.map((v) => (
              <Badge
                key={v}
                variant="outline"
                role="button"
                tabIndex={0}
                className="cursor-pointer font-mono hover:bg-primary/10"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertTemplateVariable(v)}
                onKeyDown={(e) => e.key === 'Enter' && insertTemplateVariable(v)}
              >
                {`{{${v}}}`}
              </Badge>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <Textarea
            ref={templateRef}
            value={messageTemplate}
            onChange={(e) => setMessageTemplate(e.target.value)}
            rows={8}
            placeholder="Digite o template da mensagem..."
            className="font-mono text-sm rounded-xl"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={saveTemplate}>
              <Save className="h-4 w-4 mr-2" />
              Salvar Template
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Configurações de Envio */}
      <Card className="rounded-2xl border-border/60 bg-card/70 backdrop-blur-xl shadow-sm">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-primary/10 text-primary rounded-lg">
              <Clock className="h-5 w-5" />
            </div>
            <CardTitle>Configurações de Envio</CardTitle>
          </div>
          <CardDescription className="pt-1">
            Configure os intervalos entre mensagens para evitar bloqueios do WhatsApp
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Modo Anti-Bloqueio */}
          <div className="p-4 rounded-lg border-2 border-primary/20 bg-primary/5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-3">
                <div className="flex items-center justify-center h-10 w-10 rounded-full bg-primary/10">
                  <RefreshCw className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <Label className="text-base font-semibold">Modo Anti-Bloqueio</Label>
                  <p className="text-sm text-muted-foreground">
                    Usa intervalos aleatórios para simular comportamento humano
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-sm font-medium ${useRandomDelay ? 'text-primary' : 'text-muted-foreground'}`}>
                  {useRandomDelay ? 'Ativado' : 'Desativado'}
                </span>
                <Checkbox
                  checked={useRandomDelay}
                  onCheckedChange={(checked) => setUseRandomDelay(checked === true)}
                  className="h-5 w-5"
                />
              </div>
            </div>

            {useRandomDelay && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4 p-3 bg-background rounded-lg">
                <div>
                  <Label className="text-sm">Intervalo mínimo (segundos)</Label>
                  <Input
                    type="number"
                    value={minGroupDelaySeconds}
                    onChange={(e) => setMinGroupDelaySeconds(Math.max(1, Number(e.target.value)))}
                    min={1}
                    max={maxGroupDelaySeconds}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-sm">Intervalo máximo (segundos)</Label>
                  <Input
                    type="number"
                    value={maxGroupDelaySeconds}
                    onChange={(e) => setMaxGroupDelaySeconds(Math.max(minGroupDelaySeconds, Number(e.target.value)))}
                    min={minGroupDelaySeconds}
                    max={120}
                    className="mt-1"
                  />
                </div>
                <p className="col-span-full text-xs text-muted-foreground">
                  ⚡ Cada mensagem terá um delay aleatório entre {minGroupDelaySeconds}s e {maxGroupDelaySeconds}s
                </p>
              </div>
            )}
          </div>

          {/* Configuração de delay fixo (quando randomização está desativada) */}
          {!useRandomDelay && (
            <div>
              <Label>Delay entre grupos (segundos)</Label>
              <Input
                type="number"
                value={perGroupDelaySeconds}
                onChange={(e) => setPerGroupDelaySeconds(Number(e.target.value))}
                min={1}
                max={3600}
                className="mt-1"
              />
              <p className="text-sm text-muted-foreground mt-1">
                Tempo fixo de espera entre envios para grupos consecutivos
              </p>
            </div>
          )}

          <Separator />

          {/* Pausa entre produtos (minutos) */}
          <div>
            <Label>Delay entre produtos (minutos)</Label>
            <Input
              type="number"
              value={perProductDelayMinutes}
              onChange={(e) => setPerProductDelayMinutes(Number(e.target.value))}
              min={0}
              max={1440}
              className="mt-1"
            />
            <p className="text-sm text-muted-foreground mt-1">
              Após enviar um produto para todos os grupos, aguardar X minutos antes do próximo produto
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Status do Envio - Gerenciado pelo SendingProgressLive acima */}

      {/* Agendamento + Botão de Envio */}
      <Card className="rounded-2xl border-border/60 bg-card/70 backdrop-blur-xl shadow-sm">
        <CardContent className="pt-6 space-y-4">
          {/* Toggle de agendamento */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-muted/40 border border-border/50">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-primary/10 text-primary rounded-lg">
                <CalendarClock className="h-5 w-5" />
              </div>
              <Label htmlFor="schedule-toggle" className="font-medium cursor-pointer">Agendar envio</Label>
            </div>
            <Switch
              id="schedule-toggle"
              checked={scheduleEnabled}
              onCheckedChange={setScheduleEnabled}
            />
          </div>

          {/* Campos de data e hora do agendamento */}
          {scheduleEnabled && (
            <div className="flex gap-3 items-end p-3 rounded-xl border bg-muted/30">
              <div className="flex-1">
                <Label htmlFor="schedule-date" className="text-sm">Data</Label>
                <Input
                  id="schedule-date"
                  type="date"
                  value={scheduleDate}
                  onChange={(e) => setScheduleDate(e.target.value)}
                  // Dia de hoje em Brasília (toISOString é UTC e bloqueava "hoje" a partir das 21h)
                  min={new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })}
                  className="mt-1"
                />
              </div>
              <div className="flex-1">
                <Label htmlFor="schedule-time" className="text-sm">Hora</Label>
                <Input
                  id="schedule-time"
                  type="time"
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                  className="mt-1"
                />
              </div>
            </div>
          )}

          {/* Estimativa de tempo total do envio */}
          {/* ATENÇÃO: a estimativa usa sempre a pausa fixa (perGroupDelaySeconds), mesmo com o Modo Anti-Bloqueio (pausa aleatória) ligado. */}
          {selectedProducts.size > 0 && selectedGroups.size > 0 && (
            <div className="text-center text-sm text-muted-foreground bg-muted/50 px-4 py-2 rounded-xl">
              <Clock className="inline h-4 w-4 mr-1" />
              <span>
                Tempo estimado: {(() => {
                  const numProducts = selectedProducts.size;
                  const numGroups = selectedGroups.size;
                  const timePerProduct = numGroups * perGroupDelaySeconds;
                  const totalSeconds = (timePerProduct * numProducts) + ((numProducts - 1) * perProductDelayMinutes * 60);
                  const hours = Math.floor(totalSeconds / 3600);
                  const minutes = Math.floor((totalSeconds % 3600) / 60);
                  const seconds = totalSeconds % 60;
                  if (hours > 0) return `${hours}h ${minutes}min ${seconds}s`;
                  if (minutes > 0) return `${minutes}min ${seconds}s`;
                  return `${seconds}s`;
                })()}
              </span>
              <span className="ml-2 text-xs opacity-70">
                ({selectedProducts.size} produtos × {selectedGroups.size} grupos)
              </span>
            </div>
          )}

          {/* Botão principal: Enviar / Agendar -> handleSendMessages */}
          <Button
            onClick={() => handleSendMessages()}
            disabled={
              sending ||
              selectedProducts.size === 0 ||
              selectedGroups.size === 0 ||
              !messageTemplate.trim() ||
              !whatsappConnected ||
              (scheduleEnabled && (!scheduleDate || !scheduleTime))
            }
            size="lg"
            className="w-full h-14 rounded-xl text-base font-semibold shadow-lg shadow-primary/25 hover:shadow-xl hover:shadow-primary/30 transition-all hover:-translate-y-0.5"
          >
            {sending ? (
              <>
                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                {scheduleEnabled ? 'Agendando...' : 'Enviando...'}
              </>
            ) : scheduleEnabled ? (
              <>
                <CalendarClock className="mr-2 h-5 w-5" />
                Agendar Envio {selectedProducts.size > 0 && selectedGroups.size > 0 
                  ? `(${selectedProducts.size * selectedGroups.size} mensagens)`
                  : ''}
              </>
            ) : (
              <>
                <Send className="mr-2 h-5 w-5" />
                Enviar {selectedProducts.size > 0 && selectedGroups.size > 0 
                  ? `${selectedProducts.size * selectedGroups.size} mensagens`
                  : 'Mensagens'}
              </>
            )}
          </Button>
        </CardContent>
      </Card>

      {/* Confirmação pós-envio: quais grupos entraram neste job */}
      {lastJobGroups && lastJobGroups.length > 0 && (
        <Card className="rounded-2xl border-emerald-500/30 bg-emerald-500/5 shadow-sm">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-emerald-500/10 text-emerald-600 rounded-lg">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base">
                    {lastJobWasScheduled ? 'Envio agendado para' : 'Envio iniciado para'} {lastJobGroups.length} grupo(s)
                  </CardTitle>
                  <CardDescription>Confirme abaixo se os grupos certos foram selecionados</CardDescription>
                </div>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setLastJobGroups(null)}>
                Fechar
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {lastJobGroups.map((g) => (
                <span
                  key={g.id}
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-background px-2.5 py-1 text-xs"
                >
                  {g.name}
                </span>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Envios agendados (a key muda depois de cada envio para recarregar a lista) */}
      <ScheduledSendsList key={String(lastJobWasScheduled) + (lastJobGroups?.length ?? 0)} />

      {/* Histórico do que foi enviado hoje */}
      <SendflowTodayHistory />
    </div>
  );
}
