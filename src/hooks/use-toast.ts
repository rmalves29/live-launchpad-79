/**
 * Sistema de avisos (toasts) do shadcn/ui: `toast({ title, description, variant })` mostra um aviso na tela.
 * Funciona com um estado global em memória (fora do React) + lista de ouvintes; o componente <Toaster/> do layout
 * usa useToast() para desenhar os avisos. Observação: o app também usa o `toast` da biblioteca sonner em muitas telas.
 */
import * as React from "react"

import type {
  ToastActionElement,
  ToastProps,
} from "@/components/ui/toast"

// ===== Seção: Configuração e tipos =====
// Só 1 aviso por vez; o aviso fechado é removido da memória depois de TOAST_REMOVE_DELAY ms (valor padrão do shadcn)
const TOAST_LIMIT = 1
const TOAST_REMOVE_DELAY = 1000000

/** Um aviso: propriedades do componente Toast + id, título, descrição e botão de ação opcional. */
type ToasterToast = ToastProps & {
  id: string
  title?: React.ReactNode
  description?: React.ReactNode
  action?: ToastActionElement
}

/** Nomes das ações do "reducer" (adicionar, atualizar, fechar e remover aviso). */
const actionTypes = {
  ADD_TOAST: "ADD_TOAST",
  UPDATE_TOAST: "UPDATE_TOAST",
  DISMISS_TOAST: "DISMISS_TOAST",
  REMOVE_TOAST: "REMOVE_TOAST",
} as const

// Contador para gerar ids únicos dos avisos
let count = 0

function genId() {
  count = (count + 1) % Number.MAX_SAFE_INTEGER
  return count.toString()
}

type ActionType = typeof actionTypes

/** Ações possíveis sobre a lista de avisos. */
type Action =
  | {
      type: ActionType["ADD_TOAST"]
      toast: ToasterToast
    }
  | {
      type: ActionType["UPDATE_TOAST"]
      toast: Partial<ToasterToast>
    }
  | {
      type: ActionType["DISMISS_TOAST"]
      toastId?: ToasterToast["id"]
    }
  | {
      type: ActionType["REMOVE_TOAST"]
      toastId?: ToasterToast["id"]
    }

/** Estado global: a lista de avisos visíveis. */
interface State {
  toasts: ToasterToast[]
}

// ===== Seção: Remoção automática =====
// Agenda a remoção do aviso depois que ele é fechado (um timer por aviso)
const toastTimeouts = new Map<string, ReturnType<typeof setTimeout>>()

const addToRemoveQueue = (toastId: string) => {
  if (toastTimeouts.has(toastId)) {
    return
  }

  const timeout = setTimeout(() => {
    toastTimeouts.delete(toastId)
    dispatch({
      type: "REMOVE_TOAST",
      toastId: toastId,
    })
  }, TOAST_REMOVE_DELAY)

  toastTimeouts.set(toastId, timeout)
}

// ===== Seção: Reducer (como cada ação muda a lista de avisos) =====
export const reducer = (state: State, action: Action): State => {
  switch (action.type) {
    case "ADD_TOAST":
      return {
        ...state,
        toasts: [action.toast, ...state.toasts].slice(0, TOAST_LIMIT),
      }

    case "UPDATE_TOAST":
      return {
        ...state,
        toasts: state.toasts.map((t) =>
          t.id === action.toast.id ? { ...t, ...action.toast } : t
        ),
      }

    case "DISMISS_TOAST": {
      const { toastId } = action

      // ! Side effects ! - This could be extracted into a dismissToast() action,
      // but I'll keep it here for simplicity
      if (toastId) {
        addToRemoveQueue(toastId)
      } else {
        state.toasts.forEach((toast) => {
          addToRemoveQueue(toast.id)
        })
      }

      return {
        ...state,
        toasts: state.toasts.map((t) =>
          t.id === toastId || toastId === undefined
            ? {
                ...t,
                open: false,
              }
            : t
        ),
      }
    }
    case "REMOVE_TOAST":
      if (action.toastId === undefined) {
        return {
          ...state,
          toasts: [],
        }
      }
      return {
        ...state,
        toasts: state.toasts.filter((t) => t.id !== action.toastId),
      }
  }
}

// ===== Seção: Estado global e envio de ações =====
// Ouvintes (cada useToast montado) e o estado atual em memória
const listeners: Array<(state: State) => void> = []

let memoryState: State = { toasts: [] }

/** Aplica a ação no estado global e avisa todos os ouvintes. */
function dispatch(action: Action) {
  memoryState = reducer(memoryState, action)
  listeners.forEach((listener) => {
    listener(memoryState)
  })
}

/** Dados para criar um aviso (sem o id, que é gerado). */
type Toast = Omit<ToasterToast, "id">

/** Cria e mostra um aviso; devolve o id e funções para fechar ou atualizar o aviso. */
function toast({ ...props }: Toast) {
  const id = genId()

  const update = (props: ToasterToast) =>
    dispatch({
      type: "UPDATE_TOAST",
      toast: { ...props, id },
    })
  const dismiss = () => dispatch({ type: "DISMISS_TOAST", toastId: id })

  dispatch({
    type: "ADD_TOAST",
    toast: {
      ...props,
      id,
      open: true,
      onOpenChange: (open) => {
        if (!open) dismiss()
      },
    },
  })

  return {
    id: id,
    dismiss,
    update,
  }
}

/** Hook: devolve a lista de avisos atual, a função toast e dismiss (fecha um aviso, ou todos sem id). */
function useToast() {
  const [state, setState] = React.useState<State>(memoryState)

  React.useEffect(() => {
    listeners.push(setState)
    return () => {
      const index = listeners.indexOf(setState)
      if (index > -1) {
        listeners.splice(index, 1)
      }
    }
  }, [state])

  return {
    ...state,
    toast,
    dismiss: (toastId?: string) => dispatch({ type: "DISMISS_TOAST", toastId }),
  }
}

export { useToast, toast }
