/**
 * Página "Suporte IA" do painel da loja.
 * Só monta a tela e entrega tudo ao componente de base de conhecimento do suporte
 * (onde a loja cadastra perguntas e respostas que o atendente de IA usa).
 * Quem usa: rota do painel de Suporte IA.
 */
import { SupportKnowledgeManager } from '@/components/support/SupportKnowledgeManager';
import { usePageTitle } from '@/hooks/usePageTitle';

/** Tela de Suporte IA: define o título da aba e mostra o gerenciador da base de conhecimento. */
export default function SuporteIAPage() {
  usePageTitle();
  
  return (
    <div className="container mx-auto px-3 md:px-4 py-4 md:py-6 max-w-6xl">
      <SupportKnowledgeManager />
    </div>
  );
}
