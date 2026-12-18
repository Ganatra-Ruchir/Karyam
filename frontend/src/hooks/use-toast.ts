"use client"

/**
 * Re-export from the canonical toast implementation.
 * This file exists for backward compatibility with imports from '@/hooks/use-toast'.
 * The canonical implementation lives in '@/components/ui/use-toast'.
 */
export { useToast, toast } from "@/components/ui/use-toast"
export type { ToasterToast, ToastInput } from "@/components/ui/use-toast"
