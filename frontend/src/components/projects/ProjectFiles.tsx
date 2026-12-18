"use client";

import React, { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Upload, Download, Trash2, File, FileText, Image as ImageIcon, FileArchive, FileVideo, FileAudio,
  Eye, X, Plus, Edit, Grid3x3, List, Search, Filter, SortAsc, Star, Share2, Copy, Info, ExternalLink, Loader2,
} from "lucide-react";
import { type Project } from "@/lib/api/projectsAPI";
import { toast } from "@/components/ui/use-toast";
import { usePermissions } from "@/contexts/PermissionContext";
import { describeRequestError } from "@/lib/api/requestError";
import { downloadViaApi } from "@/lib/api/download";
import api from "@/lib/api/client";
import { formatDate, formatDateTime } from "@/lib/format";

interface ProjectFile {
  _id: string;
  name: string;
  type: string;
  size: number;
  url: string;
  category?: string;
  description?: string;
  tags?: string[];
  uploadedAt: string;
  uploadedBy?: { _id: string };
  uploadBatch?: string;
}

interface ProjectFilesProps {
  project: Project & { files?: ProjectFile[] };
  projectId: string;
  onUpdate: () => void;
}

const CATEGORIES = ["General", "Documentation", "Design", "Contract", "Report", "Invoice", "Other"];

/**
 * Types this component will render inline. The preview blob is re-typed to the
 * stored type rather than trusting the response: a blob URL runs with the app's
 * origin, so a mislabelled upload must never be rendered as HTML.
 */
const PREVIEW_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp", "image/bmp"]);
const previewTypeOf = (type: string): string | null => {
  const lower = (type || "").toLowerCase();
  if (PREVIEW_IMAGE_TYPES.has(lower)) return lower;
  if (lower.includes("pdf")) return "application/pdf";
  return null;
};

const fileIcon = (type: string, size = "h-5 w-5") => {
  if (type.startsWith("image/")) return <ImageIcon className={`${size} text-info`} />;
  if (type.includes("pdf")) return <FileText className={`${size} text-error`} />;
  if (type.includes("zip") || type.includes("rar")) return <FileArchive className={`${size} text-warning`} />;
  if (type.startsWith("video/")) return <FileVideo className={`${size} text-primary`} />;
  if (type.startsWith("audio/")) return <FileAudio className={`${size} text-success`} />;
  return <File className={`${size} text-muted-foreground`} />;
};

const formatFileSize = (bytes: number) => {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
};

const fileExtension = (filename: string) => filename.split(".").pop()?.toUpperCase() || "FILE";

