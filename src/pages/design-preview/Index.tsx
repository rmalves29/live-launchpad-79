import { useState } from "react";
import { PreviewSidebar } from "./_components/PreviewSidebar";
import { PedidosPreview } from "./_components/PedidosPreview";
import { ManualPreview } from "./_components/ManualPreview";
import { EditOrderModalPreview } from "./_components/EditOrderModalPreview";

/**
 * Página de pré-visualização de um novo visual (rota /design-preview, exige login, fora do menu do sistema).
 * É só um mockup com dados fictícios: não lê nem grava nada no banco.
 * Alterna entre a prévia da tela de Pedidos e a de Pedido Manual, e abre a prévia do modal de edição de pedido.
 */
export default function DesignPreview() {
  const [view, setView] = useState<"pedidos" | "manual">("pedidos");
  const [modal, setModal] = useState(false);

  return (
    <div className="min-h-screen bg-[#f9fafb] flex" style={{ fontFamily: "Inter, system-ui, sans-serif" }}>
      {/* Barra lateral falsa do mockup (troca entre as duas prévias) */}
      <PreviewSidebar current={view} onChange={setView} />
      <main className="flex-1 min-w-0">
        {/* Faixa amarela avisando que é modo preview + botão para alternar a prévia */}
        <div className="bg-[#fffbeb] border-b border-[#fde68a] px-8 py-2.5 text-[13px] text-[#92400e] flex items-center justify-between">
          <span>🎨 <strong>Modo preview</strong> — esta é uma página de teste isolada com dados fictícios. Nada do sistema atual foi alterado.</span>
          <button onClick={() => setView(view === "pedidos" ? "manual" : "pedidos")} className="text-[#92400e] underline font-medium">
            Alternar para {view === "pedidos" ? "Pedido Manual" : "Pedidos"}
          </button>
        </div>
        {view === "pedidos" ? <PedidosPreview onEdit={() => setModal(true)} /> : <ManualPreview />}
      </main>
      {/* Modal de edição de pedido (prévia), aberto pelo botão de editar da prévia de Pedidos */}
      <EditOrderModalPreview open={modal} onClose={() => setModal(false)} />
    </div>
  );
}
