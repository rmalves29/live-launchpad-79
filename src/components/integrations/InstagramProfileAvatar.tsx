/**
 * InstagramProfileAvatar — foto de perfil do Instagram conectado (usada em InstagramIntegration).
 * Tenta primeiro a Edge Function instagram-profile-avatar (com tenant_id e um carimbo de tempo para não usar cache)
 * e, se a imagem falhar, tenta a URL profile_picture_url salva. Se nenhuma funcionar, mostra um ícone de usuário.
 */
import { useEffect, useMemo, useState } from 'react';
import { User } from 'lucide-react';

import { Avatar } from '@/components/ui/avatar';

/** Props: loja (tenantId), @ do perfil e URL da foto já salva (opcional). */
interface InstagramProfileAvatarProps {
  tenantId: string;
  username?: string | null;
  profilePictureUrl?: string | null;
}

/** Componente do avatar. Troca para a próxima fonte quando a imagem dá erro. */
export default function InstagramProfileAvatar({
  tenantId,
  username,
  profilePictureUrl,
}: InstagramProfileAvatarProps) {
  // Lista de fontes da foto, em ordem de preferência, sem repetidas
  const sources = useMemo(() => {
    const candidates: string[] = [];

    try {
      const base = "https://hxtbsieodbtzgcvvkeqx.supabase.co";
      if (tenantId && base) {
        candidates.push(
          `${base}/functions/v1/instagram-profile-avatar?tenant_id=${encodeURIComponent(tenantId)}&t=${Date.now()}`
        );
      }
    } catch {
      // ignore
    }

    if (profilePictureUrl) {
      candidates.push(profilePictureUrl);
    }

    return Array.from(new Set(candidates.filter(Boolean)));
  }, [tenantId, profilePictureUrl]);

  // Qual fonte está sendo tentada agora (volta para a primeira quando a lista muda)
  const [sourceIndex, setSourceIndex] = useState(0);

  useEffect(() => {
    setSourceIndex(0);
  }, [sources]);

  const currentSrc = sources[sourceIndex] ?? null;

  // Sem fonte restante: mostra o ícone padrão
  const showFallback = !currentSrc;

  return (
    <Avatar className="h-16 w-16 border-2 border-border shadow-sm">
      {showFallback ? (
        <div className="flex h-full w-full items-center justify-center bg-muted text-muted-foreground">
          <User className="h-6 w-6" />
        </div>
      ) : (
        <img
          src={currentSrc}
          alt={username ? `Foto do perfil de @${username}` : 'Instagram profile'}
          className="h-full w-full object-cover"
          referrerPolicy="no-referrer"
          loading="eager"
          onError={() => setSourceIndex((prev) => prev + 1)}
        />
      )}
    </Avatar>
  );
}
