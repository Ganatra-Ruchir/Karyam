"use client";

import * as React from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface IconButtonProps extends Omit<ButtonProps, "children" | "aria-label"> {
  /** Required accessible name, also shown as the tooltip: "Delete contact", "Download file". */
  label: string;
  /** The icon element. It is hidden from assistive tech; `label` names the button. */
  icon: React.ReactNode;
  /** Show `label` as a hover/focus tooltip. Default true. */
  tooltip?: boolean;
}

/**
 * An icon-only button that always has an accessible name.
 *
 * @example
 * <IconButton label="Delete contact" icon={<Trash2 />} variant="ghost" onClick={() => remove(c._id)} />
 *
 * @example
 * <IconButton label="Edit" icon={<Pencil />} size="sm" tooltip={false} />
 */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, icon, tooltip = true, variant = "ghost", size = "icon", className, ...props }, ref) => {
    const button = (
      <Button
        ref={ref}
        type="button"
        variant={variant}
        size={size}
        aria-label={label}
        className={cn(size !== "icon" && "aspect-square px-0", className)}
        {...props}
      >
        <span aria-hidden="true" className="inline-flex">{icon}</span>
      </Button>
    );

    if (!tooltip) return button;

    return (
      <TooltipProvider delayDuration={300}>
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }
);
IconButton.displayName = "IconButton";

export default IconButton;
