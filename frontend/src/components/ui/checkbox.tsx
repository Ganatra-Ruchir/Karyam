"use client"

import * as React from "react"
import * as CheckboxPrimitive from "@radix-ui/react-checkbox"
import { Check, Minus } from "lucide-react"
import { cn } from "@/lib/utils"

export interface CheckboxProps
  extends React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root> {
  /** Whether the checkbox is in an indeterminate state */
  indeterminate?: boolean
}

const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  CheckboxProps
>(({ className, indeterminate, checked, onCheckedChange, ...props }, ref) => {
  // Handle indeterminate state mapping
  const resolvedChecked = indeterminate ? "indeterminate" : checked

  return (
    <CheckboxPrimitive.Root
      ref={ref}
      className={cn(
        // Base styles - visual size 16x16px
        "peer h-4 w-4 shrink-0 rounded-sm border border-border-default",
        // Touch target: 44x44px on mobile, 32x32px on desktop
        "relative before:absolute before:inset-[-14px] before:content-[''] md:before:inset-[-8px]",
        // Checked state
        "data-[state=checked]:bg-primary data-[state=checked]:border-primary data-[state=checked]:text-text-inverse",
        // Indeterminate state
        "data-[state=indeterminate]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:text-text-inverse",
        // Focus ring
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        // Disabled state
        "disabled:cursor-not-allowed disabled:opacity-disabled",
        // Transition
        "transition-colors duration-fast",
        className
      )}
      checked={resolvedChecked}
      onCheckedChange={onCheckedChange}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        className={cn("flex items-center justify-center text-current")}
      >
        {indeterminate || resolvedChecked === "indeterminate" ? (
          <Minus className="h-3 w-3" strokeWidth={3} />
        ) : (
          <Check className="h-3 w-3" strokeWidth={3} />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
})
Checkbox.displayName = "Checkbox"

export { Checkbox }
