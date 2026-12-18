import * as React from "react"

import { cn } from "@/lib/utils"

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  /** Whether the input is in an error state */
  error?: boolean
  /** Error message displayed below the input */
  errorMessage?: string
  /** Leading icon rendered inside the input on the left */
  icon?: React.ReactNode
  /** Trailing element rendered inside the input on the right */
  suffix?: React.ReactNode
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, error, errorMessage, icon, suffix, id, disabled, ...props }, ref) => {
    // Called unconditionally: hooks must run in the same order on every render.
    const generatedId = React.useId()
    const inputId = id || generatedId
    const errorId = `${inputId}-error`

    const hasError = error || !!errorMessage

    return (
      <div className="w-full">
        <div className="relative">
          {/* Leading icon */}
          {icon && (
            <span
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground [&_svg]:size-4"
              aria-hidden="true"
            >
              {icon}
            </span>
          )}

          <input
            type={type}
            id={inputId}
            className={cn(
              "flex h-9 w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground",
              "shadow-xs transition-all duration-200 ease-out",
              "file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground",
              "placeholder:text-muted-foreground/70",
              "hover:border-border-strong",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring/30 focus-visible:border-primary",
              "dark:bg-[rgba(255,255,255,0.03)] dark:hover:bg-[rgba(255,255,255,0.05)] dark:focus-visible:bg-[rgba(255,255,255,0.05)]",
              "dark:focus-visible:ring-[rgba(59,130,246,0.3)] dark:focus-visible:border-[rgba(59,130,246,0.5)]",
              "disabled:cursor-not-allowed disabled:opacity-disabled disabled:bg-muted disabled:pointer-events-none",
              hasError
                ? "border-error focus-visible:ring-error/20 focus-visible:border-error"
                : "border-input",
              icon && "pl-9",
              suffix && "pr-9",
              className
            )}
            ref={ref}
            disabled={disabled}
            aria-invalid={hasError ? "true" : undefined}
            aria-describedby={hasError && errorMessage ? errorId : undefined}
            {...props}
          />

          {/* Trailing suffix */}
          {suffix && (
            <span
              className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground [&_svg]:size-4"
              aria-hidden="true"
            >
              {suffix}
            </span>
          )}
        </div>

        {/* Error message */}
        {hasError && errorMessage && (
          <p
            id={errorId}
            className="mt-1.5 text-xs text-error flex items-center gap-1"
            role="alert"
          >
            <svg className="size-3 shrink-0" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path fillRule="evenodd" d="M8 15A7 7 0 108 1a7 7 0 000 14zm.75-9.25a.75.75 0 00-1.5 0v3.5a.75.75 0 001.5 0v-3.5zM8 11a1 1 0 100 2 1 1 0 000-2z" clipRule="evenodd"/>
            </svg>
            {errorMessage}
          </p>
        )}
      </div>
    )
  }
)
Input.displayName = "Input"

export { Input }
