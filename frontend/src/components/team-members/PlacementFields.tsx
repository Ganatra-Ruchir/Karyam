"use client";

import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import TeamMemberPicker from "@/components/hr/TeamMemberPicker";
import {
  TEAM_MEMBER_FIELDS,
  isHttpUrl,
  teamMembersAPI,
  type OrgOption,
} from "@/lib/api/teamMembersAPI";

/** Where a member sits: department, location and reporting manager. */
export interface PlacementValue {
  /** A Department `_id` when the organisation has departments, else a field name. */
  department: string;
  locationId: string;
  manager: string | null;
}

export const EMPTY_PLACEMENT: PlacementValue = { department: "", locationId: "", manager: null };

const NO_LOCATION = "none";

/** Active departments and locations, loaded once per form. */
export function usePlacementOptions() {
  const [departments, setDepartments] = useState<OrgOption[]>([]);
  const [locations, setLocations] = useState<OrgOption[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      teamMembersAPI.listDepartmentOptions().catch(() => [] as OrgOption[]),
      teamMembersAPI.listLocationOptions().catch(() => [] as OrgOption[]),
    ]).then(([d, l]) => {
      if (cancelled) return;
      setDepartments(d);
      setLocations(l);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { departments, locations, loaded };
}

/**
 * The department value a stored record should show: its linked id, or — for a
 * record written before departments were linked — the department whose name
 * matches, or the bare name when the organisation still uses fixed fields.
 */
export function initialDepartmentValue(
  member: { departmentId?: string | null; department?: string | null },
  departments: OrgOption[],
): string {
  if (departments.length === 0) return member.department ?? "";
  if (member.departmentId) return String(member.departmentId);
  const byName = departments.find(
    (d) => d.name.toLowerCase() === (member.department ?? "").toLowerCase(),
  );
  return byName?._id ?? "";
}

/** The request fields for a placement. Department is sent as an id once departments exist. */
export function placementPayload(value: PlacementValue, departments: OrgOption[]): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    locationId: value.locationId || null,
    manager: value.manager || null,
  };
  if (value.department) {
    if (departments.length > 0) payload.departmentId = value.department;
    else payload.department = value.department;
  }
  return payload;
}

/** First social or document link that is not an http(s) URL, as a message; null when all are fine. */
export function linksError(links: Record<string, string | undefined>): string | null {
  for (const [key, raw] of Object.entries(links)) {
    const value = (raw ?? "").trim();
    if (value && !isHttpUrl(value)) {
      const label = key.charAt(0).toUpperCase() + key.slice(1);
      return `${label} must be a full web address starting with http:// or https://`;
    }
  }
  return null;
}

interface PlacementFieldsProps {
  value: PlacementValue;
  onChange: (value: PlacementValue) => void;
  departments: OrgOption[];
  locations: OrgOption[];
  /** The member being edited, so they cannot be chosen as their own manager. */
  memberId?: string;
  /** Shown when a record's legacy department name matches no department. */
  unlinkedDepartmentName?: string;
  disabled?: boolean;
}

export default function PlacementFields({
  value,
  onChange,
  departments,
  locations,
  memberId,
  unlinkedDepartmentName,
  disabled,
}: PlacementFieldsProps) {
  const useIds = departments.length > 0;
  const departmentChoices = useIds
    ? departments.map((d) => ({ value: d._id, label: d.name }))
    : TEAM_MEMBER_FIELDS.map((f) => ({ value: f, label: f }));

  return (
    <>
      <div>
        <Label htmlFor="department">
          Department <span className="text-destructive">*</span>
        </Label>
        <Select
          value={value.department}
          onValueChange={(department) => onChange({ ...value, department })}
          disabled={disabled}
        >
          <SelectTrigger id="department">
            <SelectValue placeholder="Select department" />
          </SelectTrigger>
          <SelectContent>
            {departmentChoices.map((d) => (
              <SelectItem key={d.value} value={d.value}>
                {d.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {useIds && !value.department && unlinkedDepartmentName && (
          <p className="mt-1 text-xs text-muted-foreground">
            Currently recorded as &ldquo;{unlinkedDepartmentName}&rdquo;, which is not one of the
            organisation&apos;s departments. Choose one to link it.
          </p>
        )}
      </div>

      <div>
        <Label htmlFor="location">Location</Label>
        <Select
          value={value.locationId || NO_LOCATION}
          onValueChange={(v) => onChange({ ...value, locationId: v === NO_LOCATION ? "" : v })}
          disabled={disabled || locations.length === 0}
        >
          <SelectTrigger id="location">
            <SelectValue placeholder={locations.length === 0 ? "No locations set up" : "Select location"} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_LOCATION}>No location</SelectItem>
            {locations.map((l) => (
              <SelectItem key={l._id} value={l._id}>
                {l.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div>
        <Label htmlFor="manager">Reports to</Label>
        <TeamMemberPicker
          id="manager"
          value={value.manager}
          onChange={(manager) => onChange({ ...value, manager })}
          excludeIds={memberId ? [memberId] : undefined}
          placeholder="Select a manager"
          clearable
          disabled={disabled}
        />
      </div>
    </>
  );
}
