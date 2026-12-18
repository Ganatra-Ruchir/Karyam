//path: frontend/src/app/dashboard/projects/[id]/page.tsx
"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissions } from "@/contexts/PermissionContext";
import { useSocketEvent } from "@/lib/socket";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import SkeletonLoader from "@/components/shared/SkeletonLoader";
import EmptyState from "@/components/shared/EmptyState";
import TaskManagement from "@/components/projects/TaskManagement";

import { ProjectTimeline } from "@/components/projects/ProjectTimeline";
import { ProjectFiles } from "@/components/projects/ProjectFiles";
import { RecentActivity } from "@/components/projects/RecentActivity";
import { ProjectBudget } from "@/components/projects/ProjectBudget";
import { ProjectFeedbackTab } from "@/components/projects/ProjectFeedback";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { 
  ArrowLeft, 
  Calendar, 
  Users, 
  IndianRupee, 
  BarChart3,
  Edit,
  MessageSquare,
  FolderKanban
} from "lucide-react";
import { getProjectById, formatProjectEndDate, formatRupees, formatProjectCost, type Project } from "@/lib/api/projectsAPI";
import { toast } from "@/components/ui/use-toast";
import { formatDate } from "@/lib/format";

const ProjectDetailPage = () => {
  const { isAuthenticated } = useAuth();
  const { hasPermission } = usePermissions();
  const router = useRouter();
  const params = useParams();
  const projectId = params?.id as string;
  // The server strips budget and spend without this grant; the page hides the
  // finance surfaces rather than showing dashes everywhere.
  const canSeeFinance = hasPermission('view_project_finance');

  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchProject = useCallback(async (silent = false) => {
    if (!projectId || projectId === 'undefined') {
      setLoading(false);
      return;
    }

    try {
      if (!silent) setLoading(true);
      const data = await getProjectById(projectId);
      setProject(data);
    } catch (error: any) {
      toast({
        title: "Error",
        description: error?.response?.data?.message || "Failed to load project details",
        variant: "destructive",
      });
      if (!silent) router.push('/dashboard/projects');
    } finally {
      setLoading(false);
    }
  }, [projectId, router]);

  useEffect(() => {
    if (isAuthenticated && projectId && projectId !== 'undefined') {
      void fetchProject();
    }
  }, [isAuthenticated, projectId, fetchProject]);

  useEffect(() => {
    if (projectId === 'undefined' || !projectId) {
      router.push('/dashboard/projects');
    }
  }, [projectId, router]);

  // Project events carry the id only; anything about this project refetches it.
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshIfThisProject = useCallback((data: unknown) => {
    const id = (data as { projectId?: string; id?: string } | null)?.projectId ?? (data as { id?: string } | null)?.id;
    if (id && id !== projectId) return;
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => { void fetchProject(true); }, 300);
  }, [projectId, fetchProject]);
  useEffect(() => () => { if (refreshTimer.current) clearTimeout(refreshTimer.current); }, []);

  useSocketEvent('project:updated', refreshIfThisProject, [refreshIfThisProject]);
  useSocketEvent('project:status:updated', refreshIfThisProject, [refreshIfThisProject]);
  useSocketEvent('project:file:uploaded', refreshIfThisProject, [refreshIfThisProject]);
  useSocketEvent('project:file:updated', refreshIfThisProject, [refreshIfThisProject]);
  useSocketEvent('project:file:deleted', refreshIfThisProject, [refreshIfThisProject]);
  useSocketEvent<{ projectId?: string; id?: string }>('project:deleted', (data) => {
    if ((data?.projectId ?? data?.id) !== projectId) return;
    toast({ title: "Project deleted", description: "This project no longer exists." });
    router.push('/dashboard/projects');
  }, [projectId, router]);

  if (!projectId) {
    return <div>Invalid Project ID</div>;
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active': return 'bg-success-subtle text-success';
      case 'completed': return 'bg-info-subtle text-info';
      case 'on-hold': return 'bg-warning-subtle text-warning';
      case 'cancelled': return 'bg-error-subtle text-error';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'critical': return 'bg-error-subtle text-error';
      case 'high': return 'bg-warning-subtle text-warning';
      case 'medium': return 'bg-info-subtle text-info';
      case 'low': return 'bg-success-subtle text-success';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  if (!isAuthenticated) {
    return (
      <>
        <PageShell>
          <div className="flex h-[60vh] items-center justify-center">
            <Card>
              <CardContent className="pt-6 text-center">
                <h2 className="text-xl font-semibold mb-2">Access Required</h2>
                <p className="text-muted-foreground mb-4">Please log in to access Project Details</p>
                <Button onClick={() => router.push("/login")}>Login</Button>
              </CardContent>
            </Card>
          </div>
        </PageShell>
      </>
    );
  }

  if (loading) {
    return (
      <>
        <PageShell>
          <div className="space-y-6">
            <SkeletonLoader type="stats" />
            <SkeletonLoader type="card" count={3} />
          </div>
        </PageShell>
      </>
    );
  }

  if (!project) {
    return (
      <>
        <PageShell>
          <EmptyState
            icon={FolderKanban}
            title="Project Not Found"
            description="The requested project could not be found."
            action={{
              label: "Back to Projects",
              onClick: () => router.push("/dashboard/projects"),
            }}
          />
        </PageShell>
      </>
    );
  }

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          {/* Header */}
          <PageHeader
            title={project.name}
            description={project.description}
            icon={FolderKanban}
            breadcrumb={
              <Button
                variant="outline"
                size="sm"
                onClick={() => router.push("/dashboard/projects")}
              >
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back
              </Button>
            }
            actions={
              hasPermission('update_project') ? (
                <Button variant="outline" onClick={() => router.push(`/dashboard/projects/${projectId}/edit`)}>
                  <Edit className="h-4 w-4 mr-2" />
                  Edit Project
                </Button>
              ) : undefined
            }
          />

          {/* Project Overview Cards */}
          <div className={`grid grid-cols-1 md:grid-cols-2 ${canSeeFinance ? "lg:grid-cols-4" : "lg:grid-cols-3"} gap-4`}>
            <Card>
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Status</p>
                    <Badge className={getStatusColor(project.status)}>
                      {project.status}
                    </Badge>
                  </div>
                  <BarChart3 className="h-8 w-8 text-info" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Progress</p>
                    <p className="text-2xl font-bold">{project.progress}%</p>
                    <div className="w-full bg-muted rounded-full h-2 mt-2">
                      <div 
                        className="bg-success h-2 rounded-full transition-all duration-300" 
                        style={{ width: `${project.progress}%` }}
                      ></div>
                    </div>
                  </div>
                  <BarChart3 className="h-8 w-8 text-success" />
                </div>
              </CardContent>
            </Card>

            {canSeeFinance && (
              <Card>
                <CardContent className="p-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-muted-foreground">Budget</p>
                      <p className="text-2xl font-bold">{formatProjectCost(project.budget, project.budgetUnit)}</p>
                      <p className="text-sm text-muted-foreground">
                        {formatRupees(project.spentBudget)} spent
                      </p>
                    </div>
                    <IndianRupee className="h-8 w-8 text-warning" />
                  </div>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Team Size</p>
                    <p className="text-2xl font-bold">{project.team?.length || 0}</p>
                    <p className="text-sm text-muted-foreground">members</p>
                  </div>
                  <Users className="h-8 w-8 text-primary" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Project Details */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2">
              <Card>
                <CardHeader>
                  <CardTitle>Project Information</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <h4 className="font-medium mb-2">Description</h4>
                    <p className="text-muted-foreground">{project.description}</p>
                  </div>
                
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <h4 className="font-medium mb-2">Start Date</h4>
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <Calendar className="h-4 w-4" />
                        {formatDate(project.startDate)}
                      </div>
                    </div>
                    <div>
                      <h4 className="font-medium mb-2">End Date</h4>
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <Calendar className="h-4 w-4" />
                        {formatProjectEndDate(project)}
                      </div>
                    </div>
                  </div>

                  <div>
                    <h4 className="font-medium mb-2">Priority</h4>
                    <Badge variant="outline" className={getPriorityColor(project.priority)}>
                      {project.priority}
                    </Badge>
                  </div>

                  {project.partner && (
                    <div>
                      <h4 className="font-medium mb-2">Partner</h4>
                      <p className="text-muted-foreground">
                        {typeof project.partner === 'object' ? project.partner.name : project.partner}
                      </p>
                    </div>
                  )}

                  {project.collaboratingPartners && project.collaboratingPartners.length > 0 && (
                    <div>
                      <h4 className="font-medium mb-2">Collaborating Partners</h4>
                      <div className="flex flex-wrap gap-2">
                        {project.collaboratingPartners.map((p, index) => (
                          <Badge key={index} variant="secondary" className="bg-info-subtle text-info border-info italic">
                            {typeof p === 'object' ? p.name : p}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}

                  {project.tags && project.tags.length > 0 && (
                    <div>
                      <h4 className="font-medium mb-2">Tags</h4>
                      <div className="flex flex-wrap gap-2">
                        {project.tags.map((tag, index) => (
                          <Badge key={index} variant="secondary">
                            {tag}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            <div>
              <Card>
                <CardHeader>
                  <CardTitle>Team Members</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    <div className="flex items-center gap-3 p-3 border rounded-lg">
                      <div className="w-8 h-8 bg-primary/10 rounded-full flex items-center justify-center">
                        <Users className="h-4 w-4 text-primary" />
                      </div>
                      <div>
                        <p className="font-medium">
                          {typeof project.manager === 'object' 
                            ? `${project.manager.firstName} ${project.manager.lastName}`
                            : 'Project Manager'}
                        </p>
                        <p className="text-sm text-muted-foreground">Manager</p>
                      </div>
                    </div>
                  
                    {project.team && project.team.length > 0 ? (
                      project.team.map((member, index) => (
                        <div key={index} className="flex items-center gap-3 p-3 border rounded-lg">
                          <div className="w-8 h-8 bg-muted rounded-full flex items-center justify-center">
                            <Users className="h-4 w-4 text-muted-foreground" />
                          </div>
                          <div>
                            <p className="font-medium">
                              {typeof member === 'object'
                                ? `${member.firstName} ${member.lastName}`
                                : `Team Member ${index + 1}`}
                            </p>
                            {typeof member === 'object' && member.role && (
                              <p className="text-sm text-muted-foreground capitalize">{member.role}</p>
                            )}
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-muted-foreground text-center py-4">No team members assigned</p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>

          {/* Tabs for Tasks and Other Details */}
          <Tabs defaultValue="tasks" className="space-y-6">
            <TabsList>
              <TabsTrigger value="tasks">Tasks</TabsTrigger>
              {canSeeFinance && <TabsTrigger value="budget">Budget</TabsTrigger>}
              <TabsTrigger value="timeline">Timeline</TabsTrigger>
              <TabsTrigger value="files">Files</TabsTrigger>
              <TabsTrigger value="activity">Activity</TabsTrigger>
              <TabsTrigger value="feedback" className="gap-2">
                <MessageSquare className="w-3.5 h-3.5" />
                Feedback
              </TabsTrigger>
            </TabsList>

            <TabsContent value="tasks">
              <TaskManagement projectId={projectId} showProjectTasks={true} />
            </TabsContent>

            {canSeeFinance && (
              <TabsContent value="budget">
                <ProjectBudget projectId={projectId} />
              </TabsContent>
            )}

            <TabsContent value="timeline">
              <ProjectTimeline project={project} projectId={projectId} />
            </TabsContent>

            <TabsContent value="files">
              <ProjectFiles project={project} projectId={projectId} onUpdate={() => { void fetchProject(true); }} />
            </TabsContent>

            <TabsContent value="activity">
              <RecentActivity projectId={projectId} limit={20} />
            </TabsContent>

            <TabsContent value="feedback">
              <ProjectFeedbackTab projectId={projectId} />
            </TabsContent>
          </Tabs>
        </div>
      </PageShell>
    </>
  );
};

export default ProjectDetailPage;