"use client";

import * as React from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";
import { getErrorMessage } from "@/lib/errorHandler";

export interface ComboboxOption {
  /** Stable id sent to the API, e.g. a team member's `_id`. */
  value: string;
  /** What the person reads and searches by. */
  label: string;
  /** Secondary line, e.g. email or department. */
  description?: string;
  disabled?: boolean;
}

export type LoadOptions = (query: string, context: { signal: AbortSignal }) => Promise<ComboboxOption[]>;

interface ComboboxBaseProps {
  /**
   * Server search. Called with the trimmed query after `debounceMs`; a
   * response that arrives after a newer request is ignored.
   */
  loadOptions: LoadOptions;
  debounceMs?: number;
  /** Do not search until the query is this long. Default 0 (load on open). */
  minQueryLength?: number;
  placeholder?: string;
  /** Shown when the search returns nothing. Default "No matches". */
  emptyMessage?: string;
  disabled?: boolean;
  /** Show the clear button. Default true. */
  clearable?: boolean;
  /** Accessible name when there is no visible <label htmlFor={id}>. */
  "aria-label"?: string;
  "aria-labelledby"?: string;
  /** Passed through to the input, so `FormControl` can associate label and errors. */
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
  "aria-required"?: boolean;
  name?: string;
  className?: string;
  onBlur?: () => void;
  renderOption?: (option: ComboboxOption, state: { selected: boolean; active: boolean }) => React.ReactNode;
}

export interface SingleComboboxProps extends ComboboxBaseProps {
  multiple?: false;
  value: ComboboxOption | null;
  onChange: (option: ComboboxOption | null) => void;
}

export interface MultiComboboxProps extends ComboboxBaseProps {
  multiple: true;
  value: ComboboxOption[];
  onChange: (options: ComboboxOption[]) => void;
}

export type ComboboxProps = SingleComboboxProps | MultiComboboxProps;

/**
 * A searchable picker that queries the server as you type — for lists too long
 * to load whole (team members, projects, contacts). Follows the ARIA 1.2
 * combobox pattern: ArrowUp/ArrowDown move, Home/End jump, Enter picks,
 * Escape closes, and with `multiple` Backspace on an empty query removes the
 * last pick.
 *
 * The value is the option object, not just its id, so the label is known
 * without loading the whole list.
 *
 * @example
 * const [manager, setManager] = useState<ComboboxOption | null>(null);
 * <Label htmlFor="manager">Reporting manager</Label>
 * <Combobox
 *   id="manager"
 *   value={manager}
 *   onChange={setManager}
 *   placeholder="Search team members"
 *   loadOptions={async (search, { signal }) => {
 *     const res = await api.get('/team-members', { params: { search, limit: 20 }, signal });
 *     return normalizePage<TeamMember>(res).items.map((m) => ({
 *       value: m._id,
 *       label: `${m.firstName} ${m.lastName}`,
 *       description: m.email,
 *     }));
 *   }}
 * />
 *
 * @example
 * // Inside react-hook-form (stores the option; map to its id when submitting):
 * <FormField control={form.control} name="assignees" render={({ field }) => (
 *   <FormItem>
 *     <FormLabel>Assignees</FormLabel>
 *     <FormControl>
 *       <Combobox multiple value={field.value ?? []} onChange={field.onChange} onBlur={field.onBlur} loadOptions={searchMembers} />
 *     </FormControl>
 *     <FormMessage />
 *   </FormItem>
 * )} />
 */