export const ProjectFiles: React.FC<ProjectFilesProps> = ({ project, projectId, onUpdate }) => {
  const { hasPermission } = usePermissions();
  // The server gates upload, edit and delete on update_project.
  const canManageFiles = hasPermission("update_project");

  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [batchDownloading, setBatchDownloading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [preview, setPreview] = useState<{ file: ProjectFile; src: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState<string | null>(null);
  const [showUploadForm, setShowUploadForm] = useState(false);
  const [editingFile, setEditingFile] = useState<ProjectFile | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [groupBy, setGroupBy] = useState<"category" | "batch">("category");
  const [searchQuery, setSearchQuery] = useState("");
  const [filterCategory, setFilterCategory] = useState("all");
  const [sortBy, setSortBy] = useState<"name" | "date" | "size">("date");
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [quickViewFile, setQuickViewFile] = useState<ProjectFile | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ ids: string[]; label: string } | null>(null);
  const [formData, setFormData] = useState({ category: "General", description: "", tags: "" });
  const fileInputRef = useRef<HTMLInputElement>(null);

  // A preview holds a blob URL; release it when the preview closes or changes.
  useEffect(() => {
    if (!preview) return;
    const src = preview.src;
    return () => URL.revokeObjectURL(src);
  }, [preview]);

  const downloadPath = (file: ProjectFile) => `/projects/${projectId}/files/${file._id}/download`;

  const handleFileSelect = (files: FileList | File[]) => {
    const validFiles = Array.from(files).filter((file) => {
      if (file.size > 10 * 1024 * 1024) {
        toast({ title: "File too large", description: `${file.name} exceeds 10MB`, variant: "destructive" });
        return false;
      }
      return true;
    });

    if (validFiles.length > 0) {
      setSelectedFiles((prev) => [...prev, ...validFiles]);
      setShowUploadForm(true);
    }
  };

  const resetForm = () => setFormData({ category: "General", description: "", tags: "" });

  const handleFileUpload = async () => {
    if (selectedFiles.length === 0 || uploading) return;

    setUploading(true);
    try {
      let successCount = 0;
      const failed: string[] = [];
      const uploadBatch = Date.now().toString();

      for (const file of selectedFiles) {
        const data = new FormData();
        data.append("file", file);
        data.append("category", formData.category);
        data.append("description", formData.description);
        data.append("tags", formData.tags);
        data.append("uploadBatch", uploadBatch);

        try {
          await api.post(`/projects/${projectId}/files`, data);
          successCount++;
        } catch {
          failed.push(file.name);
        }
      }

      // Each file is uploaded separately, so some can fail while others land.
      if (successCount === 0) {
        toast({
          title: "Nothing was uploaded",
          description: `${failed.length} file${failed.length === 1 ? "" : "s"} could not be uploaded. Your selection has been kept.`,
          variant: "destructive",
        });
        return;
      }

      if (failed.length > 0) {
        toast({
          title: `${successCount} of ${successCount + failed.length} files uploaded`,
          description: `Could not upload: ${failed.join(", ")}`,
          variant: "destructive",
        });
        // The ones that failed stay selected and the form stays open, so a retry
        // is one click rather than picking the files out of the list again.
        setSelectedFiles((prev) => prev.filter((f) => failed.includes(f.name)));
        onUpdate();
        return;
      }

      toast({ title: "Uploaded", description: `${successCount} file(s) uploaded` });
      setShowUploadForm(false);
      setSelectedFiles([]);
      resetForm();
      onUpdate();
    } finally {
      setUploading(false);
    }
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") setDragActive(true);
    else if (e.type === "dragleave") setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (!canManageFiles) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileSelect(e.dataTransfer.files);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    const failed: string[] = [];
    try {
      for (const fileId of pendingDelete.ids) {
        try {
          await api.delete(`/projects/${projectId}/files/${fileId}`);
        } catch {
          failed.push(fileId);
        }
      }
      const done = pendingDelete.ids.length - failed.length;
      if (failed.length === 0) {
        toast({ title: "Deleted", description: `${done} file${done === 1 ? "" : "s"} deleted` });
      } else {
        toast({
          title: done ? `${done} of ${pendingDelete.ids.length} files deleted` : "Nothing was deleted",
          description: "Some files could not be deleted. Try again.",
          variant: "destructive",
        });
      }
      setSelectedFileIds((prev) => prev.filter((id) => failed.includes(id)));
      setPendingDelete(null);
      if (done) onUpdate();
    } finally {
      setDeleting(false);
    }
  };

  const handleDownload = async (file: ProjectFile) => {
    setDownloading(file._id);
    try {
      await downloadViaApi(downloadPath(file), file.name);
    } catch (error) {
      toast({ title: "Download failed", description: describeRequestError(error, `Could not download ${file.name}`), variant: "destructive" });
    } finally {
      setDownloading(null);
    }
  };

  const handleBatchDownload = async () => {
    const files = (project.files ?? []).filter((f) => selectedFileIds.includes(f._id));
    let failed = 0;
    setBatchDownloading(true);
    for (const file of files) {
      try {
        await downloadViaApi(downloadPath(file), file.name);
      } catch {
        failed += 1;
      }
    }
    setBatchDownloading(false);
    if (failed) {
      toast({ title: "Some downloads failed", description: `${failed} of ${files.length} files could not be downloaded`, variant: "destructive" });
    }
  };

  /** Fetch a previewable file through the API and hold it as a correctly typed blob. */
  const loadPreviewBlob = async (file: ProjectFile): Promise<string | null> => {
    const type = previewTypeOf(file.type);
    if (!type) return null;
    const res = await api.get(downloadPath(file), { responseType: "blob" });
    return URL.createObjectURL(new Blob([res.data as Blob], { type }));
  };

  const handlePreview = async (file: ProjectFile) => {
    setPreviewLoading(file._id);
    try {
      const src = await loadPreviewBlob(file);
      if (src) setPreview({ file, src });
    } catch (error) {
      toast({ title: "Preview failed", description: describeRequestError(error, `Could not open ${file.name}`), variant: "destructive" });
    } finally {
      setPreviewLoading(null);
    }
  };

  /** Previewable files open in a tab; anything else is downloaded instead. */
  const handleOpen = async (file: ProjectFile) => {
    if (!previewTypeOf(file.type)) {
      await handleDownload(file);
      return;
    }
    try {
      const src = await loadPreviewBlob(file);
      if (!src) return;
      window.open(src, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(src), 60_000);
    } catch (error) {
      toast({ title: "Could not open file", description: describeRequestError(error, file.name), variant: "destructive" });
    }
  };

  const toggleFileSelection = (fileId: string) => {
    setSelectedFileIds((prev) => (prev.includes(fileId) ? prev.filter((id) => id !== fileId) : [...prev, fileId]));
  };

  const selectAllInGroup = (files: ProjectFile[]) => {
    const fileIds = files.map((f) => f._id);
    const allSelected = fileIds.every((id) => selectedFileIds.includes(id));
    setSelectedFileIds((prev) =>
      allSelected ? prev.filter((id) => !fileIds.includes(id)) : [...new Set([...prev, ...fileIds])]
    );
  };

  const toggleFavorite = (fileId: string) => {
    toast({ title: favorites.includes(fileId) ? "Removed from favourites" : "Added to favourites" });
    setFavorites((prev) => (prev.includes(fileId) ? prev.filter((id) => id !== fileId) : [...prev, fileId]));
  };

  // Files are behind the project's access check, so the shareable thing is the
  // project page — a raw file address would not open for anyone.
  const copyFileLink = async (file: ProjectFile) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/dashboard/projects/${projectId}`);
      toast({ title: "Link copied", description: `Anyone on the project can find ${file.name} from this link` });
    } catch {
      toast({ title: "Could not copy the link", variant: "destructive" });
    }
  };

  const handleEditFile = (file: ProjectFile) => {
    setEditingFile(file);
    setFormData({
      category: file.category || "General",
      description: file.description || "",
      tags: file.tags?.join(", ") || "",
    });
  };

  const handleUpdateFile = async () => {
    if (!editingFile || saving) return;
    setSaving(true);
    try {
      await api.patch(`/projects/${projectId}/files/${editingFile._id}`, {
        category: formData.category,
        description: formData.description,
        tags: formData.tags.split(",").map((t) => t.trim()).filter(Boolean),
      });
      toast({ title: "File updated" });
      setEditingFile(null);
      resetForm();
      onUpdate();
    } catch (error) {
      toast({ title: "Could not update the file", description: describeRequestError(error, "Try again"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const filteredFiles = (() => {
    if (!project.files) return [];
    const q = searchQuery.toLowerCase();
    const filtered = project.files.filter((file) => {
      const matchesSearch = file.name.toLowerCase().includes(q) || file.description?.toLowerCase().includes(q);
      const matchesCategory = filterCategory === "all" || (file.category || "General") === filterCategory;
      return matchesSearch && matchesCategory;
    });
    filtered.sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name);
      if (sortBy === "size") return b.size - a.size;
      return new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime();
    });
    return filtered;
  })();

  const stats = {
    images: filteredFiles.filter((f) => f.type.startsWith("image/")).length,
    documents: filteredFiles.filter((f) => f.type.includes("pdf") || f.type.includes("document")).length,
    videos: filteredFiles.filter((f) => f.type.startsWith("video/")).length,
  };
  const totalSize = (project.files ?? []).reduce((acc, file) => acc + file.size, 0);
  const categories = ["all", ...new Set(project.files?.map((f) => f.category || "General") || [])];

  const grouped = Object.entries(
    filteredFiles.reduce<Record<string, ProjectFile[]>>((acc, file) => {
      const key = groupBy === "category" ? file.category || "General" : file.uploadBatch || "Unknown";
      (acc[key] ??= []).push(file);
      return acc;
    }, {})
  ).sort(([a], [b]) => (groupBy === "batch" ? b.localeCompare(a) : a.localeCompare(b)));

  const fileActions = (file: ProjectFile, compact: boolean) => {
    const iconSize = compact ? "h-4 w-4" : "h-3 w-3";
    return (
      <>
        <Button variant="ghost" size="sm" onClick={() => toggleFavorite(file._id)} aria-label="Favourite">
          <Star className={`${iconSize} ${favorites.includes(file._id) ? "fill-warning text-warning" : ""}`} />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setQuickViewFile(file)} aria-label="Details">
          <Info className={iconSize} />
        </Button>
        {previewTypeOf(file.type) && (
          <Button
            variant={compact ? "ghost" : "outline"}
            size="sm"
            className={compact ? undefined : "flex-1"}
            onClick={() => handlePreview(file)}
            disabled={previewLoading === file._id}
            aria-label="Preview"
          >
            {previewLoading === file._id ? <Loader2 className={`${iconSize} animate-spin`} /> : <Eye className={iconSize} />}
            {!compact && <span className="ml-1">Preview</span>}
          </Button>
        )}
        <Button
          variant={compact ? "ghost" : "outline"}
          size="sm"
          className={compact ? undefined : "flex-1"}
          onClick={() => handleDownload(file)}
          disabled={downloading === file._id}
          aria-label="Download"
        >
          {downloading === file._id ? <Loader2 className={`${iconSize} animate-spin`} /> : <Download className={iconSize} />}
          {!compact && <span className="ml-1">Download</span>}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => copyFileLink(file)} aria-label="Copy link">
          <Share2 className={iconSize} />
        </Button>
      </>
    );
  };

  const manageActions = (file: ProjectFile) =>
    canManageFiles && (
      <>
        <Button variant="ghost" size="sm" onClick={() => handleEditFile(file)} aria-label="Edit details">
          <Edit className="h-4 w-4 text-primary" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setPendingDelete({ ids: [file._id], label: file.name })}
          aria-label="Delete"
        >
          <Trash2 className="h-4 w-4 text-error" />
        </Button>
      </>
    );

  const categoryFields = (prefix: string) => (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-category`}>Category</Label>
        <Select value={formData.category} onValueChange={(value) => setFormData({ ...formData, category: value })}>
          <SelectTrigger id={`${prefix}-category`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CATEGORIES.map((c) => (
              <SelectItem key={c} value={c}>{c}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-description`}>Description</Label>
        <Textarea
          id={`${prefix}-description`}
          placeholder="What is this file about?"
          value={formData.description}
          onChange={(e) => setFormData({ ...formData, description: e.target.value })}
          rows={3}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-tags`}>Tags (comma separated)</Label>
        <Input
          id={`${prefix}-tags`}
          placeholder="e.g. important, review, final"
          value={formData.tags}
          onChange={(e) => setFormData({ ...formData, tags: e.target.value })}
        />
      </div>
    </>
  );

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <File className="h-5 w-5 text-primary" />
                Project Files
              </CardTitle>
              <div className="flex items-center gap-4 mt-2 text-xs">
                <span className="flex items-center gap-1 text-info">
                  <ImageIcon className="h-3 w-3" />
                  {stats.images}
                </span>
                <span className="flex items-center gap-1 text-error">
                  <FileText className="h-3 w-3" />
                  {stats.documents}
                </span>
                <span className="flex items-center gap-1 text-primary">
                  <FileVideo className="h-3 w-3" />
                  {stats.videos}
                </span>
                <span className="font-semibold text-muted-foreground">
                  {project.files?.length || 0} total • {formatFileSize(totalSize)}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {selectedFileIds.length > 0 && (
                <div className="flex items-center gap-2 px-3 py-1 bg-info-subtle rounded-lg">
                  <span className="text-sm font-medium text-info">{selectedFileIds.length} selected</span>
                  <Button size="sm" variant="outline" onClick={handleBatchDownload} disabled={batchDownloading}>
                    <Download className="h-3 w-3 mr-1" />
                    Download
                  </Button>
                  {canManageFiles && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={deleting}
                      onClick={() => setPendingDelete({
                        ids: [...selectedFileIds],
                        label: `${selectedFileIds.length} file${selectedFileIds.length === 1 ? "" : "s"}`,
                      })}
                    >
                      <Trash2 className="h-3 w-3 mr-1" />
                      Delete
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setSelectedFileIds([])} aria-label="Clear selection">
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              )}
              <Select value={groupBy} onValueChange={(value) => setGroupBy(value as "category" | "batch")}>
                <SelectTrigger className="w-32" aria-label="Group files">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="category">By Category</SelectItem>
                  <SelectItem value="batch">By Upload</SelectItem>
                </SelectContent>
              </Select>
              <div className="flex border border-border rounded-md">
                <Button variant={viewMode === "grid" ? "secondary" : "ghost"} size="sm" onClick={() => setViewMode("grid")} aria-label="Grid view">
                  <Grid3x3 className="h-4 w-4" />
                </Button>
                <Button variant={viewMode === "list" ? "secondary" : "ghost"} size="sm" onClick={() => setViewMode("list")} aria-label="List view">
                  <List className="h-4 w-4" />
                </Button>
              </div>
              {canManageFiles && (
                <Button disabled={uploading} onClick={() => fileInputRef.current?.click()}>
                  <Plus className="h-4 w-4 mr-2" />
                  Add File
                </Button>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) handleFileSelect(e.target.files);
                e.target.value = "";
              }}
            />
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2 mb-4">
            <div className="relative flex-1 min-w-[12rem]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search files..."
                aria-label="Search files"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>
            <Select value={filterCategory} onValueChange={setFilterCategory}>
              <SelectTrigger className="w-40" aria-label="Filter by category">
                <Filter className="h-4 w-4 mr-2" aria-hidden="true" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {categories.map((cat) => (
                  <SelectItem key={cat} value={cat}>{cat === "all" ? "All Categories" : cat}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={sortBy} onValueChange={(value) => setSortBy(value as "name" | "date" | "size")}>
              <SelectTrigger className="w-32" aria-label="Sort files">
                <SortAsc className="h-4 w-4 mr-2" aria-hidden="true" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="date">Date</SelectItem>
                <SelectItem value="name">Name</SelectItem>
                <SelectItem value="size">Size</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {canManageFiles && (
            <div
              className={`border-2 border-dashed rounded-xl p-8 mb-6 transition-colors ${
                dragActive ? "border-primary bg-primary-subtle" : "border-border"
              }`}
              onDragEnter={handleDrag}
              onDragLeave={handleDrag}
              onDragOver={handleDrag}
              onDrop={handleDrop}
            >
              <div className="text-center">
                <div className="inline-flex p-4 bg-primary-subtle rounded-full mb-3">
                  <Upload className="h-8 w-8 text-primary" />
                </div>
                <p className="text-sm font-semibold mb-1">Drag & drop files here</p>
                <p className="text-xs text-muted-foreground">or click Add File • Max 10MB per file</p>
              </div>
            </div>
          )}

          {!project.files || project.files.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <div className="inline-flex p-6 bg-muted rounded-full mb-4">
                <File className="h-16 w-16 opacity-30" />
              </div>
              <p className="text-sm font-medium">No files uploaded yet</p>
              {canManageFiles && <p className="text-xs mt-1">Upload your first file to get started</p>}
            </div>
          ) : (
            <div className="space-y-6">
              {grouped.map(([groupKey, files]) => (
                <Card key={groupKey} className="overflow-hidden">
                  <CardHeader className="pb-3 bg-muted/50">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={files.every((f) => selectedFileIds.includes(f._id))}
                          onChange={() => selectAllInGroup(files)}
                          className="w-4 h-4 rounded border-border"
                          aria-label="Select all in group"
                        />
                        <div className="p-2 bg-card rounded-lg shadow-sm">
                          {groupBy === "category" ? <File className="h-5 w-5 text-primary" /> : <Upload className="h-5 w-5 text-primary" />}
                        </div>
                        <div>
                          <CardTitle className="text-lg">{groupBy === "category" ? groupKey : "Batch Upload"}</CardTitle>
                          {groupBy === "batch" && Number.isFinite(parseInt(groupKey, 10)) && (
                            <p className="text-xs text-muted-foreground mt-1">{formatDateTime(Number.parseInt(groupKey, 10))}</p>
                          )}
                        </div>
                      </div>
                      <Badge variant="secondary" className="font-semibold">
                        {files.length} file{files.length !== 1 ? "s" : ""}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-4">
                    {viewMode === "grid" ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {files.map((file) => (
                          <div key={file._id} className="group border border-border rounded-xl p-4 bg-card hover:shadow-md transition-shadow">
                            <div className="flex items-start justify-between mb-3">
                              <div className="flex items-center gap-3">
                                <input
                                  type="checkbox"
                                  checked={selectedFileIds.includes(file._id)}
                                  onChange={() => toggleFileSelection(file._id)}
                                  className="w-4 h-4 rounded border-border"
                                  aria-label={`Select ${file.name}`}
                                />
                                <div className="p-3 bg-muted rounded-xl">{fileIcon(file.type, "h-7 w-7")}</div>
                                <Badge variant="secondary" className="text-xs font-bold">{fileExtension(file.name)}</Badge>
                              </div>
                              <div className="flex gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                {manageActions(file)}
                              </div>
                            </div>

                            <h4 className="font-semibold text-sm mb-2 truncate" title={file.name}>{file.name}</h4>

                            {file.category && (
                              <Badge variant="outline" className="text-xs mb-2">{file.category}</Badge>
                            )}

                            {file.description && (
                              <p className="text-xs text-muted-foreground mb-2 line-clamp-2">{file.description}</p>
                            )}

                            {file.tags && file.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1 mb-3">
                                {file.tags.map((tag, idx) => (
                                  <Badge key={idx} variant="secondary" className="text-xs">#{tag}</Badge>
                                ))}
                              </div>
                            )}

                            <div className="flex items-center justify-between text-xs text-muted-foreground mb-3 pb-3 border-b border-border">
                              <span className="font-medium">{formatFileSize(file.size)}</span>
                              <span>{formatDate(file.uploadedAt)}</span>
                            </div>

                            <div className="flex gap-2">{fileActions(file, false)}</div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {files.map((file) => (
                          <div key={file._id} className="flex flex-wrap items-center gap-4 p-4 border border-border rounded-lg hover:bg-muted/50 transition-colors">
                            <input
                              type="checkbox"
                              checked={selectedFileIds.includes(file._id)}
                              onChange={() => toggleFileSelection(file._id)}
                              className="w-4 h-4 rounded border-border"
                              aria-label={`Select ${file.name}`}
                            />
                            <div className="p-3 bg-muted rounded-xl">{fileIcon(file.type, "h-6 w-6")}</div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1">
                                <h4 className="font-semibold text-sm truncate">{file.name}</h4>
                                <Badge variant="secondary" className="text-xs font-bold">{fileExtension(file.name)}</Badge>
                              </div>
                              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                                <span className="font-medium">{formatFileSize(file.size)}</span>
                                <span>{formatDate(file.uploadedAt)}</span>
                                {file.description && <span className="truncate max-w-xs">{file.description}</span>}
                              </div>
                            </div>
                            {file.tags && file.tags.length > 0 && (
                              <div className="flex gap-1">
                                {file.tags.slice(0, 2).map((tag, idx) => (
                                  <Badge key={idx} variant="outline" className="text-xs">#{tag}</Badge>
                                ))}
                              </div>
                            )}
                            <div className="flex gap-1">
                              {fileActions(file, true)}
                              {manageActions(file)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={showUploadForm} onOpenChange={(open) => { if (!open && !uploading) setShowUploadForm(false); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Upload Files</DialogTitle>
            <DialogDescription>Up to 10MB per file. Category, description and tags apply to every file in this upload.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <Label className="text-sm font-medium">Files ({selectedFiles.length})</Label>
                <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
                  <Plus className="h-3 w-3 mr-1" />
                  Add More
                </Button>
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto border border-border rounded p-2">
                {selectedFiles.length === 0 && <p className="text-sm text-muted-foreground">No files selected</p>}
                {selectedFiles.map((file, idx) => (
                  <div key={`${file.name}-${idx}`} className="flex items-center justify-between text-sm">
                    <p className="text-muted-foreground truncate flex-1">{idx + 1}. {file.name}</p>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelectedFiles(selectedFiles.filter((_, i) => i !== idx))}
                      disabled={uploading}
                      aria-label={`Remove ${file.name}`}
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>
            {categoryFields("upload")}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowUploadForm(false)} disabled={uploading}>Cancel</Button>
            <Button onClick={handleFileUpload} disabled={uploading || selectedFiles.length === 0}>
              {uploading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {uploading ? "Uploading..." : "Upload"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editingFile} onOpenChange={(open) => { if (!open && !saving) { setEditingFile(null); resetForm(); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit File Details</DialogTitle>
            <DialogDescription className="truncate">{editingFile?.name}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">{categoryFields("edit")}</div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setEditingFile(null); resetForm(); }} disabled={saving}>Cancel</Button>
            <Button onClick={handleUpdateFile} disabled={saving}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!quickViewFile} onOpenChange={(open) => { if (!open) setQuickViewFile(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Info className="h-5 w-5 text-primary" />
              File Details
            </DialogTitle>
          </DialogHeader>
          {quickViewFile && (
            <div className="space-y-4">
              <div className="flex items-center gap-4 p-4 bg-muted rounded-lg">
                <div className="p-3 bg-card rounded-lg shadow-sm">{fileIcon(quickViewFile.type, "h-8 w-8")}</div>
                <div className="flex-1 min-w-0">
                  <h4 className="font-semibold truncate">{quickViewFile.name}</h4>
                  <p className="text-xs text-muted-foreground">{formatFileSize(quickViewFile.size)}</p>
                </div>
                {favorites.includes(quickViewFile._id) && <Star className="h-5 w-5 fill-warning text-warning" />}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label className="text-xs text-muted-foreground">Category</Label>
                  <p className="font-medium">{quickViewFile.category || "General"}</p>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Type</Label>
                  <p className="font-medium">{fileExtension(quickViewFile.name)}</p>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Uploaded</Label>
                  <p className="font-medium text-sm">{formatDateTime(quickViewFile.uploadedAt)}</p>
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Size</Label>
                  <p className="font-medium">{formatFileSize(quickViewFile.size)}</p>
                </div>
              </div>

              {quickViewFile.description && (
                <div>
                  <Label className="text-xs text-muted-foreground">Description</Label>
                  <p className="text-sm mt-1">{quickViewFile.description}</p>
                </div>
              )}

              {quickViewFile.tags && quickViewFile.tags.length > 0 && (
                <div>
                  <Label className="text-xs text-muted-foreground">Tags</Label>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {quickViewFile.tags.map((tag, idx) => (
                      <Badge key={idx} variant="secondary" className="text-xs">#{tag}</Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => quickViewFile && copyFileLink(quickViewFile)}>
              <Copy className="h-4 w-4 mr-2" />
              Copy Link
            </Button>
            <Button variant="outline" onClick={() => quickViewFile && handleOpen(quickViewFile)}>
              <ExternalLink className="h-4 w-4 mr-2" />
              {quickViewFile && previewTypeOf(quickViewFile.type) ? "Open" : "Download"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!preview} onOpenChange={(open) => { if (!open) setPreview(null); }}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle className="truncate pr-6">{preview?.file.name}</DialogTitle>
          </DialogHeader>
          <div className="overflow-auto max-h-[75vh]">
            {preview && preview.file.type.toLowerCase().includes("pdf") ? (
              <iframe src={preview.src} title={preview.file.name} className="w-full h-[70vh]" />
            ) : preview ? (
              // eslint-disable-next-line @next/next/no-img-element -- blob URL of a protected file; next/image cannot fetch it
              <img src={preview.src} alt={preview.file.name} className="max-w-full h-auto mx-auto" />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!pendingDelete} onOpenChange={(open) => { if (!open && !deleting) setPendingDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {pendingDelete?.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the {pendingDelete && pendingDelete.ids.length > 1 ? "files" : "file"} from the project for everyone. It cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Keep</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); void confirmDelete(); }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
