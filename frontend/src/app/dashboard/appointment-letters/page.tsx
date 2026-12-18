"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Eye, FileText, Loader2, Plus, Search } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import EmptyState from "@/components/shared/EmptyState";
import SkeletonLoader from "@/components/shared/SkeletonLoader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/use-toast";
import { usePermissions } from "@/contexts/PermissionContext";
import { useDebounce } from "@/hooks/useDebounce";
import { useSocketEvent } from "@/lib/socket";
import { describeRequestError } from "@/lib/api/requestError";
import MyAppointmentLetters from "@/components/hr/MyAppointmentLetters";
import {
  AppointmentLetter,
  appointmentLetterAPI,
  formatDay,
  formatPaise,
  letterSubjectName,
  LetterPage,
} from "@/lib/api/appointmentLetterAPI";
import LetterStatusBadge from "./_components/LetterStatusBadge";

const STATUS_TABS = [
  { value: "all", label: "All" },
  { value: "draft", label: "Drafts" },
  { value: "issued", label: "Issued" },
  { value: "accepted", label: "Accepted" },
  { value: "revoked", label: "Revoked" },
];

const PAGE_SIZE = 20;

export default function AppointmentLettersPage() {
  const router = useRouter();
  const { hasPermission, hasAnyPermission, loading: permissionsLoading } = usePermissions();
  const canView = hasAnyPermission(["view_appointment_letters", "create_appointment_letter"]);
  const canCreate = hasPermission("create_appointment_letter");

  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 300);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<LetterPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    try {
      setResult(
        await appointmentLetterAPI.list({
          page,
          limit: PAGE_SIZE,
          status: status === "all" ? undefined : status,
          search: debouncedSearch.trim() || undefined,
        }),
      );
    } catch (error) {
      toast({ title: "Could not load letters", description: describeRequestError(error, "Please try again."), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [canView, page, status, debouncedSearch]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [status, debouncedSearch]);

  useSocketEvent("appointmentLetter:changed", () => load(), [load], true);

  const download = async (letter: AppointmentLetter) => {
    setDownloading(letter._id);
    try {
      await appointmentLetterAPI.downloadPdf(letter);
    } catch (error) {
      toast({ title: "Could not download the letter", description: describeRequestError(error, "Please try again."), variant: "destructive" });
    } finally {
      setDownloading(null);
    }
  };

  if (!permissionsLoading && !canView) {
    return (
      <PageShell>
        <div className="space-y-6">
          <PageHeader title="My Appointment Letter" description="Your issued appointment letters" icon={FileText} />
          <MyAppointmentLetters />
        </div>
      </PageShell>
    );
  }

  const letters = result?.data ?? [];
  const pagination = result?.pagination;

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Appointment Letters"
          description="Draft, issue and track appointment letters for team members"
          icon={FileText}
          actions={
            canCreate ? (
              <Button onClick={() => router.push("/dashboard/appointment-letters/create")}>
                <Plus className="mr-2 h-4 w-4" /> New letter
              </Button>
            ) : undefined
          }
        />

        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <Tabs value={status} onValueChange={setStatus}>
            <TabsList>
              {STATUS_TABS.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value}>{tab.label}</TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="relative w-full md:w-72">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search letters"
              aria-label="Search letters"
              className="pl-8"
            />
          </div>
        </div>

        {loading && !result ? (
          <SkeletonLoader type="table" count={5} />
        ) : letters.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No appointment letters"
            description={search || status !== "all" ? "Nothing matches these filters." : "Letters you draft for team members appear here."}
            action={canCreate ? { label: "New letter", onClick: () => router.push("/dashboard/appointment-letters/create") } : undefined}
          />
        ) : (
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Letter</TableHead>
                    <TableHead>Team member</TableHead>
                    <TableHead>Designation</TableHead>
                    <TableHead>Joining</TableHead>
                    <TableHead className="text-right">Annual CTC</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {letters.map((letter) => (
                    <TableRow key={letter._id}>
                      <TableCell className="font-medium">
                        {letter.letterNumber ?? <span className="text-muted-foreground">Not issued</span>}
                      </TableCell>
                      <TableCell>
                        <div className="text-foreground">{letterSubjectName(letter)}</div>
                        {letter.teamMember?.teamMemberId && (
                          <div className="text-xs text-muted-foreground">{letter.teamMember.teamMemberId}</div>
                        )}
                      </TableCell>
                      <TableCell>
                        <div>{letter.designation}</div>
                        <div className="text-xs text-muted-foreground">{letter.department}</div>
                      </TableCell>
                      <TableCell>{formatDay(letter.joiningDate)}</TableCell>
                      <TableCell className="text-right">{formatPaise(letter.ctcAnnualPaise)}</TableCell>
                      <TableCell><LetterStatusBadge status={letter.status} /></TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button asChild variant="ghost" size="icon" aria-label="Open letter">
                            <Link href={`/dashboard/appointment-letters/${letter._id}`}>
                              <Eye className="h-4 w-4" />
                            </Link>
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Download PDF"
                            onClick={() => download(letter)}
                            disabled={downloading === letter._id}
                          >
                            {downloading === letter._id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        {pagination && pagination.pages > 1 && (
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              Page {pagination.page} of {pagination.pages} · {pagination.total} letters
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setPage((p) => p - 1)} disabled={!pagination.hasPrev || loading}>
                Previous
              </Button>
              <Button variant="outline" size="sm" onClick={() => setPage((p) => p + 1)} disabled={!pagination.hasNext || loading}>
                Next
              </Button>
            </div>
          </div>
        )}
      </div>
    </PageShell>
  );
}
