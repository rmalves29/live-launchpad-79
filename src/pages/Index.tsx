/**
 * Arquivo: pages/Index.tsx (rota "/")
 * Página inicial depois do login: só manda a lojista para /relatorios.
 * Enquanto redireciona, mostra "Redirecionando...". Usada em src/App.tsx (rota "/").
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

/** Tela da rota "/": redireciona para os relatórios assim que abre. */
export default function Home() {
  const navigate = useNavigate();
  
  useEffect(() => {
    // Redireciona para o painel principal
    navigate('/relatorios');
  }, [navigate]);

  // ATENÇÃO: o texto "Sistema de relatórios restaurado e diagnóstico de conexão ativo." parece sobra de uma correção antiga.
  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-background text-foreground p-4">
      <div className="max-w-2xl w-full text-center space-y-6">
        <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
          Redirecionando...
        </h1>
        <p className="text-muted-foreground">Sistema de relatórios restaurado e diagnóstico de conexão ativo.</p>
      </div>
    </div>
  );
}
