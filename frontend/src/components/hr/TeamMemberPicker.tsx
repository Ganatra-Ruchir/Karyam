"use client";

import * as React from 'react';
import { Check, ChevronsUpDown, Loader2, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useDebounce } from '@/hooks/useDebounce';
import { cn } from '@/lib/utils';
import { describeRequestError } from '@/lib/api/requestError';
import { teamsAPI, type DirectoryMember } from '@/lib/api/teamMembersAPI';

export type { DirectoryMember };

const PAGE_SIZE = 20;

export const memberLabel = (m?: Pick<DirectoryMember, 'firstName' | 'lastName' | 'teamMemberId'> | null): string =>
  m ? `${m.firstName ?? ''} ${m.lastName ?? ''}`.trim() + (m.teamMemberId ? ` (${m.teamMemberId})` : '') : '';

export interface TeamMemberPickerProps {
  /** Selected TeamMember `_id`, or null/'' for none. */
  value?: string | null;
  onChange: (id: string | null, member: DirectoryMember | null) => void;
  placeholder?: string;
  /** Include inactive/terminated members (history screens). Defaults to active only. */
  includeInactive?: boolean;
  /** Members that may not be chosen (e.g. the subject of a review choosing a reviewer). */
  excludeIds?: string[];
  disabled?: boolean;
  /** Show a clear (×) control when a value is selected. */
  clearable?: boolean;
  id?: string;
  className?: string;
  'aria-label'?: string;
}

/**
 * Searchable, paginated team member picker.
 *
 * Searches on the server (name, member id, position) and loads further pages on
 * demand, so it works for an organisation of any size — a plain <select> fed by
 * one list request silently stopped at the first page.
 */
export function TeamMemberPicker({
  value,
  onChange,
  placeholder = 'Select a team member',
  includeInactive = false,
  excludeIds,
  disabled,
  clearable = false,
  id,
  className,
  'aria-label': ariaLabel,
}: TeamMemberPickerProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const debounced = useDebounce(query, 250);
  const [rows, setRows] = React.useState<DirectoryMember[]>([]);
  const [page, setPage] = React.useState(1);
  const [hasNext, setHasNext] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<DirectoryMember | null>(null);

  // Resolve the label of a value supplied from outside (edit forms).
  React.useEffect(() => {
    if (!value) {
      setSelected(null);
      return;
    }
    if (selected?._id === value) return;
    let cancelled = false;
    teamsAPI
      .getDirectoryByIds([value])
      .then((found) => {
        if (!cancelled) setSelected(found[0] ?? null);
      })
      .catch(() => {
        if (!cancelled) setSelected(null);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const load = React.useCallback(
    async (nextPage: number, search: string) => {
      setLoading(true);
      setError(null);
      try {
        const result = await teamsAPI.searchDirectory({
          search,
          page: nextPage,
          limit: PAGE_SIZE,
          includeInactive,
        });
        setRows((prev) => (nextPage === 1 ? result.data : [...prev, ...result.data]));
        setPage(nextPage);
        setHasNext(!!result.pagination?.hasNext);
      } catch (err) {
        setError(describeRequestError(err, 'Could not load team members.'));
      } finally {
        setLoading(false);
      }
    },
    [includeInactive],
  );

  React.useEffect(() => {
    if (open) load(1, debounced);
  }, [open, debounced, load]);

  const excluded = React.useMemo(() => new Set(excludeIds ?? []), [excludeIds]);
  const visible = rows.filter((m) => !excluded.has(m._id));

  const choose = (member: DirectoryMember) => {
    setSelected(member);
    onChange(member._id, member);
    setOpen(false);
    setQuery('');
  };

  return (
    <Popover open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel ?? placeholder}
          disabled={disabled}
          className={cn('w-full justify-between font-normal', !selected && 'text-muted-foreground', className)}
        >
          <span className="truncate">{selected ? memberLabel(selected) : placeholder}</span>
          <span className="flex items-center gap-1">
            {clearable && selected && !disabled && (
              <span
                role="button"
                tabIndex={0}
                aria-label="Clear selection"
                className="rounded p-0.5 hover:bg-muted"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelected(null);
                  onChange(null, null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    setSelected(null);
                    onChange(null, null);
                  }
                }}
              >
                <X className="h-3.5 w-3.5" />
              </span>
            )}
            <ChevronsUpDown className="h-4 w-4 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(24rem,calc(100vw-2rem))] p-2" align="start">
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name, ID or position"
            aria-label="Search team members"
            className="pl-8"
          />
        </div>
        <div role="listbox" className="max-h-64 overflow-y-auto">
          {error && <p className="px-2 py-3 text-sm text-destructive">{error}</p>}
          {!error && !loading && visible.length === 0 && (
            <p className="px-2 py-3 text-sm text-muted-foreground">No team members found.</p>
          )}
          {visible.map((m) => (
            <button
              key={m._id}
              type="button"
              role="option"
              aria-selected={m._id === value}
              onClick={() => choose(m)}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted focus:bg-muted focus:outline-none"
            >
              <Check className={cn('h-4 w-4 shrink-0', m._id === value ? 'opacity-100' : 'opacity-0')} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-foreground">{memberLabel(m)}</span>
                {(m.position || m.department) && (
                  <span className="block truncate text-xs text-muted-foreground">
                    {[m.position, m.department].filter(Boolean).join(' · ')}
                    {m.status && m.status !== 'active' ? ` · ${m.status}` : ''}
                  </span>
                )}
              </span>
            </button>
          ))}
          {loading && (
            <div className="flex items-center justify-center py-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
            </div>
          )}
          {hasNext && !loading && (
            <Button type="button" variant="ghost" size="sm" className="mt-1 w-full" onClick={() => load(page + 1, debounced)}>
              Load more
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default TeamMemberPicker;
