import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border font-medium transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground shadow-sm dark:shadow-[0_0_8px_rgba(59,130,246,0.2)]",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground dark:bg-[rgba(255,255,255,0.08)]",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground shadow-sm dark:shadow-[0_0_8px_rgba(239,68,68,0.2)]",
        outline:
          "text-foreground border-border-default dark:border-[rgba(255,255,255,0.1)]",
        success:
          "border-transparent bg-success-subtle text-green-700 dark:bg-[rgba(74,222,128,0.1)] dark:text-green-300",
        warning:
          "border-transparent bg-warning-subtle text-amber-700 dark:bg-[rgba(251,191,36,0.1)] dark:text-amber-300",
        info:
          "border-transparent bg-info-subtle text-blue-700 dark:bg-[rgba(96,165,250,0.1)] dark:text-blue-300",
      },
      size: {
        sm: "px-2 py-0.5 text-[10px]",
        default: "px-2.5 py-0.5 text-xs",
        lg: "px-3 py-1 text-sm",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

const Badge = React.forwardRef<HTMLDivElement, BadgeProps>(
  ({ className, variant, size, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(badgeVariants({ variant, size }), className)}
      {...props}
    />
  )
)
Badge.displayName = "Badge"

export { Badge, badgeVariants }
