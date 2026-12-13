/**
 * Hook useIsMobile: diz se a tela é de celular (largura menor que 768px) e atualiza quando a largura cruza esse limite.
 * Usado em várias telas para trocar o layout (ex.: SupportKnowledgeManager). Padrão do shadcn/ui.
 */
import * as React from "react"

/** Largura (px) a partir da qual a tela deixa de ser considerada celular. */
const MOBILE_BREAKPOINT = 768

/** Devolve true no celular e false no computador (false também antes da primeira medição). */
export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined)

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
    }
    mql.addEventListener("change", onChange)
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
    return () => mql.removeEventListener("change", onChange)
  }, [])

  return !!isMobile
}
