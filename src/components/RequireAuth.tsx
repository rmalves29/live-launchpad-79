/**
 * RequireAuth — protege rotas que exigem usuário logado (usado no App.tsx).
 * - Afiliado logado vai para /afiliado.
 * - Sem login: mostra "Carregando sessão..." enquanto o useAuth carrega; depois manda para /auth,
 *   guardando a página de origem para voltar depois do login.
 */
import { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { Loader2 } from "lucide-react";

/** Recebe a página protegida (children). */
interface RequireAuthProps {
  children: ReactNode;
}

/** Componente porteiro: devolve a página, o carregamento ou o redirecionamento. */
export default function RequireAuth({ children }: RequireAuthProps) {
  const { user, profile, isLoading } = useAuth();
  const location = useLocation();

  // Afiliado não usa o painel da loja: vai para o portal da afiliada.
  if (user && profile?.role === 'affiliate') {
    return <Navigate to="/afiliado" replace />;
  }

  if (user) {
    return <>{children}</>;
  }

  // Sessão ainda carregando: tela de espera.
  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <span className="text-sm">Carregando sessão...</span>
      </div>
    );
  }

  // Não logado: vai para o login levando a página de origem em state.from.
  if (!user) {
    return <Navigate to="/auth" state={{ from: location }} replace />;
  }
}
