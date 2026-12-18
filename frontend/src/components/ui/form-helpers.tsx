"use client";

/**
 * Glue between react-hook-form, zod and this backend's validation errors.
 *
 * @example
 * const schema = z.object({
 *   title: z.string().trim().min(3, 'Give the goal a title of at least 3 characters'),
 *   dueDate: z.string().min(1, 'Pick a due date'),
 *   notes: z.string().max(500).optional(),
 * });
 *
 * function GoalForm() {
 *   const form = useZodForm(schema, { defaultValues: { title: '', dueDate: todayInputValue(), notes: '' } });
 *   const onSubmit = form.handleSubmit(async (values) => {
 *     try {
 *       await performanceAPI.createGoal(values);
 *       toast({ title: 'Goal created' });
 *     } catch (err) {
 *       applyServerErrors(form, err, { title: 'Could not create the goal' });
 *     }
 *   });
 *   return (
 *     <Form {...form}>
 *       <form onSubmit={onSubmit} className="space-y-4" noValidate>
 *         <FormTextField control={form.control} name="title" label="Title" required />
 *         <FormTextField control={form.control} name="dueDate" label="Due date" type="date" required />
 *         <FormTextareaField control={form.control} name="notes" label="Notes" />
 *         <FormRootError />
 *         <SubmitButton pendingText="Creating…">Create goal</SubmitButton>
 *       </form>
 *     </Form>
 *   );
 * }
 */

import * as React from "react";
import { useForm, useFormContext, type Control, type FieldPath, type FieldValues, type UseFormProps, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/use-toast";
import { extractFieldErrors, getErrorMessage } from "@/lib/errorHandler";

/** `useForm` with a zod schema as the resolver; values are typed from the schema. */
export function useZodForm<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  options?: Omit<UseFormProps<z.infer<TSchema>>, "resolver">
): UseFormReturn<z.infer<TSchema>> {
  return useForm<z.infer<TSchema>>({
    mode: "onTouched",
    ...options,
    resolver: zodResolver(schema),
  });
}

const ROOT_SERVER_ERROR = "root.server" as const;

export interface ApplyServerErrorsOptions {
  /** Toast title when the error is not field-level. Default "Could not save". */
  title?: string;
  /** Toast the general message when no field matched. Default true. */
  toast?: boolean;
  /** Server field name → form field name, where they differ. */
  fieldMap?: Record<string, string>;
}

/**
 * Puts a failed request's field errors on the matching form fields (400/422
 * from Joi, express-validator or `{ errors: { field: message } }`), so the
 * message appears under the input instead of in a toast. Anything that does
 * not match a field goes to `root.server` (render `<FormRootError />`) and, by
 * default, a toast.
 *
 * @returns true when at least one field error was applied.
 */
export function applyServerErrors<T extends FieldValues>(
  form: UseFormReturn<T>,
  error: unknown,
  options: ApplyServerErrorsOptions = {}
): boolean {
  const { title = "Could not save", toast: showToast = true, fieldMap = {} } = options;
  const fieldErrors = extractFieldErrors(error);
  const values = form.getValues() as Record<string, unknown>;
  let applied = 0;
  const leftover: string[] = [];

  for (const [serverName, message] of Object.entries(fieldErrors)) {
    const name = fieldMap[serverName] ?? serverName;
    const top = name.split(".")[0];
    if (top in values) {
      form.setError(name as FieldPath<T>, { type: "server", message }, { shouldFocus: applied === 0 });
      applied++;
    } else {
      leftover.push(message);
    }
  }

  if (applied === 0 || leftover.length > 0) {
    const message = leftover.length > 0 ? leftover.join(" ") : getErrorMessage(error, title);
    form.setError(ROOT_SERVER_ERROR as FieldPath<T>, { type: "server", message });
    if (showToast && applied === 0) {
      toast({ title, description: message, variant: "destructive" });
    }
  }

  return applied > 0;
}

/** Shows the form-level server error set by `applyServerErrors`, if any. */
export function FormRootError({ className }: { className?: string }) {
  const { formState } = useFormContext();
  const rootErrors = formState.errors.root as Record<string, { message?: string }> | undefined;
  const message = rootErrors?.server?.message;
  if (!message) return null;
  return (
    <p role="alert" className={className ?? "rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"}>
      {message}
    </p>
  );
}

interface BaseFieldProps<T extends FieldValues> {
  control: Control<T>;
  name: FieldPath<T>;
  label: React.ReactNode;
  description?: React.ReactNode;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}

const RequiredMark = () => <span className="text-destructive" aria-hidden="true"> *</span>;

/**
 * Label + input + description + inline error, correctly associated.
 *
 * @example
 * <FormTextField control={form.control} name="email" label="Work email" type="email" autoComplete="email" required />
 */
export function FormTextField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  disabled,
  className,
  ...inputProps
}: BaseFieldProps<T> & Omit<React.InputHTMLAttributes<HTMLInputElement>, "name" | "defaultValue" | "value">) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={className}>
          <FormLabel>
            {label}
            {required && <RequiredMark />}
          </FormLabel>
          <FormControl>
            <Input
              {...inputProps}
              {...field}
              value={field.value ?? ""}
              required={required}
              disabled={disabled || field.disabled}
            />
          </FormControl>
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

/** @example <FormTextareaField control={form.control} name="reason" label="Reason" rows={4} required /> */
export function FormTextareaField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  disabled,
  className,
  ...textareaProps
}: BaseFieldProps<T> & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "name" | "defaultValue" | "value">) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={className}>
          <FormLabel>
            {label}
            {required && <RequiredMark />}
          </FormLabel>
          <FormControl>
            <Textarea
              {...textareaProps}
              {...field}
              value={field.value ?? ""}
              required={required}
              disabled={disabled || field.disabled}
            />
          </FormControl>
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

export interface SelectOption {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

/**
 * @example
 * <FormSelectField control={form.control} name="category" label="Category" placeholder="Choose a category"
 *   options={[{ value: 'travel', label: 'Travel' }, { value: 'medical', label: 'Medical' }]} required />
 */
export function FormSelectField<T extends FieldValues>({
  control,
  name,
  label,
  description,
  required,
  disabled,
  className,
  options,
  placeholder = "Select…",
}: BaseFieldProps<T> & { options: SelectOption[]; placeholder?: string }) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={className}>
          <FormLabel>
            {label}
            {required && <RequiredMark />}
          </FormLabel>
          <Select value={field.value ?? ""} onValueChange={field.onChange} disabled={disabled || field.disabled}>
            <FormControl>
              <SelectTrigger onBlur={field.onBlur} ref={field.ref} aria-required={required || undefined}>
                <SelectValue placeholder={placeholder} />
              </SelectTrigger>
            </FormControl>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
