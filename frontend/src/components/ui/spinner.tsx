import * as React from "react";
import { cn } from "@/lib/utils";

const SIZES = {
  xs: "h-3 w-3 border-[1.5px]",
  sm: "h-4 w-4 border-2",
  md: "h-6 w-6 border-2",
  lg: "h-8 w-8 border-2",
  xl: "h-12 w-12 border-[3px]",
} as const;

export interface SpinnerProps extends React.HTMLAttributes<HTMLDivElement> {
  size?: keyof typeof SIZES;
  /** Read out by screen readers. Default "Loading". */
  label?: string;
  /** Centre the spinner in a padded block — for a whole list, card or page area. */
  center?: boolean;
}

/**
 * The one loading spinner. Inherits colour from `text-*` (primary by default).
 * Inside a button, prefer `<Button loading>` / `<SubmitButton>`.
 *
 * @example
 * if (loading) return <Spinner center label="Loading leave requests" />;
 *
 * @example
 * <Spinner size="sm" className="text-muted-foreground" />
 */
export function Spinner({ className, size = "md", label = "Loading", center = false, ...props }: SpinnerProps) {
  const spinner = (
    <div
      className={cn(
        "inline-block shrink-0 animate-spin rounded-full border-current border-t-transparent text-primary",
        SIZES[size],
        !center && className
      )}
      role="status"
      aria-label={label}
      {...(center ? {} : props)}
    >
      <span className="sr-only">{label}</span>
    </div>
  );

  if (!center) return spinner;

  return (
    <div className={cn("flex w-full items-center justify-center py-12", className)} {...props}>
      {spinner}
    </div>
  );
}

export default Spinner;
