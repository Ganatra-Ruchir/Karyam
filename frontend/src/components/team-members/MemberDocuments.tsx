"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Download, FileText, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ErrorState } from "@/components/ui/error-state";
import SkeletonLoader from "@/components/shared/SkeletonLoader";
import { toast } from "@/components/ui/use-toast";
import { useHasAnyPermission } from "@/components/PermissionGuard";
import { downloadAuthed } from "@/lib/downloadAuth";
import { describeRequestError } from "@/lib/api/requestError";
import { formatDate } from "@/lib/format";
import {
  TEAM_MEMBER_DOCUMENT_TYPES,
  teamMemberDocumentTypeLabel,
  teamMembersAPI,
  type TeamMemberDocumentRecord,
} from "@/lib/api/teamMembersAPI";

interface MemberDocumentsProps {
  teamMemberId: string;
  /**
   * `self`: the member's own paperwork — they may upload, download, and remove
   * what HR has not yet verified. `staff`: HR rights decide each action.
   */
  mode: "self" | "staff";
  /** The record is the viewer's own (staff viewing themselves): no verifying. */
  isOwnRecord?: boolean;
  title?: string;
}

const statusOf = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } })?.response?.status;

/**
 * A member's identity and onboarding documents (Aadhaar, PAN, cheque, CV).
 * Numbers arrive masked from the server; files are downloaded with the
 * session's credentials and every download is audited there.
 */
