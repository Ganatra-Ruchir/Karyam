"use client";

import * as React from "react";
import { useFormContext } from "react-hook-form";
import { Button, type ButtonProps } from "@/components/ui/button";

export interface SubmitButtonProps extends Omit<ButtonProps, "loading"> {
  /** Force the pending state (e.g. a mutation's `isPending`). */
  pending?: boolean;
  /** Label while pending, e.g. "Saving…". Defaults to the normal label. */
  pendingText?: React.ReactNode;
}

/**
 * A button that cannot be pressed twice. It is disabled with a spinner while:
 * - `pending` is true, or
 * - it sits inside a react-hook-form `<Form>` that is submitting, or
 * - its own `onClick` returned a promise that has not settled yet.
 *
 * Defaults to `type="submit"`; pass `type="button"` for a standalone action.
 *
 * @example
 * <form onSubmit={handleSubmit}>
 *   ...
 *   <SubmitButton pending={saving} pendingText="Saving…">Save changes</SubmitButton>
 * </form>
 *
 * @example
 * // Async action: pending is tracked from the returned promise.
 * <SubmitButton type="button" variant="success" onClick={() => approve(id)}>Approve</SubmitButton>
 */
export const SubmitButton = React.forwardRef<HTMLButtonElement, SubmitButtonProps>(
  ({ pending, pendingText, onClick, children, type = "submit", disabled, ...props }, ref) => {
    // Null outside a <Form> provider.
    const form = useFormContext() as ReturnType<typeof useFormContext> | null;
    const [clickPending, setClickPending] = React.useState(false);
    const mounted = React.useRef(true);

    React.useEffect(() => {
      mounted.current = true;
      return () => {
        mounted.current = false;
      };
    }, []);

    const isPending = !!pending || clickPending || (type === "submit" && !!form?.formState.isSubmitting);

    const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
      if (isPending) {
        event.preventDefault();
        return;
      }
      const result = onClick?.(event) as unknown;
      if (result && typeof (result as Promise<unknown>).then === "function") {
        setClickPending(true);
        (result as Promise<unknown>).finally(() => {
          if (mounted.current) setClickPending(false);
        });
      }
    };

    return (
      <Button ref={ref} type={type} loading={isPending} disabled={disabled} onClick={handleClick} {...props}>
        {isPending && pendingText ? pendingText : children}
      </Button>
    );
  }
);
SubmitButton.displayName = "SubmitButton";

export default SubmitButton;
