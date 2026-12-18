import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { Loader2 } from "lucide-react"

import { cn } from "@/lib/utils"
import type { ButtonVariant, ComponentSize } from "@/types/ui"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-all duration-200 ease-out select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background [&_svg]:pointer-events-none [&_svg]:shrink-0 active:scale-[0.97]",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-md hover:shadow-lg hover:bg-primary-hover active:bg-primary-active dark:shadow-[0_0_12px_rgba(59,130,246,0.25)] dark:hover:shadow-[0_0_20px_rgba(59,130,246,0.35)]",
        destructive:
          "bg-destructive text-destructive-foreground shadow-md hover:shadow-lg hover:bg-destructive/90 active:bg-destructive/80 dark:shadow-[0_0_12px_rgba(239,68,68,0.2)]",
        outline:
          "border border-border-default bg-background shadow-xs hover:bg-accent hover:text-accent-foreground hover:border-border-strong active:bg-accent/80 dark:hover:border-[rgba(59,130,246,0.3)] dark:hover:shadow-[0_0_8px_rgba(59,130,246,0.1)]",
        secondary:
          "bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80 active:bg-secondary/70 dark:hover:bg-[rgba(255,255,255,0.08)]",
        ghost:
          "hover:bg-accent hover:text-accent-foreground active:bg-accent/80 dark:hover:bg-[rgba(255,255,255,0.06)]",
        link:
          "text-text-link underline-offset-4 hover:underline active:scale-100",
        success:
          "bg-success text-white shadow-md hover:shadow-lg hover:bg-success/90 active:bg-success/80 dark:shadow-[0_0_12px_rgba(74,222,128,0.2)]",
      } satisfies Record<ButtonVariant, string>,
      size: {
        xs: "h-7 min-h-[44px] sm:min-h-[28px] px-2.5 text-xs rounded-md [&_svg]:size-3",
        sm: "h-8 min-h-[44px] sm:min-h-[32px] px-3 text-xs rounded-md [&_svg]:size-3.5",
        default: "h-9 min-h-[44px] sm:min-h-[36px] px-4 py-2 text-sm [&_svg]:size-4",
        lg: "h-10 min-h-[44px] sm:min-h-[40px] px-6 text-sm rounded-lg [&_svg]:size-4",
        xl: "h-12 min-h-[44px] sm:min-h-[48px] px-8 text-base rounded-xl [&_svg]:size-5",
        icon: "h-9 w-9 min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg [&_svg]:size-4",
      } satisfies Record<ComponentSize, string>,
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** Render as a child component (Radix Slot pattern) */
  asChild?: boolean
  /** Show loading spinner and disable interaction */
  loading?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      loading = false,
      disabled = false,
      children,
      ...props
    },
    ref
  ) => {
    const Comp = asChild ? Slot : "button"
    const isDisabled = disabled || loading

    if (asChild) {
      return (
        <Comp
          className={cn(
            buttonVariants({ variant, size }),
            isDisabled && "opacity-disabled pointer-events-none",
            className
          )}
          ref={ref}
          disabled={isDisabled}
          aria-disabled={isDisabled || undefined}
          {...props}
        >
          {children}
        </Comp>
      )
    }

    return (
      <button
        className={cn(
          buttonVariants({ variant, size }),
          isDisabled && "opacity-disabled pointer-events-none",
          className
        )}
        ref={ref}
        disabled={isDisabled}
        aria-disabled={isDisabled || undefined}
        aria-busy={loading || undefined}
        {...props}
      >
        {loading && (
          <Loader2 className="animate-spin" aria-hidden="true" />
        )}
        {children}
      </button>
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
