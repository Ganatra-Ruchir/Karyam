"use client"

import * as React from "react"

import type { ToastActionElement, ToastType, ToastVariant } from "@/components/ui/toast"

/* ===================================================================
   STANDALONE TOAST QUEUE (Module-level state)
   
   This provides a global toast function that works without requiring
   a React context. It uses a pub/sub pattern so the Toaster component
   can subscribe to toast events.
   
   This maintains backward compatibility with existing code that imports:
     import { toast } from '@/components/ui/use-toast'
     import { useToast } from '@/components/ui/use-toast'
   =================================================================== */

const TOAST_LIMIT = 5
const TOAST_DEFAULT_DURATION = 5000

type ToasterToast = ToastType & {
  action?: ToastActionElement
}

const actionTypes = {
  ADD_TOAST: "ADD_TOAST",
  UPDATE_TOAST: "UPDATE_TOAST",
  DISMISS_TOAST: "DISMISS_TOAST",
  REMOVE_TOAST: "REMOVE_TOAST",
} as const

type ActionType = typeof actionTypes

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
      toastId?: string
    }
  | {
      type: ActionType["REMOVE_TOAST"]
      toastId?: string
    }

interface State {
  toasts: ToasterToast[]
}

let count = 0

function genId() {
  count = (count + 1) % Number.MAX_SAFE_INTEGER
  return count.toString()
}

const toastTimeouts = new Map<string, ReturnType<typeof setTimeout>>()

const addToRemoveQueue = (toastId: string, delay: number = 250) => {
  if (toastTimeouts.has(toastId)) {
    return
  }

  const timeout = setTimeout(() => {
    toastTimeouts.delete(toastId)
    dispatch({
      type: "REMOVE_TOAST",
      toastId,
    })
  }, delay)

  toastTimeouts.set(toastId, timeout)
}

const reducer = (state: State, action: Action): State => {
  switch (action.type) {
    case actionTypes.ADD_TOAST:
      return {
        ...state,
        toasts: [action.toast, ...state.toasts].slice(0, TOAST_LIMIT),
      }

    case actionTypes.UPDATE_TOAST:
      return {
        ...state,
        toasts: state.toasts.map((t) =>
          t.id === action.toast.id ? { ...t, ...action.toast } : t
        ),
      }

    case actionTypes.DISMISS_TOAST: {
      const { toastId } = action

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
            ? { ...t, open: false }
            : t
        ),
      }
    }

    case actionTypes.REMOVE_TOAST:
      if (action.toastId === undefined) {
        return { ...state, toasts: [] }
      }
      return {
        ...state,
        toasts: state.toasts.filter((t) => t.id !== action.toastId),
      }
  }
}

const listeners: Array<(state: State) => void> = []

let memoryState: State = { toasts: [] }

function dispatch(action: Action) {
  memoryState = reducer(memoryState, action)
  listeners.forEach((listener) => {
    listener(memoryState)
  })
}

/* ===================================================================
   TOAST FUNCTION
   
   Usage:
     toast({ title: "Success!", variant: "success" })
     toast({ title: "Error", description: "Something went wrong", variant: "error" })
     toast({ title: "Custom duration", duration: 10000 })
   =================================================================== */

type ToastInput = Omit<ToasterToast, "id"> & {
  duration?: number
}

function toast({ duration, ...props }: ToastInput) {
  const id = genId()
  const autoDismissDuration = duration ?? TOAST_DEFAULT_DURATION

  const update = (props: Partial<ToasterToast>) =>
    dispatch({
      type: actionTypes.UPDATE_TOAST,
      toast: { ...props, id },
    })

  const dismiss = () =>
    dispatch({ type: actionTypes.DISMISS_TOAST, toastId: id })

  dispatch({
    type: actionTypes.ADD_TOAST,
    toast: {
      ...props,
      id,
      open: true,
      onOpenChange: (open) => {
        if (!open) dismiss()
      },
    },
  })

  // Auto-dismiss after configured duration
  if (autoDismissDuration > 0) {
    const timer = setTimeout(() => {
      dismiss()
    }, autoDismissDuration)

    // Store timer so it can be cleared if manually dismissed
    toastTimeouts.set(`auto-${id}`, timer)
  }

  return {
    id,
    dismiss,
    update,
  }
}

/* ===================================================================
   USE TOAST HOOK
   
   Subscribes to the global toast state for rendering in the Toaster.
   =================================================================== */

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
    dismiss: (toastId?: string) =>
      dispatch({ type: actionTypes.DISMISS_TOAST, toastId }),
  }
}

export { useToast, toast }
export type { ToasterToast, ToastInput }
