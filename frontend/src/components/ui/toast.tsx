"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { X, CheckCircle2, AlertCircle, AlertTriangle, Info } from "lucide-react"
import { cn } from "@/lib/utils"

/* ===================================================================
   TOAST VARIANT DEFINITIONS (CVA)
   Uses design tokens for all styling — no hardcoded colors.
   =================================================================== */

const toastVariants = cva(
  [
    "group pointer-events-auto relative flex w-full items-start gap-3 overflow-hidden",
    "rounded-lg border p-4 pr-10 shadow-lg",
    "transition-all duration-normal ease-out",
  ].join(" "),
  {
    variants: {
      variant: {
        default:
          "border-border-default bg-bg-primary text-text-primary",
        success:
          "border-green-200 bg-success-subtle text-green-800 dark:border-green-800 dark:text-green-200",
        error:
          "border-red-200 bg-error-subtle text-red-800 dark:border-red-800 dark:text-red-200",
        destructive:
          "border-red-200 bg-error-subtle text-red-800 dark:border-red-800 dark:text-red-200",
        warning:
          "border-amber-200 bg-warning-subtle text-amber-800 dark:border-amber-800 dark:text-amber-200",
        info:
          "border-blue-200 bg-info-subtle text-blue-800 dark:border-blue-800 dark:text-blue-200",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export type ToastVariant = "default" | "success" | "error" | "destructive" | "warning" | "info"

/* ===================================================================
   TOAST TYPE DEFINITIONS
   =================================================================== */

export interface ToastType {
  id: string
  title?: React.ReactNode
  description?: React.ReactNode
  variant?: ToastVariant
  duration?: number
  action?: React.ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

// Omit native `title` from div props — we accept ReactNode for it instead of the native string attribute.
export type ToastProps = Omit<React.ComponentPropsWithoutRef<"div">, "title"> &
  VariantProps<typeof toastVariants> & {
    id: string
    title?: React.ReactNode
    description?: React.ReactNode
    action?: React.ReactNode
    open?: boolean
    onOpenChange?: (open: boolean) => void
    onDismiss?: () => void
  }

export type ToastActionElement = React.ReactElement

/* ===================================================================
   TOAST ICON MAP
   =================================================================== */

const variantIcons: Record<ToastVariant, React.ReactNode> = {
  default: null,
  success: <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />,
  error: <AlertCircle className="h-5 w-5 shrink-0 text-error" aria-hidden="true" />,
  destructive: <AlertCircle className="h-5 w-5 shrink-0 text-error" aria-hidden="true" />,
  warning: <AlertTriangle className="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />,
  info: <Info className="h-5 w-5 shrink-0 text-info" aria-hidden="true" />,
}

/* ===================================================================
   TOAST COMPONENTS
   =================================================================== */

const Toast = React.forwardRef<HTMLDivElement, ToastProps>(
  ({ className, variant = "default", id, title, description, action, onDismiss, ...props }, ref) => {
    const icon = variantIcons[variant || "default"]

    return (
      <div
        ref={ref}
        role="alert"
        aria-atomic="true"
        className={cn(
          toastVariants({ variant }),
          "animate-slide-in-right",
          className
        )}
        data-toast-id={id}
        {...props}
      >
        {icon}
        <div className="grid flex-1 gap-1">
          {title && <ToastTitle>{title}</ToastTitle>}
          {description && <ToastDescription>{description}</ToastDescription>}
          {action && <div className="mt-2">{action}</div>}
        </div>
        <ToastClose onClick={onDismiss} />
      </div>
    )
  }
)
Toast.displayName = "Toast"

/* ===================================================================
   TOAST CLOSE BUTTON
   =================================================================== */

interface ToastCloseProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {}

const ToastClose = React.forwardRef<HTMLButtonElement, ToastCloseProps>(
  ({ className, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      aria-label="Dismiss notification"
      className={cn(
        "absolute right-2 top-2 rounded-md p-1.5",
        "text-text-secondary opacity-0 transition-all duration-fast",
        "hover:text-text-primary hover:bg-bg-tertiary",
        "focus:opacity-100 focus:outline-none focus:ring-2 focus:ring-focus-ring focus:ring-offset-2",
        "group-hover:opacity-100",
        className
      )}
      {...props}
    >
      <X className="h-4 w-4" />
    </button>
  )
)
ToastClose.displayName = "ToastClose"

/* ===================================================================
   TOAST TITLE
   =================================================================== */

const ToastTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h3
    ref={ref}
    className={cn("text-sm font-semibold leading-tight", className)}
    {...props}
  />
))
ToastTitle.displayName = "ToastTitle"

/* ===================================================================
   TOAST DESCRIPTION
   =================================================================== */

const ToastDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("text-sm opacity-90 leading-normal", className)}
    {...props}
  />
))
ToastDescription.displayName = "ToastDescription"

/* ===================================================================
   TOAST ACTION
   =================================================================== */

const ToastAction = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ className, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    className={cn(
      "inline-flex h-8 shrink-0 items-center justify-center rounded-md border px-3",
      "text-sm font-medium transition-colors duration-fast",
      "border-border-default bg-transparent hover:bg-bg-tertiary",
      "focus:outline-none focus:ring-2 focus:ring-focus-ring focus:ring-offset-2",
      "disabled:pointer-events-none disabled:opacity-disabled",
      className
    )}
    {...props}
  />
))
ToastAction.displayName = "ToastAction"