export const Combobox = React.forwardRef<HTMLInputElement, ComboboxProps>(function Combobox(props, ref) {
  const {
    loadOptions,
    debounceMs = 250,
    minQueryLength = 0,
    placeholder = "Search…",
    emptyMessage = "No matches",
    disabled = false,
    clearable = true,
    id,
    name,
    className,
    onBlur,
    renderOption,
  } = props;

  const generatedId = React.useId();
  const inputId = id ?? `${generatedId}-input`;
  const listboxId = `${generatedId}-listbox`;
  const optionId = (index: number) => `${generatedId}-option-${index}`;

  const selected: ComboboxOption[] = props.multiple ? props.value : props.value ? [props.value] : [];
  const selectedIds = new Set(selected.map((o) => o.value));

  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [options, setOptions] = React.useState<ComboboxOption[]>([]);
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);

  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLUListElement>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const requestSeq = React.useRef(0);
  const loadOptionsRef = React.useRef(loadOptions);
  loadOptionsRef.current = loadOptions;

  const setInputRef = (node: HTMLInputElement | null) => {
    inputRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  };

  const trimmed = query.trim();
  const tooShort = trimmed.length < minQueryLength;

  // Debounced search with a stale-response guard: only the latest request may
  // update the list.
  React.useEffect(() => {
    if (!open || tooShort) {
      setLoading(false);
      return;
    }
    const seq = ++requestSeq.current;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(async () => {
      try {
        const result = await loadOptionsRef.current(trimmed, { signal: controller.signal });
        if (seq !== requestSeq.current) return;
        setOptions(Array.isArray(result) ? result : []);
        setActiveIndex(-1);
      } catch (err) {
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        setOptions([]);
        setError(getErrorMessage(err, "Could not load options"));
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    }, debounceMs);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, trimmed, tooShort, debounceMs, reloadKey]);

  React.useEffect(() => {
    if (activeIndex < 0 || !listRef.current) return;
    const node = listRef.current.querySelector<HTMLElement>(`#${CSS.escape(optionId(activeIndex))}`);
    node?.scrollIntoView({ block: "nearest" });
    // optionId is derived from a stable useId value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex]);

  const openList = () => {
    if (disabled || open) return;
    setQuery("");
    setOpen(true);
  };

  const closeList = () => {
    setOpen(false);
    setActiveIndex(-1);
    setQuery("");
  };

  const choose = (option: ComboboxOption) => {
    if (option.disabled) return;
    if (props.multiple) {
      const next = selectedIds.has(option.value)
        ? props.value.filter((o) => o.value !== option.value)
        : [...props.value, option];
      props.onChange(next);
      setQuery("");
      inputRef.current?.focus();
    } else {
      props.onChange(option);
      closeList();
    }
  };

  const removeAt = (value: string) => {
    if (props.multiple) props.onChange(props.value.filter((o) => o.value !== value));
  };

  const clear = () => {
    if (props.multiple) props.onChange([]);
    else props.onChange(null);
    setQuery("");
    inputRef.current?.focus();
  };

  const enabledIndexes = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
  const move = (direction: 1 | -1) => {
    if (enabledIndexes.length === 0) return;
    const position = enabledIndexes.indexOf(activeIndex);
    const nextPosition =
      position === -1
        ? direction === 1 ? 0 : enabledIndexes.length - 1
        : (position + direction + enabledIndexes.length) % enabledIndexes.length;
    setActiveIndex(enabledIndexes[nextPosition]);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (!open) openList();
        else move(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!open) openList();
        else move(-1);
        break;
      case "Home":
        if (open && enabledIndexes.length) {
          event.preventDefault();
          setActiveIndex(enabledIndexes[0]);
        }
        break;
      case "End":
        if (open && enabledIndexes.length) {
          event.preventDefault();
          setActiveIndex(enabledIndexes[enabledIndexes.length - 1]);
        }
        break;
      case "Enter":
        if (open && activeIndex >= 0 && options[activeIndex]) {
          event.preventDefault();
          choose(options[activeIndex]);
        }
        break;
      case "Escape":
        if (open) {
          event.preventDefault();
          closeList();
        }
        break;
      case "Tab":
        if (open) closeList();
        break;
      case "Backspace":
        if (props.multiple && query === "" && props.value.length > 0) {
          removeAt(props.value[props.value.length - 1].value);
        }
        break;
    }
  };

  const handleBlur = (event: React.FocusEvent) => {
    if (containerRef.current?.contains(event.relatedTarget as Node | null)) return;
    closeList();
    onBlur?.();
  };

  const singleLabel = !props.multiple && props.value ? props.value.label : "";
  const inputValue = open || props.multiple ? query : singleLabel;
  const inputPlaceholder =
    props.multiple && selected.length > 0 ? "" : open && singleLabel ? singleLabel : placeholder;
  const hasValue = selected.length > 0;
  const showClear = clearable && hasValue && !disabled;

  let status: React.ReactNode = null;
  if (open) {
    if (tooShort) status = `Type at least ${minQueryLength} character${minQueryLength === 1 ? "" : "s"} to search.`;
    else if (loading && options.length === 0) status = (
      <span className="flex items-center gap-2">
        <Spinner size="sm" label="Searching" /> Searching…
      </span>
    );
    else if (error) status = (
      <span className="flex flex-wrap items-center gap-2 text-destructive">
        {error}
        <button
          type="button"
          className="rounded px-1.5 py-0.5 text-xs font-medium text-foreground underline underline-offset-2 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setReloadKey((k) => k + 1)}
        >
          Try again
        </button>
      </span>
    );
    else if (!loading && options.length === 0) status = emptyMessage;
  }

  return (
    <div ref={containerRef} className={cn("relative w-full", className)} onBlur={handleBlur}>
      <div
        className={cn(
          "flex min-h-9 w-full flex-wrap items-center gap-1 rounded-lg border bg-background px-2 py-1 text-sm shadow-xs transition-colors",
          "focus-within:border-primary focus-within:ring-2 focus-within:ring-focus-ring/30",
          "dark:bg-[rgba(255,255,255,0.03)]",
          props["aria-invalid"] === true || props["aria-invalid"] === "true" ? "border-error" : "border-input",
          disabled && "cursor-not-allowed opacity-disabled"
        )}
        onMouseDown={(e) => {
          // Clicking the frame (not a chip or clear button) focuses the input.
          if (disabled || e.target === inputRef.current) return;
          if ((e.target as HTMLElement).closest("button")) return;
          {
            e.preventDefault();
            inputRef.current?.focus();
            openList();
          }
        }}
      >
        {props.multiple &&
          props.value.map((option) => (
            <span
              key={option.value}
              className="inline-flex max-w-full items-center gap-1 rounded-md bg-secondary px-2 py-0.5 text-xs text-secondary-foreground"
            >
              <span className="truncate">{option.label}</span>
              {!disabled && (
                <button
                  type="button"
                  className="rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Remove ${option.label}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => removeAt(option.value)}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </span>
          ))}

        <input
          ref={setInputRef}
          id={inputId}
          name={name}
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={inputValue}
          placeholder={inputPlaceholder}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          onFocus={openList}
          onClick={openList}
          onKeyDown={handleKeyDown}
          aria-label={props["aria-label"]}
          aria-labelledby={props["aria-labelledby"]}
          aria-describedby={props["aria-describedby"]}
          aria-invalid={props["aria-invalid"]}
          aria-required={props["aria-required"]}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-activedescendant={open && activeIndex >= 0 ? optionId(activeIndex) : undefined}
          className="h-7 min-w-[6rem] flex-1 bg-transparent px-1 text-foreground outline-none placeholder:text-muted-foreground/70 disabled:cursor-not-allowed"
        />

        <span className="ml-auto flex items-center gap-0.5 pl-1">
          {loading && open && options.length > 0 && <Spinner size="xs" label="Searching" className="text-muted-foreground" />}
          {showClear && (
            <button
              type="button"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={props.multiple ? "Clear all selections" : "Clear selection"}
              onMouseDown={(e) => e.preventDefault()}
              onClick={clear}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <ChevronsUpDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </span>
      </div>

      {open && (
        <div className="absolute left-0 right-0 top-full z-popover mt-1 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg">
          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-label={props["aria-label"] ?? "Options"}
            aria-multiselectable={props.multiple || undefined}
            className={cn("max-h-64 overflow-y-auto p-1", options.length === 0 && "hidden")}
          >
            {options.map((option, index) => {
              const isSelected = selectedIds.has(option.value);
              const isActive = index === activeIndex;
              return (
                <li
                  key={option.value}
                  id={optionId(index)}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled || undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => !option.disabled && setActiveIndex(index)}
                  onClick={() => choose(option)}
                  className={cn(
                    "flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm",
                    isActive && "bg-accent text-accent-foreground",
                    option.disabled && "cursor-not-allowed opacity-50"
                  )}
                >
                  <Check
                    className={cn("mt-0.5 h-4 w-4 shrink-0 text-primary", isSelected ? "opacity-100" : "opacity-0")}
                    aria-hidden="true"
                  />
                  {renderOption ? (
                    renderOption(option, { selected: isSelected, active: isActive })
                  ) : (
                    <span className="min-w-0">
                      <span className="block truncate text-foreground">{option.label}</span>
                      {option.description && (
                        <span className="block truncate text-xs text-muted-foreground">{option.description}</span>
                      )}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <div role="status" aria-live="polite" className={cn("px-3 py-2 text-sm text-muted-foreground", !status && "sr-only")}>
            {status ?? (options.length > 0 ? `${options.length} result${options.length === 1 ? "" : "s"}` : "")}
          </div>
        </div>
      )}
    </div>
  );
});

export default Combobox;
