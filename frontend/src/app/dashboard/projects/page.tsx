"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissions } from "@/contexts/PermissionContext";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useRealtime } from "@/hooks/useRealtime";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import ErrorBoundary from "@/components/ErrorBoundary";
import { Loading, CardSkeleton } from "@/components/Loading";
import { useDebounce } from "@/hooks/useDebounce";
import { showErrorToast, showSuccessToast } from "@/lib/errorHandler";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LazyTab } from "@/components/ui/lazy-tab";
import {
  Plus,
  Calendar,
  Users,
  BarChart3,
  CheckCircle,
  AlertCircle,
  TrendingUp,
  Search,
  Grid3x3,
  List,
  Edit,
  Trash2,
  Clock,
  IndianRupee,
  Target,
  Wifi,
  WifiOff
} from "lucide-react";
import projectsAPI, { getProjectStats, formatProjectEndDate, formatProjectCost, projectHasTasksMessage, type Project, type ProjectStats } from "@/lib/api/projectsAPI";
import { getAllPartners } from "@/lib/api/partnersAPI";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { formatDate } from "@/lib/format";
import { tasksAPI, type Task } from "@/lib/api/tasksAPI";
import TaskManagerTab from "@/components/projects/TaskManagerTab";
import api from "@/lib/api/client";

import { RecentActivity } from "@/components/projects/RecentActivity";

const STATUS_BADGE: Record<string, string> = {
  active: 'bg-success-subtle text-success',
  completed: 'bg-info-subtle text-info',
  'on-hold': 'bg-warning-subtle text-warning',
  cancelled: 'bg-error-subtle text-error',
};

const PRIORITY_BADGE: Record<string, string> = {
  critical: 'bg-error-subtle text-error',
  high: 'bg-warning-subtle text-warning',
  medium: 'bg-info-subtle text-info',
  low: 'bg-success-subtle text-success',
};

const progressTone = (progress: number): string =>
  progress >= 75 ? 'bg-success' : progress >= 50 ? 'bg-info' : progress >= 25 ? 'bg-warning' : 'bg-error';

const hasBudget = (project: Project): boolean => project.budget !== undefined && project.budget !== null;

