"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { MapPin } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/use-toast";
import { useHasPermission } from "@/components/PermissionGuard";
import orgAPI, { OrgLocation, LocationInput, LocationType } from "@/lib/api/orgAPI";
import { describeRequestError } from "@/lib/api/requestError";
import OrgMembersDialog from "./OrgMembersDialog";

const NONE = "__none__";
const ALL = "__all__";
const OTHER_ZONE = "__other__";
const DEFAULT_TIMEZONE = "Asia/Kolkata";

/** The zones most offices here use; anything else is typed in and checked. */
const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Kathmandu",
  "Asia/Dhaka",
  "Asia/Colombo",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Los_Angeles",
  "UTC"
];

/** Whether the browser recognises the IANA zone name; the server applies the same test. */
const isValidTimeZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

const LOCATION_TYPES: LocationType[] = ["office", "branch", "region", "state", "country"];

const typeLabel = (type: LocationType) => type.charAt(0).toUpperCase() + type.slice(1);

type StatusFilter = "all" | "active" | "inactive";

type LocationForm = {
  name: string;
  code: string;
  type: LocationType;
  street: string;
  city: string;
  state: string;
  zipCode: string;
  country: string;
  timezone: string;
  parentLocation: string;
  isActive: boolean;
};

const emptyForm: LocationForm = {
  name: "",
  code: "",
  type: "office",
  street: "",
  city: "",
  state: "",
  zipCode: "",
  country: "",
  timezone: DEFAULT_TIMEZONE,
  parentLocation: NONE,
  isActive: true
};

/** HTTP status and server message of a failed request, without assuming its shape. */
const failureOf = (error: unknown) => {
  const response = (error as { response?: { status?: number; data?: { message?: string } } })?.response;
  return { status: response?.status, message: response?.data?.message };
};

const countLabel = (count: number, singular: string) =>
  `${count} ${count === 1 ? singular : `${singular}s`}`;

const joinPhrases = (phrases: string[]) => {
  if (phrases.length <= 1) return phrases.join("");
  return `${phrases.slice(0, -1).join(", ")} and ${phrases[phrases.length - 1]}`;
};

/** Suggestions for the free-entry zone field; `Intl.supportedValuesOf` is not in every runtime. */
const readSupportedTimezones = (): string[] => {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
  if (typeof intl.supportedValuesOf !== "function") return [];
  try {
    const values = intl.supportedValuesOf("timeZone");
    return Array.isArray(values) ? values : [];
  } catch {
    return [];
  }
};

/** Ids of every location sitting below `rootId` in the parent chain, so a node can't be reparented into its own subtree. */
const collectDescendantIds = (rootId: string, all: OrgLocation[]) => {
  const descendants = new Set<string>();
  const stack: string[] = [rootId];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    for (const candidate of all) {
      if (candidate.parentLocation?._id === current && !descendants.has(candidate._id)) {
        descendants.add(candidate._id);
        stack.push(candidate._id);
      }
    }
  }
  return descendants;
};

