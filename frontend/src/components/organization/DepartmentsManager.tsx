"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import TeamMemberPicker from "@/components/hr/TeamMemberPicker";
import orgAPI, { Department, DepartmentInput } from "@/lib/api/orgAPI";
import { describeRequestError } from "@/lib/api/requestError";
import OrgMembersDialog from "./OrgMembersDialog";

const NONE = "__none__";

type StatusFilter = "all" | "active" | "inactive";

type DepartmentForm = {
  name: string;
  code: string;
  description: string;
  costCenter: string;
  parentDepartment: string;
  head: string;
  isActive: boolean;
};

const emptyForm: DepartmentForm = {
  name: "",
  code: "",
  description: "",
  costCenter: "",
  parentDepartment: NONE,
  head: NONE,
  isActive: true
};

const fullName = (person: { firstName: string; lastName: string }) =>
  `${person.firstName ?? ""} ${person.lastName ?? ""}`.trim();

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

/** Ids of every department sitting below `rootId` in the parent chain, so a node can't be reparented into its own subtree. */
const collectDescendantIds = (rootId: string, all: Department[]) => {
  const descendants = new Set<string>();
  const stack: string[] = [rootId];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    for (const candidate of all) {
      if (candidate.parentDepartment?._id === current && !descendants.has(candidate._id)) {
        descendants.add(candidate._id);
        stack.push(candidate._id);
      }
    }
  }
  return descendants;
};

