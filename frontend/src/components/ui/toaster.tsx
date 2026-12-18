"use client"

import {
  Toast,
  ToastViewport,
} from "@/components/ui/toast"
import { useToast } from "@/components/ui/use-toast"

/* ===================================================================
   TOASTER COMPONENT
   
   Renders the toast queue in the top-right corner with stacking.
   Uses aria-live="polite" for screen reader announcements.
   =================================================================== */

export function Toaster() {
  const { toasts, dismiss } = useToast()

  return (
    <ToastViewport aria-label="Notifications">
      {/* Screen reader announcement region */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {toasts
          .filter((t) => t.open !== false)
          .map((toast) => (
            <div key={toast.id}>
              {toast.title && <span>{toast.title}</span>}
              {toast.description && <span>{toast.description}</span>}
            </div>
          ))}
      </div>

      {/* Visible toast stack */}
      {toasts
        .filter((t) => t.open !== false)
        .map((toastItem) => (
          <Toast
            key={toastItem.id}
            id={toastItem.id}
            title={toastItem.title}
            description={toastItem.description}
            variant={toastItem.variant}
            action={toastItem.action}
            onDismiss={() => dismiss(toastItem.id)}
          />
        ))}
    </ToastViewport>
  )
}
