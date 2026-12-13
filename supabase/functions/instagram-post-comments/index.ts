/**
 * instagram-post-comments — comentários das postagens do Instagram da loja (não das lives).
 *
 * Quem chama: o painel InstagramPostComments (src/components/integrations), com o login do usuário.
 * Sem "action": lista as 12 postagens mais recentes (tirando lives) com até 50 comentários cada.
 * Com "action": responde um comentário (reply), publica comentário novo na postagem (comment), manda mensagem
 * privada a partir de um comentário (private_reply), oculta/mostra (hide) ou apaga (delete) um comentário.
 * Regras: hoje só funciona para a loja Mania de Mulher (id fixo abaixo); o usuário precisa ser da loja ou super admin.
 * Tabelas: profiles (loja e papel do usuário) e integration_instagram (token da conta). API: Graph do Instagram/Facebook.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Cabeçalhos CORS (permite chamada a partir do navegador).
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

// Única loja liberada para esta função (Mania de Mulher)
const MANIA_DE_MULHER_TENANT_ID = '08f2b1b9-3988-489e-8186-c60f0c0b0622';

// ===== Seção: Tipos (pedido recebido e dados do Instagram) =====
interface RequestBody {
  tenant_id: string;
}

interface InstagramMediaItem {
  id: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  comments_count?: number;
  like_count?: number;
  media_product_type?: string;
}

interface InstagramCommentItem {
  id: string;
  text?: string;
  username?: string;
  timestamp?: string;
  from?: {
    id?: string;
    username?: string;
  };
}

interface ReplyBody {
  tenant_id: string;
  action: 'reply';
  media_id: string;
  comment_id: string;
  message: string;
}

interface HideBody {
  tenant_id: string;
  action: 'hide';
  comment_id: string;
  hide: boolean;
}

interface DeleteBody {
  tenant_id: string;
  action: 'delete';
  comment_id: string;
}

// ===== Seção: Entrada da função =====
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  const timestamp = new Date().toISOString();

  try {
    // Confere o login do usuário (token do navegador)
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'Não autenticado' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const supabaseUser = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: userError,
    } = await supabaseUser.auth.getUser();

    if (userError || !user) {
      console.error(`[${timestamp}] [instagram-post-comments] Invalid token:`, userError?.message);
      return jsonResponse({ error: 'Token inválido ou expirado' }, 401);
    }

    const body = await req.json() as RequestBody;
    const tenantId = (body as any).tenant_id;
    const action = (body as any).action;

    if (!tenantId) {
      return jsonResponse({ error: 'tenant_id é obrigatório' }, 400);
    }

    // Função liberada só para a Mania de Mulher
    if (tenantId !== MANIA_DE_MULHER_TENANT_ID) {
      return jsonResponse({ error: 'Função disponível apenas para a empresa Mania de Mulher' }, 403);
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // O usuário precisa ser da loja (ou super admin)
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('tenant_id, role')
      .eq('id', user.id)
      .maybeSingle();

    if (profileError || !profile) {
      console.error(`[${timestamp}] [instagram-post-comments] Profile error:`, profileError);
      return jsonResponse({ error: 'Perfil não encontrado' }, 403);
    }

    const isSuperAdmin = profile.role === 'super_admin';
    if (!isSuperAdmin && profile.tenant_id !== tenantId) {
      return jsonResponse({ error: 'Sem permissão para acessar esta empresa' }, 403);
    }

    // Integração do Instagram ativa da loja (usa o token de página, se houver; senão o token da conta)
    const { data: integration, error: integrationError } = await supabase
      .from('integration_instagram')
      .select('instagram_account_id, page_access_token, access_token, instagram_username, is_active')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .maybeSingle();

    if (integrationError || !integration) {
      console.error(`[${timestamp}] [instagram-post-comments] Integration error:`, integrationError);
      return jsonResponse({ error: 'Integração do Instagram não encontrada ou inativa' }, 400);
    }

    const accessToken = integration.page_access_token || integration.access_token;
    if (!accessToken) {
      return jsonResponse({ error: 'Conta do Instagram sem credenciais suficientes para buscar postagens' }, 400);
    }

    // ===== Seção: Ações sobre comentários =====
    // Handle reply action
    if (action === 'reply') {
      const replyBody = body as unknown as ReplyBody;
      if (!replyBody.comment_id || !replyBody.message) {
        return jsonResponse({ error: 'comment_id e message são obrigatórios' }, 400);
      }

      const replyResponse = await fetch(
        `https://graph.instagram.com/v21.0/${replyBody.comment_id}/replies`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: replyBody.message,
            access_token: accessToken,
          }),
        }
      );

      const replyJson = await replyResponse.json().catch(() => ({}));

      if (!replyResponse.ok) {
        console.error(`[${timestamp}] [instagram-post-comments] Reply error:`, replyJson);
        return jsonResponse({
          error: replyJson?.error?.message || 'Erro ao responder comentário',
        }, replyResponse.status);
      }

      console.log(`[${timestamp}] [instagram-post-comments] Reply sent successfully:`, replyJson?.id);
      return jsonResponse({ success: true, comment_id: replyJson?.id });
    }

    // Novo comentário na postagem (comentário de primeiro nível, publicado pela conta conectada)
    if (action === 'comment') {
      const mediaId = String((body as any).media_id || '');
      const message = String((body as any).message || '').trim();
      if (!mediaId || !message) {
        return jsonResponse({ error: 'media_id e message são obrigatórios' }, 400);
      }
      const res = await fetch(`https://graph.instagram.com/v21.0/${mediaId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, access_token: accessToken }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error(`[${timestamp}] [instagram-post-comments] Comment error:`, json);
        return jsonResponse({ error: json?.error?.message || 'Erro ao publicar comentário' }, res.status);
      }
      console.log(`[${timestamp}] [instagram-post-comments] Comment published:`, json?.id);
      return jsonResponse({ success: true, comment_id: json?.id });
    }

    // Mensagem privada (DM) em resposta a um comentário, com o texto digitado na tela.
    // Usa a "private reply" da Meta (uma por comentário, até 7 dias depois do comentário).
    if (action === 'private_reply') {
      const commentId = String((body as any).comment_id || '');
      const message = String((body as any).message || '').trim();
      if (!commentId || !message) {
        return jsonResponse({ error: 'comment_id e message são obrigatórios' }, 400);
      }
      const base = integration.page_access_token ? 'https://graph.facebook.com/v19.0' : 'https://graph.instagram.com/v21.0';
      const res = await fetch(`${base}/me/messages?access_token=${encodeURIComponent(accessToken)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient: { comment_id: commentId }, message: { text: message } }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error(`[${timestamp}] [instagram-post-comments] Private reply error:`, json);
        return jsonResponse({ error: json?.error?.message || 'Erro ao enviar a mensagem' }, res.status);
      }
      console.log(`[${timestamp}] [instagram-post-comments] Private reply sent to comment ${commentId}`);
      return jsonResponse({ success: true, message_id: json?.message_id || null });
    }

    // Handle hide/unhide action (equivalente a "editar" — a API do Instagram
    // não permite alterar o texto de um comentário, só sua visibilidade)
    if (action === 'hide') {
      const hideBody = body as unknown as HideBody;
      if (!hideBody.comment_id) {
        return jsonResponse({ error: 'comment_id é obrigatório' }, 400);
      }

      const hideResponse = await fetch(
        `https://graph.instagram.com/v21.0/${hideBody.comment_id}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            hide: !!hideBody.hide,
            access_token: accessToken,
          }),
        }
      );

      const hideJson = await hideResponse.json().catch(() => ({}));

      if (!hideResponse.ok) {
        console.error(`[${timestamp}] [instagram-post-comments] Hide error:`, hideJson);
        return jsonResponse({
          error: hideJson?.error?.message || 'Erro ao ocultar/mostrar comentário',
        }, hideResponse.status);
      }

      console.log(`[${timestamp}] [instagram-post-comments] Comment ${hideBody.comment_id} hide=${hideBody.hide}`);
      return jsonResponse({ success: true });
    }

    // Handle delete action
    if (action === 'delete') {
      const deleteBody = body as unknown as DeleteBody;
      if (!deleteBody.comment_id) {
        return jsonResponse({ error: 'comment_id é obrigatório' }, 400);
      }

      const deleteResponse = await fetch(
        `https://graph.instagram.com/v21.0/${deleteBody.comment_id}?access_token=${encodeURIComponent(accessToken)}`,
        { method: 'DELETE' }
      );

      const deleteJson = await deleteResponse.json().catch(() => ({}));

      if (!deleteResponse.ok) {
        console.error(`[${timestamp}] [instagram-post-comments] Delete error:`, deleteJson);
        return jsonResponse({
          error: deleteJson?.error?.message || 'Erro ao excluir comentário',
        }, deleteResponse.status);
      }

      console.log(`[${timestamp}] [instagram-post-comments] Comment ${deleteBody.comment_id} deleted`);
      return jsonResponse({ success: true });
    }

    // ===== Seção: Listagem das postagens com comentários =====
    let accountId = integration.instagram_account_id;
    let accountUsername = integration.instagram_username;

    try {
      const profileResponse = await fetch(
        `https://graph.instagram.com/me?fields=id,username&access_token=${encodeURIComponent(accessToken)}`
      );
      const profileJson = await profileResponse.json().catch(() => ({}));

      if (profileResponse.ok) {
        if (profileJson?.id) {
          accountId = String(profileJson.id);
        }

        if (profileJson?.username) {
          accountUsername = String(profileJson.username);
        }
      } else {
        console.warn(`[${timestamp}] [instagram-post-comments] Profile resolve warning:`, profileJson);
      }
    } catch (profileError) {
      console.warn(`[${timestamp}] [instagram-post-comments] Profile resolve failed:`, profileError);
    }

    console.log(`[${timestamp}] [instagram-post-comments] Fetching media for account: ${accountId || 'me'}, token length: ${accessToken.length}`);

    // Busca as 12 postagens mais recentes e tira as lives
    const mediaResponse = await fetch(
      `https://graph.instagram.com/v21.0/me/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count,media_product_type&limit=12&access_token=${encodeURIComponent(accessToken)}`
    );

    const mediaJson = await mediaResponse.json().catch(() => ({}));

    if (!mediaResponse.ok) {
      console.error(`[${timestamp}] [instagram-post-comments] Media fetch error:`, mediaJson);
      return jsonResponse({
        error: mediaJson?.error?.message || 'Erro ao buscar postagens do Instagram',
      }, mediaResponse.status);
    }

    const mediaItems = Array.isArray(mediaJson?.data) ? mediaJson.data as InstagramMediaItem[] : [];
    const posts = mediaItems.filter((item) => item.media_product_type !== 'LIVE');

    // Busca até 50 comentários de cada postagem, todas ao mesmo tempo
    const postsWithComments = await Promise.all(
      posts.map(async (post) => {
        const commentsResponse = await fetch(
          `https://graph.instagram.com/v21.0/${post.id}/comments?fields=id,text,username,timestamp,hidden,from{id,username}&limit=50&access_token=${encodeURIComponent(accessToken)}`
        );

        const commentsJson = await commentsResponse.json().catch(() => ({}));
        let comments = commentsResponse.ok && Array.isArray(commentsJson?.data)
          ? commentsJson.data as InstagramCommentItem[]
          : [];

        // Resolve username from 'from' field if 'username' is missing
        comments = comments.map((c) => ({
          ...c,
          username: c.username || c.from?.username || null,
        }));

        return {
          ...post,
          comments,
        };
      })
    );

    return jsonResponse({
      account_id: accountId,
      account_username: accountUsername,
      posts: postsWithComments,
    });
  } catch (error: any) {
    console.error('[instagram-post-comments] Error:', error?.message || error);
    return jsonResponse({ error: 'Erro interno ao buscar comentários das postagens' }, 500);
  }
});

/** Atalho para responder JSON com CORS e o status escolhido. */
function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}