export default function DepartmentsManager() {
  const canManage = useHasPermission("manage_departments");

  const [departments, setDepartments] = useState<Department[]>([]);
  const [allDepartments, setAllDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [membersOf, setMembersOf] = useState<Department | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Department | null>(null);
  const [form, setForm] = useState<DepartmentForm>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Department | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reassignRequired, setReassignRequired] = useState(false);
  const [reassignMessage, setReassignMessage] = useState("");
  const [reassignTo, setReassignTo] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadDepartments = useCallback(async () => {
    setLoading(true);
    try {
      const data = await orgAPI.listDepartments({
        search: search || undefined,
        isActive: status === "all" ? undefined : status === "active"
      });
      setDepartments(Array.isArray(data) ? data : []);
    } catch (e) {
      toast({
        title: "Failed to load",
        description: describeRequestError(e, "Could not fetch departments."),
        variant: "destructive"
      });
    } finally {
      setLoading(false);
    }
  }, [search, status]);

  const loadAllDepartments = useCallback(async () => {
    try {
      const data = await orgAPI.listDepartments();
      setAllDepartments(Array.isArray(data) ? data : []);
    } catch (e) {
      toast({
        title: "Failed to load hierarchy",
        description: describeRequestError(e, "Could not fetch the department hierarchy."),
        variant: "destructive"
      });
    }
  }, []);

  useEffect(() => {
    loadDepartments();
  }, [loadDepartments]);

  useEffect(() => {
    loadAllDepartments();
  }, [loadAllDepartments]);

  const parentOptions = useMemo(() => {
    if (!editing) return allDepartments;
    const blocked = collectDescendantIds(editing._id, allDepartments);
    return allDepartments.filter((d) => d._id !== editing._id && !blocked.has(d._id));
  }, [allDepartments, editing]);

  // An active department outside this one, or one of its direct sub-departments
  // (which then moves up a level); anything deeper would sit beneath its own children.
  const reassignOptions = useMemo(() => {
    if (!deleteTarget) return [];
    const blocked = collectDescendantIds(deleteTarget._id, allDepartments);
    return allDepartments.filter(
      (d) =>
        d._id !== deleteTarget._id &&
        d.isActive &&
        (!blocked.has(d._id) || d.parentDepartment?._id === deleteTarget._id)
    );
  }, [allDepartments, deleteTarget]);

  const reassignSummary = useMemo(() => {
    if (!deleteTarget) return "Move the remaining records to:";
    const phrases: string[] = [];
    if (deleteTarget.memberCount) phrases.push(countLabel(deleteTarget.memberCount, "team member"));
    if (deleteTarget.subDepartmentCount) {
      phrases.push(countLabel(deleteTarget.subDepartmentCount, "sub-department"));
    }
    if (phrases.length === 0) return "Move the remaining records to:";
    return `Move ${joinPhrases(phrases)} to:`;
  }, [deleteTarget]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (department: Department) => {
    setEditing(department);
    setForm({
      name: department.name,
      code: department.code,
      description: department.description ?? "",
      costCenter: department.costCenter ?? "",
      parentDepartment: department.parentDepartment?._id ?? NONE,
      head: department.head?._id ?? NONE,
      isActive: department.isActive
    });
    setFormError(null);
    setDialogOpen(true);
  };

  const submitForm = async () => {
    const name = form.name.trim();
    const code = form.code.trim().toUpperCase();
    if (!name) {
      setFormError("Name is required.");
      return;
    }
    if (!code) {
      setFormError("Code is required.");
      return;
    }
    setFormError(null);
    setSaving(true);

    const payload: DepartmentInput = {
      name,
      code,
      description: form.description.trim() || undefined,
      costCenter: form.costCenter.trim() || undefined,
      parentDepartment: form.parentDepartment === NONE ? null : form.parentDepartment,
      head: form.head === NONE ? null : form.head,
      isActive: form.isActive
    };

    try {
      if (editing) {
        await orgAPI.updateDepartment(editing._id, payload);
        toast({ title: "Department updated", description: `${name} has been saved.` });
      } else {
        await orgAPI.createDepartment(payload);
        toast({ title: "Department created", description: `${name} has been added.` });
      }
      setDialogOpen(false);
      setEditing(null);
      await Promise.all([loadDepartments(), loadAllDepartments()]);
    } catch (e) {
      const message = describeRequestError(e, "Could not save the department.");
      // A duplicate name or code belongs next to the fields, not in a passing toast.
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

  const openDelete = (department: Department) => {
    setDeleteTarget(department);
    // Known attachments go straight to the reassign step; anything the list does
    // not count (inactive members) still comes back as a 409 and lands there too.
    const attached = (department.memberCount ?? 0) > 0 || (department.subDepartmentCount ?? 0) > 0;
    setReassignRequired(attached);
    setReassignMessage(
      attached ? "This department still has records attached. Choose where they should go before deleting it." : ""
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
        description: "Choose the department that should take over these records.",
        variant: "destructive"
      });
      return;
    }

    setDeleting(true);
    try {
      await orgAPI.deleteDepartment(deleteTarget._id, reassignRequired ? reassignTo : undefined);
      toast({ title: "Department deleted", description: `${deleteTarget.name} has been removed.` });
      closeDelete();
      await Promise.all([loadDepartments(), loadAllDepartments()]);
    } catch (e) {
      const failure = failureOf(e);
      if (failure.status === 409 && !reassignRequired) {
        setReassignRequired(true);
        setReassignMessage(
          failure.message ||
            "This department still has records attached. Choose where they should go."
        );
      } else {
        toast({
          title: "Delete failed",
          description: describeRequestError(e, "Could not delete the department."),
          variant: "destructive"
        });
      }
    } finally {
      setDeleting(false);
    }
  };

  const isSearching = search.length > 0 || status !== "all";

  return (
    <>
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Departments</CardTitle>
            <CardDescription>
              Cost centres, reporting hierarchy and the head accountable for each department.
            </CardDescription>
          </div>
          {canManage ? <Button onClick={openCreate}>New Department</Button> : null}
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by name, code, head or cost centre"
              className="sm:max-w-sm"
              aria-label="Search departments"
            />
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
          ) : departments.length === 0 ? (
            <EmptyState
              icon={Building2}
              title={isSearching ? "No matching departments" : "No departments yet"}
              description={
                isSearching
                  ? "Nothing matches the current search and filters. Try a different term or clear the filters."
                  : "Departments group your team members and drive cost-centre reporting. Create the first one to get started."
              }
              action={
                canManage && !isSearching
                  ? { label: "New Department", onClick: openCreate }
                  : undefined
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Code</TableHead>
                    <TableHead>Head</TableHead>
                    <TableHead>Cost Centre</TableHead>
                    <TableHead>Team members</TableHead>
                    <TableHead>Status</TableHead>
                    {canManage ? <TableHead className="text-right">Actions</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {departments.map((department) => (
                    <TableRow key={department._id}>
                      <TableCell className="font-medium">
                        <div className="space-y-1">
                          <div>{department.name}</div>
                          {department.parentDepartment ? (
                            <div className="text-xs text-muted-foreground">
                              {department.parentDepartment.name} / {department.name}
                            </div>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{department.code}</Badge>
                      </TableCell>
                      <TableCell>
                        {department.head ? (
                          fullName(department.head)
                        ) : (
                          <span className="text-muted-foreground">Unassigned</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {department.costCenter ? (
                          department.costCenter
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="link"
                          size="sm"
                          className="h-auto p-0"
                          onClick={() => setMembersOf(department)}
                          aria-label={`Show the team members of ${department.name}`}
                        >
                          {department.memberCount ?? 0}
                        </Button>
                      </TableCell>
                      <TableCell>
                        {department.isActive ? (
                          <Badge>Active</Badge>
                        ) : (
                          <Badge variant="secondary">Inactive</Badge>
                        )}
                      </TableCell>
                      {canManage ? (
                        <TableCell className="text-right space-x-2">
                          <Button size="sm" variant="outline" onClick={() => openEdit(department)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="destructive" onClick={() => openDelete(department)}>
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
            <DialogTitle>{editing ? "Edit department" : "New department"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "Update the hierarchy, ownership and cost centre for this department."
                : "Add a department and place it in the reporting hierarchy."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="department-name">Name</Label>
                <Input
                  id="department-name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="department-code">Code</Label>
                <Input
                  id="department-code"
                  value={form.code}
                  onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value.toUpperCase() }))}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="department-description">Description</Label>
              <Textarea
                id="department-description"
                value={form.description}
                onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                rows={3}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="department-cost-centre">Cost Centre</Label>
                <Input
                  id="department-cost-centre"
                  value={form.costCenter}
                  onChange={(e) => setForm((prev) => ({ ...prev, costCenter: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="department-parent">Parent Department</Label>
                <Select
                  value={form.parentDepartment}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, parentDepartment: v }))}
                >
                  <SelectTrigger id="department-parent">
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
              <Label htmlFor="department-head">Head</Label>
              <TeamMemberPicker
                id="department-head"
                value={form.head === NONE ? null : form.head}
                onChange={(id) => setForm((prev) => ({ ...prev, head: id ?? NONE }))}
                placeholder="Unassigned"
                clearable
                aria-label="Department head"
              />
              <p className="text-xs text-muted-foreground">Must be an active team member.</p>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border p-3">
              <div>
                <div className="text-sm font-medium">Active</div>
                <div className="text-xs text-muted-foreground">
                  Inactive departments stay on record but are hidden from assignment pickers.
                </div>
              </div>
              <Switch
                checked={form.isActive}
                onCheckedChange={(checked) => setForm((prev) => ({ ...prev, isActive: checked }))}
                aria-label="Department is active"
              />
            </div>

            {formError ? <p className="text-sm text-destructive">{formError}</p> : null}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={submitForm} disabled={saving}>
              {saving ? "Saving..." : editing ? "Save changes" : "Create department"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => (open ? undefined : closeDelete())}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {reassignRequired ? "Reassign before deleting" : "Delete department"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {reassignRequired
                ? reassignMessage
                : `${deleteTarget?.name ?? "This department"} will be removed. This cannot be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {reassignRequired ? (
            <div className="space-y-2">
              <Label htmlFor="department-reassign">{reassignSummary}</Label>
              <Select value={reassignTo} onValueChange={setReassignTo}>
                <SelectTrigger id="department-reassign">
                  <SelectValue placeholder="Select a department" />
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
                  There is no other department available to take over these records.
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
              {deleting
                ? "Deleting..."
                : reassignRequired
                  ? "Reassign and delete"
                  : "Delete"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <OrgMembersDialog
        target={membersOf}
        kind="department"
        load={orgAPI.listDepartmentMembers}
        onClose={() => setMembersOf(null)}
      />
    </>
  );
}