export default function LocationsManager() {
  const canManage = useHasPermission("manage_locations");

  const [locations, setLocations] = useState<OrgLocation[]>([]);
  const [allLocations, setAllLocations] = useState<OrgLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [timezones, setTimezones] = useState<string[]>([]);
  const [membersOf, setMembersOf] = useState<OrgLocation | null>(null);
  const [customZone, setCustomZone] = useState(false);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [typeFilter, setTypeFilter] = useState<string>(ALL);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<OrgLocation | null>(null);
  const [form, setForm] = useState<LocationForm>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<OrgLocation | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reassignRequired, setReassignRequired] = useState(false);
  const [reassignMessage, setReassignMessage] = useState("");
  const [reassignTo, setReassignTo] = useState("");

  useEffect(() => {
    setTimezones(readSupportedTimezones());
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadLocations = useCallback(async () => {
    setLoading(true);
    try {
      const data = await orgAPI.listLocations({
        search: search || undefined,
        type: typeFilter === ALL ? undefined : (typeFilter as LocationType),
        isActive: status === "all" ? undefined : status === "active"
      });
      setLocations(Array.isArray(data) ? data : []);
    } catch (e) {
      toast({
        title: "Failed to load",
        description: describeRequestError(e, "Could not fetch locations."),
        variant: "destructive"
      });
    } finally {
      setLoading(false);
    }
  }, [search, status, typeFilter]);

  const loadAllLocations = useCallback(async () => {
    try {
      const data = await orgAPI.listLocations();
      setAllLocations(Array.isArray(data) ? data : []);
    } catch (e) {
      toast({
        title: "Failed to load hierarchy",
        description: describeRequestError(e, "Could not fetch the location hierarchy."),
        variant: "destructive"
      });
    }
  }, []);

  useEffect(() => {
    loadLocations();
  }, [loadLocations]);

  useEffect(() => {
    loadAllLocations();
  }, [loadAllLocations]);

  const parentOptions = useMemo(() => {
    if (!editing) return allLocations;
    const blocked = collectDescendantIds(editing._id, allLocations);
    return allLocations.filter((l) => l._id !== editing._id && !blocked.has(l._id));
  }, [allLocations, editing]);

  // An active location outside this one, or one of its direct sub-locations
  // (which then moves up a level); anything deeper would sit beneath its own children.
  const reassignOptions = useMemo(() => {
    if (!deleteTarget) return [];
    const blocked = collectDescendantIds(deleteTarget._id, allLocations);
    return allLocations.filter(
      (l) =>
        l._id !== deleteTarget._id &&
        l.isActive &&
        (!blocked.has(l._id) || l.parentLocation?._id === deleteTarget._id)
    );
  }, [allLocations, deleteTarget]);

  const reassignSummary = useMemo(() => {
    if (!deleteTarget) return "Move the remaining records to:";
    const phrases: string[] = [];
    if (deleteTarget.memberCount) phrases.push(countLabel(deleteTarget.memberCount, "team member"));
    if (deleteTarget.subLocationCount) {
      phrases.push(countLabel(deleteTarget.subLocationCount, "sub-location"));
    }
    if (deleteTarget.geofenceCount) phrases.push(countLabel(deleteTarget.geofenceCount, "geofence"));
    if (phrases.length === 0) return "Move the remaining records to:";
    return `Move ${joinPhrases(phrases)} to:`;
  }, [deleteTarget]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setCustomZone(false);
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (location: OrgLocation) => {
    setEditing(location);
    setForm({
      name: location.name,
      code: location.code,
      type: location.type,
      street: location.address?.street ?? "",
      city: location.address?.city ?? "",
      state: location.address?.state ?? "",
      zipCode: location.address?.zipCode ?? "",
      country: location.address?.country ?? "",
      timezone: location.timezone || DEFAULT_TIMEZONE,
      parentLocation: location.parentLocation?._id ?? NONE,
      isActive: location.isActive
    });
    setCustomZone(!!location.timezone && !COMMON_TIMEZONES.includes(location.timezone));
    setFormError(null);
    setDialogOpen(true);
  };


  const submitForm = async () => {
    const name = form.name.trim();
    const code = form.code.trim().toUpperCase();
    const country = form.country.trim();
    const timezone = form.timezone.trim();

    if (!name) {
      setFormError("Name is required.");
      return;
    }
    if (!code) {
      setFormError("Code is required.");
      return;
    }
    if (!country) {
      setFormError("Country is required.");
      return;
    }
    if (!timezone) {
      setFormError("Timezone is required.");
      return;
    }
    if (!isValidTimeZone(timezone)) {
      setFormError(`"${timezone}" is not a recognised timezone. Use an IANA name such as Asia/Kolkata.`);
      return;
    }
    setFormError(null);
    setSaving(true);

    const payload: LocationInput = {
      name,
      code,
      type: form.type,
      address: {
        street: form.street.trim() || undefined,
        city: form.city.trim() || undefined,
        state: form.state.trim() || undefined,
        zipCode: form.zipCode.trim() || undefined,
        country
      },
      timezone,
      parentLocation: form.parentLocation === NONE ? null : form.parentLocation,
      isActive: form.isActive
    };

    try {
      if (editing) {
        await orgAPI.updateLocation(editing._id, payload);
        toast({ title: "Location updated", description: `${name} has been saved.` });
      } else {
        await orgAPI.createLocation(payload);
        toast({ title: "Location created", description: `${name} has been added.` });
      }
      setDialogOpen(false);
      setEditing(null);
      await Promise.all([loadLocations(), loadAllLocations()]);
    } catch (e) {
      const message = describeRequestError(e, "Could not save the location.");
      // A duplicate code or a rejected timezone belongs next to the fields.
      const { status } = failureOf(e);
      if (status === 409 || status === 400) {
        setFormError(message);
      } else {
        toast({ title: editing ? "Update failed" : "Creation failed", description: message, variant: "destructive" });
      }
    } finally {
      setSaving(false);
    }
  };

  const openDelete = (location: OrgLocation) => {
    setDeleteTarget(location);
    // Known attachments go straight to the reassign step; anything the list does
    // not count (inactive members) still comes back as a 409 and lands there too.
    const attached =
      (location.memberCount ?? 0) > 0 || (location.subLocationCount ?? 0) > 0 || (location.geofenceCount ?? 0) > 0;
    setReassignRequired(attached);
    setReassignMessage(
      attached ? "This location still has records attached. Choose where they should go before deleting it." : ""
    );
    setReassignTo("");
  };

  const closeDelete = () => {
    setDeleteTarget(null);
    setReassignRequired(false);
    setReassignMessage("");
    setReassignTo("");
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    if (reassignRequired && !reassignTo) {
      toast({
        title: "Pick a destination",
        description: "Choose the location that should take over these records.",
        variant: "destructive"
      });
      return;
    }

    setDeleting(true);
    try {
      await orgAPI.deleteLocation(deleteTarget._id, reassignRequired ? reassignTo : undefined);
      toast({ title: "Location deleted", description: `${deleteTarget.name} has been removed.` });
      closeDelete();
      await Promise.all([loadLocations(), loadAllLocations()]);
    } catch (e) {
      const failure = failureOf(e);
      if (failure.status === 409 && !reassignRequired) {
        setReassignRequired(true);
        setReassignMessage(
          failure.message ||
            "This location still has records attached. Choose where they should go."
        );
      } else {
        toast({
          title: "Delete failed",
          description: describeRequestError(e, "Could not delete the location."),
          variant: "destructive"
        });
      }
    } finally {
      setDeleting(false);
    }
  };

  const isFiltering = search.length > 0 || status !== "all" || typeFilter !== ALL;

  return (
    <>
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Locations</CardTitle>
            <CardDescription>
              Offices, branches and regions, with the timezone and geo fences attached to each.
            </CardDescription>
          </div>
          {canManage ? <Button onClick={openCreate}>New Location</Button> : null}
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by name, code, city or country"
              className="sm:max-w-sm"
              aria-label="Search locations"
            />
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="sm:w-44" aria-label="Filter by type">
                <SelectValue placeholder="Type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All types</SelectItem>
                {LOCATION_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {typeLabel(type)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
              <SelectTrigger className="sm:w-44" aria-label="Filter by status">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : locations.length === 0 ? (
            <EmptyState
              icon={MapPin}
              title={isFiltering ? "No matching locations" : "No locations yet"}
              description={
                isFiltering
                  ? "Nothing matches the current search and filters. Try a different term or clear the filters."
                  : "Locations anchor attendance, timezones and geo fences. Create the first one to get started."
              }
              action={
                canManage && !isFiltering ? { label: "New Location", onClick: openCreate } : undefined
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Code</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>City / Country</TableHead>
                    <TableHead>Timezone</TableHead>
                    <TableHead>Team members</TableHead>
                    <TableHead>Geofences</TableHead>
                    <TableHead>Status</TableHead>
                    {canManage ? <TableHead className="text-right">Actions</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {locations.map((location) => (
                    <TableRow key={location._id}>
                      <TableCell className="font-medium">
                        <div className="space-y-1">
                          <div>{location.name}</div>
                          {location.parentLocation ? (
                            <div className="text-xs text-muted-foreground">
                              {location.parentLocation.name} / {location.name}
                            </div>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{location.code}</Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">{typeLabel(location.type)}</Badge>
                      </TableCell>
                      <TableCell>
                        {location.address?.city ? `${location.address.city}, ` : ""}
                        {location.address?.country || <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{location.timezone}</TableCell>
                      <TableCell>
                        <Button
                          variant="link"
                          size="sm"
                          className="h-auto p-0"
                          onClick={() => setMembersOf(location)}
                          aria-label={`Show the team members of ${location.name}`}
                        >
                          {location.memberCount ?? 0}
                        </Button>
                      </TableCell>
                      <TableCell>
                        {location.geofenceCount ? (
                          <Badge variant="outline">{location.geofenceCount}</Badge>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {location.isActive ? (
                          <Badge>Active</Badge>
                        ) : (
                          <Badge variant="secondary">Inactive</Badge>
                        )}
                      </TableCell>
                      {canManage ? (
                        <TableCell className="text-right space-x-2">
                          <Button size="sm" variant="outline" onClick={() => openEdit(location)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="destructive" onClick={() => openDelete(location)}>
                            Delete
                          </Button>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={(open) => (open ? setDialogOpen(true) : setDialogOpen(false))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Edit location" : "New location"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "Update the address, timezone and hierarchy for this location."
                : "Add a location and place it in the location hierarchy."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="location-name">Name</Label>
                <Input
                  id="location-name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="location-code">Code</Label>
                <Input
                  id="location-code"
                  value={form.code}
                  onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value.toUpperCase() }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="location-type">Type</Label>
                <Select
                  value={form.type}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, type: v as LocationType }))}
                >
                  <SelectTrigger id="location-type">
                    <SelectValue placeholder="Select a type" />
                  </SelectTrigger>
                  <SelectContent>
                    {LOCATION_TYPES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {typeLabel(type)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="location-parent">Parent Location</Label>
                <Select
                  value={form.parentLocation}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, parentLocation: v }))}
                >
                  <SelectTrigger id="location-parent">
                    <SelectValue placeholder="No parent" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>No parent</SelectItem>
                    {parentOptions.map((option) => (
                      <SelectItem key={option._id} value={option._id}>
                        {option.name} ({option.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="location-street">Street</Label>
              <Input
                id="location-street"
                value={form.street}
                onChange={(e) => setForm((prev) => ({ ...prev, street: e.target.value }))}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="location-city">City</Label>
                <Input
                  id="location-city"
                  value={form.city}
                  onChange={(e) => setForm((prev) => ({ ...prev, city: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="location-state">State</Label>
                <Input
                  id="location-state"
                  value={form.state}
                  onChange={(e) => setForm((prev) => ({ ...prev, state: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="location-zip">ZIP</Label>
                <Input
                  id="location-zip"
                  value={form.zipCode}
                  onChange={(e) => setForm((prev) => ({ ...prev, zipCode: e.target.value }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="location-country">Country</Label>
                <Input
                  id="location-country"
                  value={form.country}
                  onChange={(e) => setForm((prev) => ({ ...prev, country: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="location-timezone">Timezone</Label>
                <Select
                  value={customZone ? OTHER_ZONE : form.timezone}
                  onValueChange={(v) => {
                    if (v === OTHER_ZONE) {
                      setCustomZone(true);
                      return;
                    }
                    setCustomZone(false);
                    setForm((prev) => ({ ...prev, timezone: v }));
                  }}
                >
                  <SelectTrigger id="location-timezone">
                    <SelectValue placeholder="Select a timezone" />
                  </SelectTrigger>
                  <SelectContent className="max-h-64">
                    {COMMON_TIMEZONES.map((zone) => (
                      <SelectItem key={zone} value={zone}>
                        {zone}
                      </SelectItem>
                    ))}
                    <SelectItem value={OTHER_ZONE}>Other…</SelectItem>
                  </SelectContent>
                </Select>
                {customZone ? (
                  <>
                    <Input
                      value={form.timezone}
                      onChange={(e) => setForm((prev) => ({ ...prev, timezone: e.target.value }))}
                      placeholder="e.g. Africa/Nairobi"
                      list="location-timezone-suggestions"
                      aria-label="Timezone name"
                    />
                    {timezones.length > 0 ? (
                      <datalist id="location-timezone-suggestions">
                        {timezones.map((zone) => (
                          <option key={zone} value={zone} />
                        ))}
                      </datalist>
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border p-3">
              <div>
                <div className="text-sm font-medium">Active</div>
                <div className="text-xs text-muted-foreground">
                  Inactive locations stay on record but are hidden from assignment pickers.
                </div>
              </div>
              <Switch
                checked={form.isActive}
                onCheckedChange={(checked) => setForm((prev) => ({ ...prev, isActive: checked }))}
                aria-label="Location is active"
              />
            </div>

            {formError ? <p className="text-sm text-destructive">{formError}</p> : null}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={submitForm} disabled={saving}>
              {saving ? "Saving..." : editing ? "Save changes" : "Create location"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => (open ? undefined : closeDelete())}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {reassignRequired ? "Reassign before deleting" : "Delete location"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {reassignRequired
                ? reassignMessage
                : `${deleteTarget?.name ?? "This location"} will be removed. This cannot be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {reassignRequired ? (
            <div className="space-y-2">
              <Label htmlFor="location-reassign">{reassignSummary}</Label>
              <Select value={reassignTo} onValueChange={setReassignTo}>
                <SelectTrigger id="location-reassign">
                  <SelectValue placeholder="Select a location" />
                </SelectTrigger>
                <SelectContent>
                  {reassignOptions.map((option) => (
                    <SelectItem key={option._id} value={option._id}>
                      {option.name} ({option.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {reassignOptions.length === 0 ? (
                <p className="text-sm text-destructive">
                  There is no other location available to take over these records.
                </p>
              ) : null}
            </div>
          ) : null}

          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={confirmDelete}
              disabled={deleting || (reassignRequired && reassignOptions.length === 0)}
            >
              {deleting ? "Deleting..." : reassignRequired ? "Reassign and delete" : "Delete"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <OrgMembersDialog
        target={membersOf}
        kind="location"
        load={orgAPI.listLocationMembers}
        onClose={() => setMembersOf(null)}
      />
    </>
  );
}