/* ===================================================================
   TOAST VIEWPORT (Container for all toasts)
   Positioned top-right with stacking behavior.
   =================================================================== */

interface ToastViewportProps extends React.HTMLAttributes<HTMLDivElement> {
  children?: React.ReactNode
}

const ToastViewport = React.forwardRef<HTMLDivElement, ToastViewportProps>(
  ({ className, children, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "fixed top-4 right-4 z-toast flex flex-col gap-2",
        "w-full max-w-[420px] pointer-events-none",
        "max-sm:top-4 max-sm:right-4 max-sm:left-4 max-sm:max-w-none",
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
)
ToastViewport.displayName = "ToastViewport"

/* ===================================================================
   TOAST PROVIDER (Context-based toast queue management)
   =================================================================== */

const TOAST_LIMIT = 5
const TOAST_DEFAULT_DURATION = 5000

interface ToastContextType {
  toasts: ToastType[]
  addToast: (toast: Omit<ToastType, "id">) => string
  removeToast: (id: string) => void
  dismissToast: (id: string) => void
}

const ToastContext = React.createContext<ToastContextType | null>(null)

const ToastProvider = ({ children }: { children: React.ReactNode }) => {
  const [toasts, setToasts] = React.useState<ToastType[]>([])
  const timersRef = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const removeToast = React.useCallback((id: string) => {
    // Clear any existing timer
    const timer = timersRef.current.get(id)
    if (timer) {
      clearTimeout(timer)
      timersRef.current.delete(id)
    }
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const dismissToast = React.useCallback((id: string) => {
    // Mark as closed, then remove after animation
    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, open: false } : t))
    )
    // Remove after exit animation duration
    setTimeout(() => {
      removeToast(id)
    }, 250)
  }, [removeToast])

  const addToast = React.useCallback(
    (toast: Omit<ToastType, "id">) => {
      const id = Math.random().toString(36).substring(2, 11)
      const newToast: ToastType = { ...toast, id, open: true }

      setToasts((prev) => {
        const updated = [newToast, ...prev]
        // Enforce toast limit — remove oldest if over limit
        if (updated.length > TOAST_LIMIT) {
          const removed = updated.slice(TOAST_LIMIT)
          removed.forEach((t) => {
            const timer = timersRef.current.get(t.id)
            if (timer) {
              clearTimeout(timer)
              timersRef.current.delete(t.id)
            }
          })
          return updated.slice(0, TOAST_LIMIT)
        }
        return updated
      })

      // Set auto-dismiss timer
      const duration = toast.duration ?? TOAST_DEFAULT_DURATION
      if (duration > 0) {
        const timer = setTimeout(() => {
          dismissToast(id)
        }, duration)
        timersRef.current.set(id, timer)
      }

      return id
    },
    [dismissToast]
  )

  // Cleanup timers on unmount
  React.useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => clearTimeout(timer))
      timersRef.current.clear()
    }
  }, [])

  return (
    <ToastContext.Provider value={{ toasts, addToast, removeToast, dismissToast }}>
      {children}
    </ToastContext.Provider>
  )
}

/* ===================================================================
   USE TOAST HOOK (Context-based)
   =================================================================== */

const useToastContext = () => {
  const context = React.useContext(ToastContext)
  if (!context) {
    throw new Error("useToastContext must be used within a ToastProvider")
  }
  return context
}

export {
  toastVariants,
  ToastProvider,
  ToastViewport,
  Toast,
  ToastTitle,
  ToastDescription,
  ToastClose,
  ToastAction,
  useToastContext,
  TOAST_LIMIT,
  TOAST_DEFAULT_DURATION,
}