const ProjectManagementDashboard = () => {
  const { isAuthenticated } = useAuth();
  const { hasPermission } = usePermissions();
  const router = useRouter();
  const [stats, setStats] = useState<ProjectStats>({
    totalProjects: 0,
    activeProjects: 0,
    completedProjects: 0,
    overdueTasks: 0,
    totalTasks: 0,
    completedTasks: 0,
  });
  const [projects, setProjects] = useState<Project[]>([]);
  const [filteredProjects, setFilteredProjects] = useState<Project[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebounce(searchTerm, 500);
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [partnerFilter, setPartnerFilter] = useState('all');
  const [partners, setPartners] = useState<any[]>([]);
  const [sortBy, setSortBy] = useState('name');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(20);
  const [totalProjects, setTotalProjects] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [projectPendingDelete, setProjectPendingDelete] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);
  // A delete the server refused because the project has tasks: offered as an archive instead.
  const [archiveOffer, setArchiveOffer] = useState<{ project: Project; message: string } | null>(null);
  const [archiving, setArchiving] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('overview');
  const confirm = useConfirm();

  // Restore state from localStorage on mount
  useEffect(() => {
    const savedTab = localStorage.getItem('projectsActiveTab');
    const savedPage = localStorage.getItem('projectsCurrentPage');
    const savedItemsPerPage = localStorage.getItem('projectsItemsPerPage');
    const savedScrollPosition = localStorage.getItem('projectsScrollPosition');
    
    if (savedTab) setActiveTab(savedTab);
    if (savedPage) setCurrentPage(Number(savedPage));
    if (savedItemsPerPage) setItemsPerPage(Number(savedItemsPerPage));
    
    // Restore scroll position after a short delay to ensure content is loaded
    if (savedScrollPosition) {
      setTimeout(() => {
        window.scrollTo(0, Number(savedScrollPosition));
      }, 100);
    }
  }, []);

  // Save state to localStorage whenever it changes
  useEffect(() => {
    localStorage.setItem('projectsActiveTab', activeTab);
  }, [activeTab]);

  useEffect(() => {
    localStorage.setItem('projectsCurrentPage', currentPage.toString());
  }, [currentPage]);

  useEffect(() => {
    localStorage.setItem('projectsItemsPerPage', itemsPerPage.toString());
  }, [itemsPerPage]);

  // Save scroll position before unmount and on scroll
  useEffect(() => {
    const handleScroll = () => {
      localStorage.setItem('projectsScrollPosition', window.scrollY.toString());
    };

    window.addEventListener('scroll', handleScroll);
    return () => {
      handleScroll();
      window.removeEventListener('scroll', handleScroll);
    };
  }, []);

  // Counts come from the server over every visible project and task, not from
  // whichever page of rows happens to be loaded here.
  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [statsData, projectsResponse, partnersData] = await Promise.all([
        getProjectStats().catch(() => null) as Promise<ProjectStats | null>,
        api.get('/projects', { params: { isArchived: showArchived, page: currentPage, limit: itemsPerPage } }),
        getAllPartners().catch(() => null),
      ]);

      const projectsData: Project[] = projectsResponse.data?.data || [];
      const pagination = projectsResponse.data?.pagination || { total: 0, pages: 0 };

      setTotalProjects(pagination.total);
      setTotalPages(pagination.pages);
      if (statsData) setStats(statsData);
      setProjects(projectsData);
      setFilteredProjects(projectsData);
      setPartners(partnersData?.data || []);
    } catch (error: any) {
      showErrorToast('Error', error?.response?.data?.message || 'Failed to load project data');
    } finally {
      setLoading(false);
    }
  }, [showArchived, currentPage, itemsPerPage]);

  // Socket events carry ids only; a burst of them becomes one quiet refetch.
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchRef = useRef(fetchData);
  fetchRef.current = fetchData;
  const refreshSoon = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => { void fetchRef.current(true); }, 400);
  }, []);
  useEffect(() => () => { if (refreshTimer.current) clearTimeout(refreshTimer.current); }, []);

  const archiveProject = async (project: Project) => {
    setArchiving(project._id);
    try {
      await projectsAPI.archive(project._id);
      showSuccessToast('Archived', `"${project.name}" moved to the archive`);
      setArchiveOffer(null);
      void fetchData(true);
    } catch (error: any) {
      showErrorToast('Error', error?.response?.data?.message || 'Failed to archive project');
    } finally {
      setArchiving(null);
    }
  };

  const handleDeleteProject = async () => {
    if (!projectPendingDelete) return;
    const project = projectPendingDelete;
    setDeleting(true);
    try {
      await projectsAPI.delete(project._id);
      showSuccessToast('Deleted', `Project "${project.name}" deleted`);
      setProjectPendingDelete(null);
      void fetchData(true);
    } catch (error: any) {
      const hasTasks = projectHasTasksMessage(error);
      if (hasTasks) {
        setProjectPendingDelete(null);
        setArchiveOffer({ project, message: hasTasks });
      } else {
        showErrorToast('Error', error?.response?.data?.message || 'Failed to delete project');
      }
    } finally {
      setDeleting(false);
    }
  };

  const handleUnarchiveProject = async (projectId: string) => {
    setArchiving(projectId);
    try {
      await projectsAPI.unarchive(projectId);
      showSuccessToast('Restored', 'Project restored from the archive');
      void fetchData(true);
    } catch (error: any) {
      showErrorToast('Error', error?.response?.data?.message || 'Failed to unarchive project');
    } finally {
      setArchiving(null);
    }
  };

  useEffect(() => {
    if (isAuthenticated) void fetchData();
  }, [isAuthenticated, fetchData]);

  const pollProjects = useCallback(async () => { await fetchRef.current(true); }, []);

  const { connected } = useRealtime({
    events: {
      'project:created': () => refreshSoon(),
      'project:updated': () => refreshSoon(),
      'project:status:updated': () => refreshSoon(),
      'project:deleted': (data: unknown) => {
        const { projectId, id } = (data ?? {}) as { projectId?: string; id?: string };
        const gone = projectId || id;
        if (gone) setProjects(prev => prev.filter(p => p._id !== gone));
        refreshSoon();
      },
      'task:created': () => refreshSoon(),
      'task:updated': () => refreshSoon(),
      'task:status:updated': () => refreshSoon(),
      'task:deleted': () => refreshSoon(),
    },
    pollingFn: pollProjects,
  });

  const getStatusColor = (status: string) => STATUS_BADGE[status] ?? 'bg-muted text-muted-foreground';
  const getPriorityColor = (priority: string) => PRIORITY_BADGE[priority] ?? 'bg-muted text-muted-foreground';

  useEffect(() => {
    let result = [...projects];

    if (debouncedSearch) {
      result = result.filter(p =>
        p.name.toLowerCase().includes(debouncedSearch.toLowerCase()) ||
        p.description.toLowerCase().includes(debouncedSearch.toLowerCase())
      );
    }

    if (statusFilter !== 'all') {
      result = result.filter(p => p.status === statusFilter);
    }

    if (priorityFilter !== 'all') {
      result = result.filter(p => p.priority === priorityFilter);
    }

    if (partnerFilter !== 'all') {
      result = result.filter(p => {
        const mainPartnerId = typeof p.partner === 'object' ? p.partner?._id : p.partner;
        const collaboratingPartnerIds = p.collaboratingPartners?.map(cp => 
          typeof cp === 'object' ? cp._id : cp
        ) || [];
        return mainPartnerId === partnerFilter || collaboratingPartnerIds.includes(partnerFilter);
      });
    }

    result.sort((a, b) => {
      switch (sortBy) {
        case 'name': return a.name.localeCompare(b.name);
        case 'progress': return b.progress - a.progress;
        // Ongoing projects have no due date; they sort last rather than sorting
        // as epoch 0 (which NaN/undefined would otherwise produce).
        case 'endDate': {
          const aEnd = a.endDate ? new Date(a.endDate).getTime() : Number.POSITIVE_INFINITY;
          const bEnd = b.endDate ? new Date(b.endDate).getTime() : Number.POSITIVE_INFINITY;
          return aEnd - bEnd;
        }
        case 'priority': {
          const priorityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
          return priorityOrder[a.priority as keyof typeof priorityOrder] - priorityOrder[b.priority as keyof typeof priorityOrder];
        }
        default: return 0;
      }
    });

    setFilteredProjects(result);
  }, [projects, debouncedSearch, statusFilter, priorityFilter, partnerFilter, sortBy]);

  if (loading) {
    return (
      <>
        <PageShell>
          <div className="space-y-6">
            <div className="flex justify-between items-center">
              <div>
                <div className="h-8 w-64 bg-muted rounded animate-pulse" />
                <div className="h-4 w-96 bg-muted rounded animate-pulse mt-2" />
              </div>
            </div>
            <CardSkeleton count={6} />
          </div>
        </PageShell>
      </>
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        <PageShell>
          <div className="flex h-[60vh] items-center justify-center">
            <Card>
              <CardContent className="pt-6 text-center">
                <h2 className="text-xl font-semibold mb-2">Access Required</h2>
                <p className="text-muted-foreground mb-4">Please log in to access Project Management</p>
                <Button onClick={() => router.push("/login")}>Login</Button>
              </CardContent>
            </Card>
          </div>
        </PageShell>
      </>
    );
  }

  return (
    <ErrorBoundary>
      <>
        <PageShell>
          <div className="space-y-6">
            {/* Header */}
            <PageHeader
              title="Project Management"
              description="Manage projects, tasks, and team collaboration"
              icon={Target}
              actions={
                <>
                  <div className={`flex items-center gap-1 px-2 py-1 rounded text-xs ${connected ? 'bg-success-subtle text-success' : 'bg-warning-subtle text-warning'
                    }`}>
                    {connected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                    <span>{connected ? 'Live' : 'Polling'}</span>
                  </div>
                  {hasPermission('archive_project') && (
                    <Button
                      variant={showArchived ? "default" : "outline"}
                      onClick={() => setShowArchived(!showArchived)}
                    >
                      {showArchived ? "Back to Active" : "View Archive"}
                    </Button>
                  )}
                  {hasPermission('create_project') && (
                    <Button onClick={() => router.push("/dashboard/projects/create")}>
                      <Plus className="h-4 w-4 mr-2" />
                      New Project
                    </Button>
                  )}
                </>
              }
            />

            {/* Stats Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-medium text-muted-foreground">Total Projects</p>
                      <p className="text-2xl font-bold mt-1">{stats.totalProjects}</p>
                    </div>
                    <BarChart3 className="h-8 w-8 text-info" />
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-medium text-muted-foreground">Active Projects</p>
                      <p className="text-2xl font-bold mt-1">{stats.activeProjects}</p>
                    </div>
                    <TrendingUp className="h-8 w-8 text-success" />
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-medium text-muted-foreground">Completed</p>
                      <p className="text-2xl font-bold mt-1">{stats.completedProjects}</p>
                    </div>
                    <CheckCircle className="h-8 w-8 text-info" />
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-medium text-muted-foreground">Overdue Tasks</p>
                      <p className="text-2xl font-bold mt-1">{stats.overdueTasks}</p>
                    </div>
                    <AlertCircle className="h-8 w-8 text-error" />
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Main Content */}
            <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
              <TabsList>
                <TabsTrigger value="overview">Overview</TabsTrigger>
                <TabsTrigger value="projects">All Projects</TabsTrigger>
                <TabsTrigger value="tasks">Tasks</TabsTrigger>
                <TabsTrigger value="task-manager">Task Manager</TabsTrigger>
                <TabsTrigger value="reports">Reports</TabsTrigger>
              </TabsList>

              <TabsContent value="overview" className="space-y-4">
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <Card className="lg:col-span-2">
                    <CardHeader>
                      <CardTitle>Recent Projects</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2">
                        {projects.slice(0, 5).map((project) => (
                          <div key={project._id} className="flex items-center justify-between p-3 border rounded-lg hover:bg-accent transition-colors cursor-pointer group" onClick={() => router.push(`/dashboard/projects/${project._id}`)}>
                            <div className="flex-1">
                              <div className="flex items-center gap-2 mb-1">
                                <h3 className="font-semibold text-sm group-hover:text-primary transition-colors">{project.name}</h3>
                                <Badge className={getStatusColor(project.status)} variant="secondary">
                                  {project.status}
                                </Badge>
                                <Badge variant="outline" className={getPriorityColor(project.priority)}>
                                  {project.priority}
                                </Badge>
                              </div>
                              <p className="text-xs text-muted-foreground line-clamp-1">{project.description}</p>
                              <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                                <div className="flex items-center gap-1">
                                  <Calendar className="h-3 w-3" />
                                  {formatProjectEndDate(project)}
                                </div>
                                <div className="flex items-center gap-1">
                                  <Users className="h-3 w-3" />
                                  {project.team?.length || 0}
                                </div>
                                {hasBudget(project) && (
                                  <div className="flex items-center gap-1">
                                    <IndianRupee className="h-3 w-3" />
                                    {formatProjectCost(project.budget, project.budgetUnit)}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="text-right ml-4">
                              <p className="text-xs text-muted-foreground mb-1">Progress</p>
                              <p className="text-xl font-bold">{project.progress}%</p>
                              <div className="w-20 bg-muted rounded-full h-1.5 mt-1">
                                <div
                                  className={`h-1.5 rounded-full transition-all duration-300 ${progressTone(project.progress)}`}
                                  style={{ width: `${project.progress}%` }}
                                ></div>
                              </div>
                            </div>
                          </div>
                        ))}
                        {projects.length === 0 && (
                          <div className="text-center py-8">
                            <BarChart3 className="h-12 w-12 mx-auto text-muted-foreground mb-3" />
                            <p className="text-muted-foreground">No projects yet</p>
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>

                  <div className="space-y-4">
                    <RecentActivity limit={8} />

                    <Card>
                      <CardHeader className="pb-3">
                        <CardTitle className="text-sm">Quick Stats</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        <div className="flex items-center justify-between p-3 bg-info-subtle rounded-lg">
                          <div>
                            <p className="text-xs text-muted-foreground">Completion Rate</p>
                            <p className="text-2xl font-bold">
                              {stats.totalProjects > 0 ? Math.round((stats.completedProjects / stats.totalProjects) * 100) : 0}%
                            </p>
                          </div>
                          <Target className="h-8 w-8 text-info" />
                        </div>

                        <div className="flex items-center justify-between p-3 bg-success-subtle rounded-lg">
                          <div>
                            <p className="text-xs text-muted-foreground">Task Completion</p>
                            <p className="text-2xl font-bold">
                              {stats.totalTasks > 0 ? Math.round((stats.completedTasks / stats.totalTasks) * 100) : 0}%
                            </p>
                          </div>
                          <CheckCircle className="h-8 w-8 text-success" />
                        </div>

                        <div className="flex items-center justify-between p-3 bg-error-subtle rounded-lg">
                          <div>
                            <p className="text-xs text-muted-foreground">Overdue Tasks</p>
                            <p className="text-2xl font-bold">{stats.overdueTasks}</p>
                          </div>
                          <Clock className="h-8 w-8 text-error" />
                        </div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader className="pb-3">
                        <CardTitle className="text-sm">Project Status</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-2">
                        <div className="space-y-2">
                          <div className="flex justify-between text-sm">
                            <span>Active</span>
                            <span className="font-semibold">{stats.activeProjects}</span>
                          </div>
                          <div className="w-full bg-muted rounded-full h-2">
                            <div
                              className="bg-success h-2 rounded-full"
                              style={{ width: `${stats.totalProjects > 0 ? (stats.activeProjects / stats.totalProjects) * 100 : 0}%` }}
                            ></div>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="flex justify-between text-sm">
                            <span>Completed</span>
                            <span className="font-semibold">{stats.completedProjects}</span>
                          </div>
                          <div className="w-full bg-muted rounded-full h-2">
                            <div
                              className="bg-info h-2 rounded-full"
                              style={{ width: `${stats.totalProjects > 0 ? (stats.completedProjects / stats.totalProjects) * 100 : 0}%` }}
                            ></div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="projects">
                <Card>
                  <CardHeader>
                    <div className="flex flex-col gap-4">
                      <div className="flex justify-between items-center">
                        <CardTitle>All Projects ({totalProjects} total, {filteredProjects.length} filtered)</CardTitle>
                        <div className="flex gap-2">
                          <div className="flex border rounded-md">
                            <Button
                              variant={viewMode === 'grid' ? 'secondary' : 'ghost'}
                              size="sm"
                              aria-label="Grid view"
                              aria-pressed={viewMode === 'grid'}
                              onClick={() => setViewMode('grid')}
                            >
                              <Grid3x3 className="h-4 w-4" />
                            </Button>
                            <Button
                              variant={viewMode === 'list' ? 'secondary' : 'ghost'}
                              size="sm"
                              aria-label="List view"
                              aria-pressed={viewMode === 'list'}
                              onClick={() => setViewMode('list')}
                            >
                              <List className="h-4 w-4" />
                            </Button>
                          </div>
                          {hasPermission('create_project') && (
                            <Button onClick={() => router.push("/dashboard/projects/create")}>
                              <Plus className="h-4 w-4 mr-2" />
                              New Project
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-3">
                        <div className="relative flex-1 min-w-[200px]">
                          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                          <Input
                            placeholder="Search projects..."
                            aria-label="Search projects"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="pl-9"
                          />
                        </div>

                        <Select value={statusFilter} onValueChange={setStatusFilter}>
                          <SelectTrigger className="w-[150px]" aria-label="Filter by status">
                            <SelectValue placeholder="Status" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Status</SelectItem>
                            <SelectItem value="planning">Planning</SelectItem>
                            <SelectItem value="active">Active</SelectItem>
                            <SelectItem value="on-hold">On Hold</SelectItem>
                            <SelectItem value="completed">Completed</SelectItem>
                            <SelectItem value="cancelled">Cancelled</SelectItem>
                          </SelectContent>
                        </Select>

                        <Select value={priorityFilter} onValueChange={setPriorityFilter}>
                          <SelectTrigger className="w-[150px]" aria-label="Filter by priority">
                            <SelectValue placeholder="Priority" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Priority</SelectItem>
                            <SelectItem value="critical">Critical</SelectItem>
                            <SelectItem value="high">High</SelectItem>
                            <SelectItem value="medium">Medium</SelectItem>
                            <SelectItem value="low">Low</SelectItem>
                          </SelectContent>
                        </Select>

                        <Select value={partnerFilter} onValueChange={setPartnerFilter}>
                          <SelectTrigger className="w-[150px]" aria-label="Filter by partner">
                            <SelectValue placeholder="Partner" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Partners</SelectItem>
                            {partners.map((partner) => (
                              <SelectItem key={partner._id} value={partner._id}>
                                {partner.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>

                        <Select value={sortBy} onValueChange={setSortBy}>
                          <SelectTrigger className="w-[150px]" aria-label="Sort by">
                            <SelectValue placeholder="Sort by" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="name">Name</SelectItem>
                            <SelectItem value="progress">Progress</SelectItem>
                            <SelectItem value="endDate">Due Date</SelectItem>
                            <SelectItem value="priority">Priority</SelectItem>
                          </SelectContent>
                        </Select>

                        <Select value={itemsPerPage.toString()} onValueChange={(value) => { setItemsPerPage(Number(value)); setCurrentPage(1); }}>
                          <SelectTrigger className="w-[120px]" aria-label="Projects per page">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="20">20 per page</SelectItem>
                            <SelectItem value="50">50 per page</SelectItem>
                            <SelectItem value="100">100 per page</SelectItem>
                            <SelectItem value="200">200 per page</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {filteredProjects.length === 0 ? (
                      <div className="text-center py-12">
                        <BarChart3 className="h-16 w-16 mx-auto text-muted-foreground mb-4" />
                        <h3 className="text-lg font-medium mb-2">No projects found</h3>
                        <p className="text-muted-foreground mb-4">
                          {searchTerm || statusFilter !== 'all' || priorityFilter !== 'all' || partnerFilter !== 'all'
                            ? 'Try adjusting your filters'
                            : 'Create your first project to get started'}
                        </p>
                        {!searchTerm && statusFilter === 'all' && priorityFilter === 'all' && partnerFilter === 'all' && hasPermission('create_project') && (
                          <Button onClick={() => router.push("/dashboard/projects/create")}>
                            <Plus className="h-4 w-4 mr-2" />
                            Create Project
                          </Button>
                        )}
                      </div>
                    ) : viewMode === 'grid' ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {filteredProjects.map((project) => (
                          <Card key={project._id} className="group hover:shadow-lg transition-all duration-200 border-2 hover:border-primary/50">
                            <CardContent className="p-4">
                              <div className="space-y-3">
                                <div className="flex justify-between items-start">
                                  <div className="flex-1 cursor-pointer" onClick={() => router.push(`/dashboard/projects/${project._id}`)}>
                                    <h3 className="font-semibold text-base mb-1">{project.name}</h3>
                                    <p className="text-xs text-muted-foreground line-clamp-2">{project.description}</p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 flex-wrap">
                                  <Badge className={getStatusColor(project.status)}>
                                    {project.status}
                                  </Badge>
                                  <Badge variant="outline" className={getPriorityColor(project.priority)}>
                                    {project.priority}
                                  </Badge>
                                </div>

                                <div className="space-y-1.5">
                                  <div className="flex justify-between text-xs">
                                    <span className="font-medium">Progress</span>
                                    <span className="font-bold">{project.progress}%</span>
                                  </div>
                                  <div className="w-full bg-muted rounded-full h-2">
                                    <div
                                      className={`h-2 rounded-full transition-all duration-300 ${progressTone(project.progress)}`}
                                      style={{ width: `${project.progress}%` }}
                                    ></div>
                                  </div>
                                </div>

                                {hasBudget(project) && (
                                  <div className="flex items-center justify-between text-xs p-2 bg-muted rounded-md">
                                    <div className="flex items-center gap-1 text-muted-foreground">
                                      <IndianRupee className="h-4 w-4" />
                                      <span>Budget</span>
                                    </div>
                                    <span className="font-semibold">{formatProjectCost(project.budget, project.budgetUnit)}</span>
                                  </div>
                                )}

                                <div className="flex items-center justify-between text-xs text-muted-foreground pt-2 border-t">
                                  <div className="flex items-center gap-1">
                                    <Calendar className="h-4 w-4" />
                                    <span>{formatProjectEndDate(project)}</span>
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <Users className="h-4 w-4" />
                                    <span>{project.team?.length || 0} members</span>
                                  </div>
                                </div>

                                <div className="flex gap-2 pt-2">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="flex-1"
                                    onClick={() => router.push(`/dashboard/projects/${project._id}`)}
                                  >
                                    <Edit className="h-3 w-3 mr-1" />
                                    View
                                  </Button>
                                  {project.isArchived && hasPermission('archive_project') && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="flex-1"
                                      disabled={archiving === project._id}
                                      onClick={(e) => { e.stopPropagation(); handleUnarchiveProject(project._id); }}
                                    >
                                      Unarchive
                                    </Button>
                                  )}
                                  {!project.isArchived && hasPermission('archive_project') && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="flex-1"
                                      disabled={archiving === project._id}
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        const ok = await confirm({
                                          title: `Archive "${project.name}"?`,
                                          description: 'It leaves the active list. You can restore it from the archive.',
                                          confirmLabel: 'Archive',
                                        });
                                        if (ok) void archiveProject(project);
                                      }}
                                    >
                                      Archive
                                    </Button>
                                  )}
                                  {hasPermission('delete_project') && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="text-destructive hover:text-destructive"
                                      aria-label={`Delete ${project.name}`}
                                      onClick={(e) => { e.stopPropagation(); setProjectPendingDelete(project); }}
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </CardContent>
                          </Card>
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {filteredProjects.map((project) => (
                          <Card key={project._id} className="hover:shadow-md transition-shadow cursor-pointer"
                            onClick={() => router.push(`/dashboard/projects/${project._id}`)}>
                            <CardContent className="p-4">
                              <div className="flex items-center gap-4">
                                <div className="flex-1">
                                  <div className="flex items-center gap-3 mb-2">
                                    <h3 className="font-semibold text-lg">{project.name}</h3>
                                    <Badge className={getStatusColor(project.status)} variant="secondary">
                                      {project.status}
                                    </Badge>
                                    <Badge variant="outline" className={getPriorityColor(project.priority)}>
                                      {project.priority}
                                    </Badge>
                                  </div>
                                  <p className="text-sm text-muted-foreground line-clamp-1">{project.description}</p>
                                </div>

                                <div className="flex items-center gap-6">
                                  <div className="text-center">
                                    <p className="text-xs text-muted-foreground mb-1">Progress</p>
                                    <p className="text-lg font-bold">{project.progress}%</p>
                                  </div>

                                  {hasBudget(project) && (
                                    <div className="text-center">
                                      <p className="text-xs text-muted-foreground mb-1">Budget</p>
                                      <p className="text-sm font-semibold">{formatProjectCost(project.budget, project.budgetUnit)}</p>
                                    </div>
                                  )}

                                  <div className="text-center">
                                    <p className="text-xs text-muted-foreground mb-1">Team</p>
                                    <p className="text-sm font-semibold">{project.team?.length || 0}</p>
                                  </div>

                                  <div className="text-center">
                                    <p className="text-xs text-muted-foreground mb-1">Due Date</p>
                                    <p className="text-sm font-semibold">{formatProjectEndDate(project)}</p>
                                  </div>

                                  {hasPermission('delete_project') && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="text-destructive hover:text-destructive"
                                      aria-label={`Delete ${project.name}`}
                                      onClick={(e) => { e.stopPropagation(); setProjectPendingDelete(project); }}
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </CardContent>
                          </Card>
                        ))}
                      </div>
                    )}

                    {/* Pagination Controls */}
                    {totalPages > 1 && (
                      <div className="flex items-center justify-between mt-6 pt-4 border-t">
                        <div className="text-sm text-muted-foreground">
                          Showing {((currentPage - 1) * itemsPerPage) + 1} to {Math.min(currentPage * itemsPerPage, totalProjects)} of {totalProjects} projects
                        </div>
                      
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                            disabled={currentPage === 1}
                          >
                            Previous
                          </Button>
                        
                          <div className="flex items-center gap-1">
                            {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                              let pageNum;
                              if (totalPages <= 5) {
                                pageNum = i + 1;
                              } else if (currentPage <= 3) {
                                pageNum = i + 1;
                              } else if (currentPage >= totalPages - 2) {
                                pageNum = totalPages - 4 + i;
                              } else {
                                pageNum = currentPage - 2 + i;
                              }
                            
                              return (
                                <Button
                                  key={pageNum}
                                  variant={currentPage === pageNum ? "default" : "outline"}
                                  size="sm"
                                  onClick={() => setCurrentPage(pageNum)}
                                  className="w-10"
                                >
                                  {pageNum}
                                </Button>
                              );
                            })}
                          </div>
                        
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                            disabled={currentPage === totalPages}
                          >
                            Next
                          </Button>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="tasks">
                <LazyTab active={activeTab === 'tasks'}>
                  <MyTasksContent />
                </LazyTab>
              </TabsContent>

              <TabsContent value="task-manager">
                <LazyTab active={activeTab === 'task-manager'}>
                  <TaskManagerTab />
                </LazyTab>
              </TabsContent>

              <TabsContent value="reports">
                <Card>
                  <CardHeader>
                    <CardTitle>Project Reports</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-center py-8">
                      <BarChart3 className="h-16 w-16 mx-auto text-muted-foreground mb-4" />
                      <h3 className="text-lg font-medium mb-2">Project Analytics</h3>
                      <p className="text-muted-foreground mb-4">
                        View detailed reports and analytics for your projects
                      </p>
                      <Button onClick={() => router.push("/dashboard/projects/reports")}>
                        View Reports
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          </div>

          <AlertDialog
            open={projectPendingDelete !== null}
            onOpenChange={(open) => { if (!open) setProjectPendingDelete(null); }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete this project?</AlertDialogTitle>
                <AlertDialogDescription>
                  &ldquo;{projectPendingDelete?.name}&rdquo; and its files will be permanently
                  removed. A project that has tasks cannot be deleted — archive it instead.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={(e) => { e.preventDefault(); handleDeleteProject(); }}
                  disabled={deleting}
                >
                  {deleting ? 'Deleting…' : 'Delete project'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog
            open={archiveOffer !== null}
            onOpenChange={(open) => { if (!open && !archiving) setArchiveOffer(null); }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>This project cannot be deleted</AlertDialogTitle>
                <AlertDialogDescription>
                  {archiveOffer?.message}
                  {!hasPermission('archive_project') && ' Ask someone who can archive projects to do it.'}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={!!archiving}>Close</AlertDialogCancel>
                {hasPermission('archive_project') && (
                  <AlertDialogAction
                    onClick={(e) => { e.preventDefault(); if (archiveOffer) void archiveProject(archiveOffer.project); }}
                    disabled={!!archiving}
                  >
                    {archiving ? 'Archiving…' : 'Archive project'}
                  </AlertDialogAction>
                )}
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </PageShell>
      </>
    </ErrorBoundary>
  );
};

// Tasks Component
const MyTasksContent = () => {
  const { user } = useAuth();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [counts, setCounts] = useState<{ total: number; completed: number } | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // `assignedTo=me` is resolved by the server, and the counts come from its
  // stats: accepted work is archived out of the list, so counting the list
  // would always report zero completed.
  const fetchMyTasks = useCallback(async () => {
    try {
      const [page, mine] = await Promise.all([
        tasksAPI.getAllPaged({ assignedTo: 'me', limit: 100 }),
        tasksAPI.getStats({ scope: 'mine' }).catch(() => null),
      ]);
      setTasks(page.tasks);
      if (mine) setCounts({ total: mine.total, completed: mine.completed });
    } catch (error: any) {
      setTasks([]);
      showErrorToast('Error', error?.response?.data?.message || 'Failed to load your tasks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void fetchMyTasks();
  }, [user, fetchMyTasks]);

  // Only the working states are set from here. Submitting for review needs the
  // time spent (and a reason when late), which the task screen asks for.
  const updateTaskStatus = async (taskId: string, newStatus: string) => {
    setUpdatingId(taskId);
    try {
      await tasksAPI.updateStatus(taskId, newStatus);
      await fetchMyTasks();
      showSuccessToast('Updated', 'Task status updated');
    } catch (error: any) {
      showErrorToast('Error', error?.response?.data?.message || 'Failed to update task status');
    } finally {
      setUpdatingId(null);
    }
  };

  const filteredTasks = tasks.filter(task => {
    const matchesSearch = task.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      task.description.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'all' || task.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const tasksByStatus = {
    todo: filteredTasks.filter(t => t.status === 'todo'),
    'in-progress': filteredTasks.filter(t => t.status === 'in-progress'),
    review: filteredTasks.filter(t => t.status === 'review'),
    feedback: filteredTasks.filter(t => t.status === 'feedback'),
    completed: filteredTasks.filter(t => t.status === 'completed')
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'todo': return 'bg-muted text-foreground';
      case 'in-progress': return 'bg-info-subtle text-info';
      case 'review': return 'bg-warning-subtle text-warning';
      case 'feedback': return 'bg-warning-subtle text-warning';
      case 'completed': return 'bg-success-subtle text-success';
      default: return 'bg-muted text-foreground';
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'critical': return 'bg-error-subtle text-error';
      case 'high': return 'bg-warning-subtle text-warning';
      case 'medium': return 'bg-warning-subtle text-warning';
      case 'low': return 'bg-success-subtle text-success';
      default: return 'bg-muted text-foreground';
    }
  };

  if (loading) {
    return <Loading variant="spinner" size="md" text="Loading tasks..." />;
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <CardTitle>Tasks</CardTitle>
            <div className="flex gap-2">
              <Badge variant="outline">Total: {counts?.total ?? filteredTasks.length}</Badge>
              <Badge variant="secondary">Completed: {counts?.completed ?? tasksByStatus.completed.length}</Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex gap-4 mb-6">
            <div className="relative flex-1 max-w-sm">
              <Input
                placeholder="Search tasks..."
                aria-label="Search tasks"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-40" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="todo">To Do</SelectItem>
                <SelectItem value="in-progress">In Progress</SelectItem>
                <SelectItem value="review">Review</SelectItem>
                <SelectItem value="feedback">Feedback</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {Object.entries(tasksByStatus).map(([status, statusTasks]) => (
              <Card key={status}>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-medium capitalize flex items-center justify-between">
                    {status.replace('-', ' ')}
                    <Badge variant="secondary">{statusTasks.length}</Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {statusTasks.map((task) => (
                    <Card key={task._id} className="p-3 hover:shadow-md transition-shadow">
                      <div className="space-y-2">
                        <div className="flex justify-between items-start">
                          <h4 className="font-medium text-sm">{task.title}</h4>
                          <Badge className={getPriorityColor(task.priority)} variant="secondary">
                            {task.priority}
                          </Badge>
                        </div>

                        <p className="text-xs text-muted-foreground line-clamp-2">{task.description}</p>

                        {task.dueDate && (
                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <Calendar className="w-3 h-3" />
                            {formatDate(task.dueDate)}
                          </div>
                        )}

                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="font-medium">Project:</span>
                          {task.project && typeof task.project === 'object' ? task.project.name : 'General task'}
                        </div>

                        {task.status === 'todo' || task.status === 'in-progress' ? (
                          <div className="flex gap-2">
                            <Select onValueChange={(value) => updateTaskStatus(task._id, value)} value={task.status} disabled={updatingId === task._id}>
                              <SelectTrigger className="h-8 text-xs flex-1" aria-label={`Status of ${task.title}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="todo">To Do</SelectItem>
                                <SelectItem value="in-progress">In Progress</SelectItem>
                              </SelectContent>
                            </Select>
                            <Button size="sm" variant="outline" className="h-8 text-xs" asChild>
                              <Link href={`/dashboard/tasks?task=${task._id}`}>Submit</Link>
                            </Button>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            {task.status === 'completed' ? 'Accepted' : 'Waiting for review'}
                          </p>
                        )}
                      </div>
                    </Card>
                  ))}
                  {statusTasks.length === 0 && (
                    <div className="text-center text-muted-foreground text-sm py-4">
                      No tasks in this status
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default ProjectManagementDashboard;