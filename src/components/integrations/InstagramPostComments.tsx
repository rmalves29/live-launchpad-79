/**
 * InstagramPostComments — postagens (feed) do Instagram conectado e seus comentários (aba dentro de InstagramLiveComments).
 * Permite: comentar numa postagem, responder um comentário, mandar mensagem privada (Direct) para quem comentou,
 * ocultar/mostrar e excluir comentário.
 * Tudo passa pela Edge Function instagram-post-comments (o campo "action" diz o que fazer: sem action = listar posts,
 * 'comment', 'reply', 'private_reply', 'hide', 'delete'). Não lê tabelas do banco direto.
 */
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { MessageCircle, ExternalLink, RefreshCw, Instagram, Send, Loader2, EyeOff, Eye, Trash2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { useState } from 'react';

// ===== Seção: Tipos =====
/** Um comentário de uma postagem, como a Edge Function devolve. */
interface InstagramPostComment {
  id: string;
  text?: string;
  username?: string;
  timestamp?: string;
  hidden?: boolean;
}

/** Uma postagem do Instagram com sua lista de comentários. */
interface InstagramPost {
  id: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  comments_count?: number;
  like_count?: number;
  comments: InstagramPostComment[];
}

/** Props: loja (tenantId). */
interface InstagramPostCommentsProps {
  tenantId: string;
}

/** Resposta da listagem: @ da conta e postagens. */
interface InstagramPostCommentsResponse {
  account_username?: string | null;
  posts: InstagramPost[];
}

// ===== Seção: Componente principal =====
/** Tela de postagens e comentários. Recebe o tenantId (loja). */
export default function InstagramPostComments({ tenantId }: InstagramPostCommentsProps) {
  // Estado das caixinhas de resposta, novo comentário, Direct e do botão ocupado
  const [replyingTo, setReplyingTo] = useState<{ commentId: string; postId: string } | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [moderatingId, setModeratingId] = useState<string | null>(null);
  const [newCommentPostId, setNewCommentPostId] = useState<string | null>(null);
  const [newCommentText, setNewCommentText] = useState('');
  const [dmTo, setDmTo] = useState<string | null>(null);
  const [dmText, setDmText] = useState('');
  const [busy, setBusy] = useState(false);

  // ===== Seção: Ações (todas pela Edge Function instagram-post-comments) =====
  /** Chamada genérica à Edge Function com aviso de sucesso/erro. Devolve true se deu certo. */
  const call = async (body: Record<string, unknown>, okMsg: string, errMsg: string) => {
    setBusy(true);
    try {
      const response = await supabase.functions.invoke('instagram-post-comments', { body: { tenant_id: tenantId, ...body } });
      if (response.error || response.data?.error) {
        toast.error(response.data?.error || errMsg);
        return false;
      }
      toast.success(okMsg);
      return true;
    } catch {
      toast.error(errMsg);
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** Publica um comentário novo na postagem escolhida e recarrega a lista. */
  const handleNewComment = async () => {
    if (!newCommentPostId || !newCommentText.trim()) return;
    const ok = await call({ action: 'comment', media_id: newCommentPostId, message: newCommentText.trim() }, 'Comentário publicado na postagem!', 'Erro ao publicar comentário');
    if (ok) { setNewCommentText(''); setNewCommentPostId(null); refetch(); }
  };

  /** Envia mensagem privada (Direct) para quem fez o comentário (action 'private_reply'). */
  const handleSendDm = async () => {
    if (!dmTo || !dmText.trim()) return;
    const ok = await call({ action: 'private_reply', comment_id: dmTo, message: dmText.trim() }, 'Mensagem enviada! Ela aparece no Direct do Instagram da pessoa.', 'Erro ao enviar a mensagem');
    if (ok) { setDmText(''); setDmTo(null); }
  };

  // ===== Seção: Carregamento das postagens =====
  // Lista as postagens com comentários (cache de 1 minuto)
  const { data, isLoading, isFetching, refetch, error } = useQuery({
    queryKey: ['instagram-post-comments', tenantId],
    queryFn: async () => {
      const response = await supabase.functions.invoke('instagram-post-comments', {
        body: { tenant_id: tenantId },
      });

      if (response.error) {
        throw response.error;
      }

      return response.data as InstagramPostCommentsResponse;
    },
    enabled: !!tenantId,
    staleTime: 1000 * 60,
  });

  // Defensivo: a Meta às vezes devolve post sem a lista de comentários; isso nunca deve derrubar a tela.
  const posts = (Array.isArray(data?.posts) ? data!.posts : []).map((p) => ({
    ...p,
    comments: Array.isArray(p?.comments) ? p.comments.filter(Boolean) : [],
  }));

  /** Botão "Atualizar": recarrega e avisa se deu certo. */
  const handleRefresh = async () => {
    const result = await refetch();
    if (result.error) {
      console.error(result.error);
      toast.error('Não foi possível atualizar os comentários das postagens');
      return;
    }

    toast.success('Comentários das postagens atualizados');
  };

  /** Responde publicamente um comentário (action 'reply'). */
  const handleReply = async () => {
    if (!replyingTo || !replyText.trim()) return;
    setSending(true);
    try {
      const response = await supabase.functions.invoke('instagram-post-comments', {
        body: {
          tenant_id: tenantId,
          action: 'reply',
          comment_id: replyingTo.commentId,
          media_id: replyingTo.postId,
          message: replyText.trim(),
        },
      });
      if (response.error || response.data?.error) {
        toast.error(response.data?.error || 'Erro ao responder comentário');
      } else {
        toast.success('Resposta enviada com sucesso!');
        setReplyText('');
        setReplyingTo(null);
        refetch();
      }
    } catch {
      toast.error('Erro ao enviar resposta');
    } finally {
      setSending(false);
    }
  };

  /** Oculta ou mostra um comentário (action 'hide'). */
  const handleToggleHide = async (commentId: string, currentlyHidden: boolean) => {
    setModeratingId(commentId);
    try {
      const response = await supabase.functions.invoke('instagram-post-comments', {
        body: { tenant_id: tenantId, action: 'hide', comment_id: commentId, hide: !currentlyHidden },
      });
      if (response.error || response.data?.error) {
        toast.error(response.data?.error || 'Erro ao atualizar visibilidade do comentário');
      } else {
        toast.success(currentlyHidden ? 'Comentário exibido novamente' : 'Comentário ocultado');
        refetch();
      }
    } catch {
      toast.error('Erro ao atualizar visibilidade do comentário');
    } finally {
      setModeratingId(null);
    }
  };

  /** Exclui um comentário (action 'delete'). */
  const handleDelete = async (commentId: string) => {
    setModeratingId(commentId);
    try {
      const response = await supabase.functions.invoke('instagram-post-comments', {
        body: { tenant_id: tenantId, action: 'delete', comment_id: commentId },
      });
      if (response.error || response.data?.error) {
        toast.error(response.data?.error || 'Erro ao excluir comentário');
      } else {
        toast.success('Comentário excluído');
        refetch();
      }
    } catch {
      toast.error('Erro ao excluir comentário');
    } finally {
      setModeratingId(null);
    }
  };

  /** Formata data/hora como "dd/mm hh:mm". */
  const formatDateTime = (value?: string) => {
    if (!value) return '';
    const date = new Date(value);
    return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' +
      date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  };

  // ===== Seção: Tela =====
  // Estados de carregando, erro e sem postagens
  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
        <span className="text-sm">Carregando postagens...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
        Não foi possível carregar as postagens e comentários do Instagram.
      </div>
    );
  }

  if (posts.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground">
        <Instagram className="mb-3 h-10 w-10 opacity-40" />
        <p className="text-sm font-medium">Nenhuma postagem encontrada</p>
        <p className="mt-1 text-xs">Quando houver posts no Instagram, eles aparecerão aqui com seus comentários.</p>
      </div>
    );
  }

  // Lista de postagens
  return (
    <div className="space-y-4">
      {/* Cabeçalho com @ da conta, quantidade de posts e botão Atualizar */}
      <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2">
        <div>
          <p className="text-sm font-medium text-foreground">Posts e comentários da conta</p>
          <p className="text-xs text-muted-foreground">
            <span>{`${data?.account_username ? `@${data.account_username}` : 'Instagram conectado'} • ${posts.length} postagens carregadas`}</span>
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={handleRefresh} disabled={isFetching}>
          <RefreshCw className={`mr-1 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
          Atualizar
        </Button>
      </div>

      <ScrollArea className="h-[420px] pr-3">
        <div className="space-y-4">
          {posts.map((post) => {
            const previewImage = post.thumbnail_url || post.media_url;

            return (
              <Card key={post.id}>
                <CardContent className="space-y-4 p-4">
                  {/* Miniatura, tipo, número de comentários, data, legenda e link da postagem */}
                  <div className="flex items-start gap-3">
                    {previewImage ? (
                      <img
                        src={previewImage}
                        alt={post.caption ? `Prévia da postagem: ${post.caption.slice(0, 60)}` : 'Prévia da postagem do Instagram'}
                        className="h-16 w-16 rounded-md border object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div className="flex h-16 w-16 items-center justify-center rounded-md border bg-muted text-muted-foreground">
                        <Instagram className="h-5 w-5" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">{post.media_type || 'POST'}</Badge>
                        <Badge variant="outline">
                          <MessageCircle className="mr-1 h-3 w-3" />
                          <span>{`${post.comments.length} comentário${post.comments.length === 1 ? '' : 's'}`}</span>
                        </Badge>
                        {post.timestamp && (
                          <span className="text-xs text-muted-foreground">{formatDateTime(post.timestamp)}</span>
                        )}
                      </div>

                      <p className="text-sm text-foreground/85 break-words">
                        {post.caption?.trim() || 'Postagem sem legenda.'}
                      </p>

                      {post.permalink && (
                        <a
                          href={post.permalink}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Abrir postagem
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2 border-t pt-3">
                    {/* Caixa para comentar na postagem */}
                    {newCommentPostId === post.id ? (
                      <div className="flex items-center gap-2">
                        <Input
                          placeholder="Escreva um comentário nesta postagem..."
                          value={newCommentText}
                          onChange={(e) => setNewCommentText(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && !busy && handleNewComment()}
                          className="h-8 text-sm"
                          autoFocus
                        />
                        <Button size="sm" className="h-8" onClick={handleNewComment} disabled={busy || !newCommentText.trim()}>
                          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                        </Button>
                        <Button size="sm" variant="ghost" className="h-8" onClick={() => setNewCommentPostId(null)}>✕</Button>
                      </div>
                    ) : (
                      <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => { setNewCommentPostId(post.id); setNewCommentText(''); }}>
                        <MessageCircle className="mr-1 h-3 w-3" />
                        Comentar nesta postagem
                      </Button>
                    )}
                    {/* Lista de comentários com ações (responder, Direct, ocultar, excluir) */}
                    {post.comments.length === 0 ? (
                      <p className="text-xs text-muted-foreground">Esta postagem ainda não recebeu comentários.</p>
                    ) : (
                      post.comments.map((comment) => (
                        <div key={comment.id} className="rounded-md bg-muted/50 p-3 group">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-foreground">
                              <span>{`@${comment.username || 'desconhecido'}`}</span>
                            </span>
                            {comment.timestamp && (
                              <span className="text-[11px] text-muted-foreground">{formatDateTime(comment.timestamp)}</span>
                            )}
                            {comment.hidden && (
                              <Badge variant="secondary" className="text-[10px]">Oculto</Badge>
                            )}
                            <div className="ml-auto flex flex-wrap items-center gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2 text-xs"
                                onClick={() => {
                                  setReplyingTo({ commentId: comment.id, postId: post.id });
                                  setReplyText('');
                                }}
                              >
                                <Send className="mr-1 h-3 w-3" />
                                Responder
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2 text-xs"
                                onClick={() => { setDmTo(comment.id); setDmText(''); }}
                              >
                                <MessageCircle className="mr-1 h-3 w-3" />
                                Enviar mensagem (Direct)
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2 text-xs"
                                disabled={moderatingId === comment.id}
                                onClick={() => handleToggleHide(comment.id, !!comment.hidden)}
                              >
                                {moderatingId === comment.id ? (
                                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                                ) : comment.hidden ? (
                                  <Eye className="mr-1 h-3 w-3" />
                                ) : (
                                  <EyeOff className="mr-1 h-3 w-3" />
                                )}
                                <span>{comment.hidden ? 'Mostrar' : 'Ocultar'}</span>
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2 text-xs text-destructive hover:text-destructive"
                                disabled={moderatingId === comment.id}
                                onClick={() => handleDelete(comment.id)}
                              >
                                <Trash2 className="mr-1 h-3 w-3" />
                                Excluir
                              </Button>
                            </div>
                          </div>
                          <p className="mt-1 text-sm text-foreground/80 break-words">{comment.text || 'Comentário sem texto.'}</p>

                          {/* Caixa de mensagem privada (Direct) */}
                          {dmTo === comment.id && (
                            <div className="mt-2 space-y-1">
                              <p className="text-[11px] text-muted-foreground">
                                <span>{`Mensagem privada para @${comment.username || 'cliente'} (chega no Direct do Instagram dela).`}</span>
                              </p>
                              <div className="flex items-center gap-2">
                                <Input
                                  placeholder="Digite a mensagem..."
                                  value={dmText}
                                  onChange={(e) => setDmText(e.target.value)}
                                  onKeyDown={(e) => e.key === 'Enter' && !busy && handleSendDm()}
                                  className="h-8 text-sm"
                                  autoFocus
                                />
                                <Button size="sm" className="h-8" onClick={handleSendDm} disabled={busy || !dmText.trim()}>
                                  {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                                </Button>
                                <Button size="sm" variant="ghost" className="h-8" onClick={() => setDmTo(null)}>✕</Button>
                              </div>
                            </div>
                          )}

                          {/* Caixa de resposta pública */}
                          {replyingTo?.commentId === comment.id && (
                            <div className="mt-2 flex items-center gap-2">
                              <Input
                                placeholder="Digite sua resposta..."
                                value={replyText}
                                onChange={(e) => setReplyText(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && !sending && handleReply()}
                                className="h-8 text-sm"
                                autoFocus
                              />
                              <Button size="sm" className="h-8" onClick={handleReply} disabled={sending || !replyText.trim()}>
                                {sending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                              </Button>
                              <Button size="sm" variant="ghost" className="h-8" onClick={() => setReplyingTo(null)}>
                                ✕
                              </Button>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
