"use client";

import * as React from "react";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { teamsAPI, type Colleague } from "@/lib/api/teamMembersAPI";

export type { ComboboxOption };

export const colleagueOption = (c: Colleague): ComboboxOption => ({
  value: c._id,
  label: `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || "Team member",
  description: [c.position, c.department].filter(Boolean).join(" · ") || undefined,
});

export interface ColleaguePickerProps {
  value: ComboboxOption | null;
  onChange: (option: ComboboxOption | null) => void;
  /** Team member ids that may not be picked (e.g. the leave's owner). */
  excludeIds?: string[];
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  "aria-label"?: string;
}

/**
 * Picks an active colleague by server search. Backed by the open
 * `/team-members/colleagues` endpoint, so members without `view_team_members`
 * can use it (leave handover, donation recipient).
 */
export function ColleaguePicker({
  value,
  onChange,
  excludeIds,
  placeholder = "Search colleagues",
  disabled,
  id,
  className,
  "aria-label": ariaLabel,
}: ColleaguePickerProps) {
  const excluded = React.useMemo(() => new Set(excludeIds ?? []), [excludeIds]);

  const loadOptions = React.useCallback(
    async (search: string, { signal }: { signal: AbortSignal }) => {
      const rows = await teamsAPI.searchColleagues({ search, limit: 20 }, signal);
      return rows.filter((c) => !excluded.has(c._id)).map(colleagueOption);
    },
    [excluded],
  );

  return (
    <Combobox
      id={id}
      value={value}
      onChange={onChange}
      loadOptions={loadOptions}
      placeholder={placeholder}
      emptyMessage="No colleagues found"
      disabled={disabled}
      className={className}
      aria-label={ariaLabel ?? (id ? undefined : placeholder)}
    />
  );
}

export default ColleaguePicker;