export default function MemberDocuments({ teamMemberId, mode, isOwnRecord = false, title }: MemberDocumentsProps) {
  const staffMayUpload = useHasAnyPermission(["upload_documents", "update_team_member"]);
  const staffMayVerify = useHasAnyPermission(["approve_documents", "update_team_member"]);
  const staffMayDelete = useHasAnyPermission(["delete_documents", "delete_team_member"]);

  const self = mode === "self";
  const mayUpload = self || staffMayUpload;
  const mayVerify = !self && !isOwnRecord && staffMayVerify;
  const mayDelete = (doc: TeamMemberDocumentRecord) => (self ? !doc.isVerified : staffMayDelete);

  const [documents, setDocuments] = useState<TeamMemberDocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [documentType, setDocumentType] = useState<string>(TEAM_MEMBER_DOCUMENT_TYPES[0].value);
  const [documentNumber, setDocumentNumber] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [toDelete, setToDelete] = useState<TeamMemberDocumentRecord | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const selectedType = TEAM_MEMBER_DOCUMENT_TYPES.find((t) => t.value === documentType);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setDocuments(await teamMembersAPI.getDocuments(teamMemberId));
    } catch (err) {
      setDocuments([]);
      setError(
        statusOf(err) === 403
          ? "You do not have access to this team member's documents."
          : describeRequestError(err, "Failed to load documents"),
      );
    } finally {
      setLoading(false);
    }
  }, [teamMemberId]);

  useEffect(() => {
    load();
  }, [load]);

  const upload = async () => {
    if (!file) {
      toast({ title: "Choose a file", description: "Select a file to upload.", variant: "destructive" });
      return;
    }
    setUploading(true);
    try {
      await teamMembersAPI.uploadDocument(teamMemberId, file, {
        documentType,
        documentName: teamMemberDocumentTypeLabel(documentType),
        documentNumber: documentNumber.trim() || undefined,
      });
      setFile(null);
      setFileInputKey((k) => k + 1);
      setDocumentNumber("");
      toast({ title: "Document uploaded" });
      await load();
    } catch (err) {
      toast({
        title: "Could not upload the document",
        description: describeRequestError(err, "Failed to upload document"),
        variant: "destructive",
      });
    } finally {
      setUploading(false);
    }
  };

  const download = async (doc: TeamMemberDocumentRecord) => {
    try {
      await downloadAuthed(`${process.env.NEXT_PUBLIC_API_URL}${doc.filePath}`, doc.documentName);
    } catch (err) {
      toast({
        title: "Could not download the document",
        description: describeRequestError(err, "Failed to download document"),
        variant: "destructive",
      });
    }
  };

  const verify = async (doc: TeamMemberDocumentRecord) => {
    setVerifyingId(doc._id);
    try {
      await teamMembersAPI.verifyDocument(doc._id);
      toast({ title: "Document verified" });
      await load();
    } catch (err) {
      toast({
        title: "Could not verify the document",
        description: describeRequestError(err, "Failed to verify document"),
        variant: "destructive",
      });
    } finally {
      setVerifyingId(null);
    }
  };

  const remove = async () => {
    if (!toDelete) return;
    await teamMembersAPI.deleteDocument(toDelete._id);
    toast({ title: "Document deleted" });
    setToDelete(null);
    await load();
  };

  const isIdentity = (type: string) => type === "aadhaar_card" || type === "pan_card";

  return (
    <div className="space-y-6">
      {mayUpload && !error && (
        <Card>
          <CardHeader>
            <CardTitle>{self ? "Upload a document" : "Upload Document"}</CardTitle>
            {self && (
              <CardDescription>HR verifies what you upload. You can remove a document until it is verified.</CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <Label htmlFor={`documentType-${teamMemberId}`}>Document Type</Label>
                <Select
                  value={documentType}
                  onValueChange={(value) => {
                    setDocumentType(value);
                    setFile(null);
                    setFileInputKey((k) => k + 1);
                  }}
                >
                  <SelectTrigger id={`documentType-${teamMemberId}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TEAM_MEMBER_DOCUMENT_TYPES.map((type) => (
                      <SelectItem key={type.value} value={type.value}>
                        {type.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor={`documentNumber-${teamMemberId}`}>Document Number</Label>
                <Input
                  id={`documentNumber-${teamMemberId}`}
                  value={documentNumber}
                  onChange={(e) => setDocumentNumber(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <div>
                <Label htmlFor={`documentFile-${teamMemberId}`}>File</Label>
                <Input
                  key={fileInputKey}
                  id={`documentFile-${teamMemberId}`}
                  type="file"
                  accept={selectedType?.accept}
                  disabled={uploading}
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-4">
              <p className="text-xs text-muted-foreground">
                {isIdentity(documentType) ? "Aadhaar and PAN cards must be a PDF, up to 10MB." : "Up to 10MB."}
              </p>
              <SubmitButton type="button" onClick={upload} pending={uploading} pendingText="Uploading…" disabled={!file}>
                <Upload className="mr-2 h-4 w-4" />
                Upload
              </SubmitButton>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{title ?? "Stored Documents"}</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <SkeletonLoader type="table" count={3} />
          ) : error ? (
            <ErrorState compact title="Documents unavailable" message={error} onRetry={load} />
          ) : documents.length === 0 ? (
            <p className="py-4 text-center text-muted-foreground">No documents uploaded yet</p>
          ) : (
            <ul className="space-y-3">
              {documents.map((doc) => (
                <li key={doc._id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">{teamMemberDocumentTypeLabel(doc.documentType)}</p>
                      <p className="text-sm text-muted-foreground">
                        {doc.documentNumber ? `${doc.documentNumber} · ` : ""}
                        Uploaded {formatDate(doc.createdAt)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      status={doc.isVerified ? "verified" : "pending"}
                      label={doc.isVerified ? "Verified" : "Not verified"}
                    />
                    {mayVerify && !doc.isVerified && (
                      <SubmitButton
                        type="button"
                        variant="outline"
                        size="sm"
                        pending={verifyingId === doc._id}
                        onClick={() => verify(doc)}
                      >
                        <CheckCircle2 className="mr-1 h-4 w-4" />
                        Verify
                      </SubmitButton>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => download(doc)}
                      aria-label={`Download ${teamMemberDocumentTypeLabel(doc.documentType)}`}
                    >
                      <Download className="h-4 w-4" />
                    </Button>
                    {mayDelete(doc) && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        onClick={() => setToDelete(doc)}
                        aria-label={`Delete ${teamMemberDocumentTypeLabel(doc.documentType)}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(open) => !open && setToDelete(null)}
        destructive
        title={`Delete the ${toDelete ? teamMemberDocumentTypeLabel(toDelete.documentType) : "document"}?`}
        description={
          toDelete && isIdentity(toDelete.documentType)
            ? "This removes an identity document (Aadhaar or PAN) from the record. The file is deleted and cannot be recovered."
            : "The file is deleted and cannot be recovered."
        }
        confirmLabel="Delete document"
        onConfirm={remove}
      />
    </div>
  );
}
