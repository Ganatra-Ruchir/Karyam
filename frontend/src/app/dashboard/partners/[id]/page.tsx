'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Partner, PartnerProject, getPartnerById, deletePartner, getPartnerProjects } from '@/lib/api/partnersAPI';
import { useToast } from '@/hooks/use-toast';
import { useIsRoot } from '@/hooks/useIsRoot';
import { describeRequestError } from '@/lib/api/requestError';
import { ConfirmActionDialog } from '@/components/shared/ActionDialogs';
import { formatDate, formatDateTime, formatINR } from '@/lib/format';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Mail, Phone, MapPin, CreditCard, FileText, Tag, IndianRupee, ShoppingCart, Edit, Trash2, User, TrendingUp, Award, AlertCircle, Copy, Share2, Activity, RefreshCw, Briefcase, Handshake } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';

/** Tab ids for this page; named so the Tabs onValueChange needs no cast. */
type TabValue = 'overview' | 'activity' | 'projects';

const PROJECTS_PAGE_SIZE = 20;

export default function PartnerDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();
  const { toast } = useToast();
  // Partner records are readable by everyone and changed only by root (enforced server-side).
  const canEdit = useIsRoot();

  const [partner, setPartner] = useState<Partner | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabValue>('overview');
  const [projects, setProjects] = useState<PartnerProject[]>([]);
  const [projectsTotal, setProjectsTotal] = useState(0);
  const [projectsPage, setProjectsPage] = useState(1);
  const [projectsPages, setProjectsPages] = useState(1);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const fetchPartner = useCallback(async () => {
    try {
      setLoading(true);
      setPartner(await getPartnerById(id));
      setError(null);
    } catch (err) {
      setError(describeRequestError(err, 'Failed to load partner details'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  const fetchPartnerProjects = useCallback(async (page: number) => {
    try {
      setProjectsLoading(true);
      setProjectsError(null);
      const response = await getPartnerProjects(id, { page, limit: PROJECTS_PAGE_SIZE });
      setProjects(response.data);
      setProjectsTotal(response.pagination.total);
      setProjectsPage(response.pagination.page);
      setProjectsPages(response.pagination.pages);
    } catch (err) {
      setProjectsError(describeRequestError(err, 'Projects could not be loaded'));
    } finally {
      setProjectsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (!id) return;
    void fetchPartner();
    void fetchPartnerProjects(1);
  }, [id, fetchPartner, fetchPartnerProjects]);

  const handleDelete = async () => {
    try {
      await deletePartner(id);
      toast({ title: 'Partner deleted' });
      router.push('/dashboard/partners');
      return true;
    } catch (err) {
      toast({ title: 'Could not delete partner', description: describeRequestError(err, 'Try again.'), variant: 'destructive' });
      return true;
    }
  };

  const copyEmail = async (email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      toast({ title: 'Email copied' });
    } catch {
      toast({ title: 'Could not copy to the clipboard', variant: 'destructive' });
    }
  };

  const share = async (p: Partner) => {
    if (!navigator.share) {
      await copyEmail(p.email);
      return;
    }
    try {
      await navigator.share({ title: p.name, text: `${p.name} - ${p.email}` });
    } catch (err) {
      // Dismissing the share sheet rejects with AbortError; that is not a failure.
      if ((err as Error)?.name !== 'AbortError') toast({ title: 'Sharing failed', variant: 'destructive' });
    }
  };

  if (loading) {
    return <PageShell><div className="flex justify-center items-center h-[60vh]"><RefreshCw className="h-8 w-8 animate-spin text-primary" aria-label="Loading partner" /></div></PageShell>;
  }

  if (error || !partner) {
    return (
      <PageShell>
        <Card className="border-destructive">
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <AlertCircle className="h-5 w-5 text-destructive" />
              <p className="text-destructive font-medium">{error || 'Partner not found'}</p>
            </div>
          </CardContent>
        </Card>
      </PageShell>
    );
  }

  return (<>
    <PageShell>
    <div className="space-y-6">
      <PageHeader
        title={partner.name}
        icon={Handshake}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" asChild>
              <a href={`mailto:${partner.email}`}><Mail className="h-4 w-4 mr-2" /> Email</a>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href={`tel:${partner.phone}`}><Phone className="h-4 w-4 mr-2" /> Call</a>
            </Button>
            <Button size="sm" variant="outline" onClick={() => void copyEmail(partner.email)}>
              <Copy className="h-4 w-4 mr-2" /> Copy email
            </Button>
            <Button size="sm" variant="outline" onClick={() => void share(partner)}>
              <Share2 className="h-4 w-4 mr-2" /> Share
            </Button>
            {canEdit && (
              <>
                <Button size="sm" onClick={() => router.push(`/dashboard/partners/${id}/edit`)}>
                  <Edit className="h-4 w-4 mr-2" /> Edit
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setConfirmDelete(true)}>
                  <Trash2 className="h-4 w-4 mr-2" /> Delete
                </Button>
              </>
            )}
          </div>
        }
      />

      <div className="flex items-center gap-2">
        <Badge variant={partner.active ? 'default' : 'destructive'}>
          {partner.active ? 'Active' : 'Inactive'}
        </Badge>
        <Badge variant="outline" className="capitalize">{partner.partnerType}</Badge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-l-4 border-l-info shadow-sm">
          <CardContent className="p-6">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-sm text-muted-foreground">Total Orders</p>
                <p className="text-3xl font-bold mt-1">{partner.totalOrders || 0}</p>
              </div>
              <div className="bg-info-subtle p-3 rounded-lg">
                <ShoppingCart className="h-6 w-6 text-info" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-l-4 border-l-success shadow-sm">
          <CardContent className="p-6">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-sm text-muted-foreground">Total Spent</p>
                <p className="text-3xl font-bold mt-1">{formatINR(partner.totalSpent ?? 0)}</p>
                <p className="text-xs text-muted-foreground mt-2">Lifetime value</p>
              </div>
              <div className="bg-success-subtle p-3 rounded-lg">
                <IndianRupee className="h-6 w-6 text-success" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-l-4 border-l-primary shadow-sm">
          <CardContent className="p-6">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-sm text-muted-foreground">Credit Limit</p>
                <p className="text-3xl font-bold mt-1">{formatINR(partner.creditLimit ?? 0)}</p>
                <p className="text-xs text-muted-foreground mt-2">{formatINR(Math.max(0, (partner.creditLimit || 0) - (partner.totalSpent || 0)))} available</p>
              </div>
              <div className="bg-primary/10 p-3 rounded-lg">
                <CreditCard className="h-6 w-6 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-l-4 border-l-warning shadow-sm">
          <CardContent className="p-6">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-sm text-muted-foreground">Linked Projects</p>
                <p className="text-3xl font-bold mt-1">{projectsTotal}</p>
                <p className="text-xs text-muted-foreground mt-2">Lead or collaborating</p>
              </div>
              <div className="bg-warning-subtle p-3 rounded-lg">
                <Briefcase className="h-6 w-6 text-warning" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as TabValue)} className="w-full">
        <TabsList className="grid w-full grid-cols-3 bg-muted/50">
          <TabsTrigger value="overview" className="data-[state=active]:bg-background"><User className="h-4 w-4 mr-2" />Overview</TabsTrigger>
          <TabsTrigger value="projects" className="data-[state=active]:bg-background"><Briefcase className="h-4 w-4 mr-2" />Projects ({projectsTotal})</TabsTrigger>
          <TabsTrigger value="activity" className="data-[state=active]:bg-background"><Activity className="h-4 w-4 mr-2" />Activity</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 space-y-4">
              <Card className="shadow-sm">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2"><User className="h-5 w-5 text-primary" />Contact Information</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
                      <Mail className="text-info h-4 w-4 mt-1" />
                      <div><p className="text-xs text-muted-foreground font-medium">Email</p><p className="text-sm font-medium break-all">{partner.email}</p></div>
                    </div>
                    <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
                      <Phone className="text-success h-4 w-4 mt-1" />
                      <div><p className="text-xs text-muted-foreground font-medium">Phone</p><p className="text-sm font-medium">{partner.phone}</p></div>
                    </div>
                    {partner.contactPerson && (
                      <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
                        <User className="text-primary h-4 w-4 mt-1" />
                        <div><p className="text-xs text-muted-foreground font-medium">Contact Person</p><p className="text-sm font-medium">{partner.contactPerson}</p></div>
                      </div>
                    )}
                    {partner.designation && (
                      <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
                        <Briefcase className="text-primary h-4 w-4 mt-1" />
                        <div><p className="text-xs text-muted-foreground font-medium">Designation</p><p className="text-sm font-medium">{partner.designation}</p></div>
                      </div>
                    )}
                    {partner.gstNumber && (
                      <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
                        <FileText className="text-warning h-4 w-4 mt-1" />
                        <div><p className="text-xs text-muted-foreground font-medium">GST Number</p><p className="text-sm font-medium">{partner.gstNumber}</p></div>
                      </div>
                    )}
                    {partner.panNumber && (
                      <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
                        <FileText className="text-warning h-4 w-4 mt-1" />
                        <div><p className="text-xs text-muted-foreground font-medium">PAN</p><p className="text-sm font-medium">{partner.panNumber}</p></div>
                      </div>
                    )}
                    {partner.taxId && (
                      <div className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg">
                        <FileText className="text-warning h-4 w-4 mt-1" />
                        <div><p className="text-xs text-muted-foreground font-medium">Tax ID</p><p className="text-sm font-medium">{partner.taxId}</p></div>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
              <Card className="shadow-sm">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2"><MapPin className="h-5 w-5 text-error" />Address</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="bg-muted p-4 rounded-lg">
                    <p className="font-medium">{partner.address.street}</p>
                    <p className="text-sm text-muted-foreground mt-1">{partner.address.city}, {partner.address.state} {partner.address.zipCode}</p>
                    <p className="text-sm text-muted-foreground">{partner.address.country}</p>
                  </div>
                </CardContent>
              </Card>
              {partner.notes && (
                <Card className="shadow-sm">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2"><FileText className="h-5 w-5" />Notes</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="bg-warning-subtle border-l-4 border-warning p-4 rounded">
                      <p className="text-sm whitespace-pre-wrap">{partner.notes}</p>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
            <div className="space-y-4">
              <Card className="shadow-sm">
                <CardHeader>
                  <CardTitle>Business Details</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex items-center justify-between py-2 border-b border-border">
                    <span className="text-sm text-muted-foreground">Partner Type</span>
                    <Badge variant="outline" className="capitalize">{partner.partnerType}</Badge>
                  </div>
                  <div className="flex items-center justify-between py-2 border-b border-border">
                    <span className="text-sm text-muted-foreground">Category</span>
                    <Badge variant="outline" className="capitalize">{partner.category?.replace(/_/g, ' ')}</Badge>
                  </div>
                  <div className="flex items-center justify-between py-2 border-b border-border">
                    <span className="text-sm text-muted-foreground">Status</span>
                    <Badge variant={partner.active ? 'default' : 'destructive'}>{partner.active ? 'Active' : 'Inactive'}</Badge>
                  </div>
                  {partner.creditStatus && (
                    <div className="flex items-center justify-between py-2 border-b border-border">
                      <span className="text-sm text-muted-foreground">Credit Status</span>
                      <Badge variant={partner.creditStatus === 'good' ? 'default' : partner.creditStatus === 'review' ? 'secondary' : 'destructive'} className="capitalize">{partner.creditStatus}</Badge>
                    </div>
                  )}
                  {partner.lastPurchaseDate && (
                    <div className="flex items-center justify-between py-2">
                      <span className="text-sm text-muted-foreground">Last Purchase</span>
                      <span className="text-sm font-semibold">{formatDate(partner.lastPurchaseDate)}</span>
                    </div>
                  )}
                </CardContent>
              </Card>
              <Card className="shadow-sm">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2"><TrendingUp className="h-5 w-5 text-success" />Quick Stats</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex items-center justify-between p-3 bg-muted/50 rounded-lg">
                    <span className="text-sm">Avg Order Value</span>
                    <span className="text-sm font-bold">{formatINR(partner.totalOrders && partner.totalSpent ? Math.round(partner.totalSpent / partner.totalOrders) : 0)}</span>
                  </div>
                  <div className="flex items-center justify-between p-3 bg-muted/50 rounded-lg">
                    <span className="text-sm">Credit Used</span>
                    <span className="text-sm font-bold">{partner.creditLimit ? Math.round((partner.totalSpent || 0) / partner.creditLimit * 100) : 0}%</span>
                  </div>
                  <div className="flex items-center justify-between p-3 bg-muted/50 rounded-lg">
                    <span className="text-sm">Partner Since</span>
                    <span className="text-sm font-bold">{formatDate(partner.createdAt, 'monthYear')}</span>
                  </div>
                </CardContent>
              </Card>
              {partner.tags && partner.tags.length > 0 && (
                <Card className="shadow-sm">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2"><Tag className="h-5 w-5 text-primary" />Tags</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="flex flex-wrap gap-2">
                      {partner.tags.map((tag) => (
                        <Badge key={tag} variant="secondary">{tag}</Badge>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="projects" className="space-y-4">
          <Card className="shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2"><Briefcase className="h-5 w-5 text-primary" />Associated Projects</CardTitle>
              <Button variant="ghost" size="sm" aria-label="Refresh projects" onClick={() => void fetchPartnerProjects(projectsPage)} disabled={projectsLoading}>
                <RefreshCw className={`h-4 w-4 ${projectsLoading ? 'animate-spin' : ''}`} />
              </Button>
            </CardHeader>
            <CardContent>
              {projectsError ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive p-4">
                  <p className="text-sm text-destructive">{projectsError}</p>
                  <Button size="sm" variant="outline" onClick={() => void fetchPartnerProjects(projectsPage)}>Try again</Button>
                </div>
              ) : projectsLoading && projects.length === 0 ? (
                <div className="flex justify-center items-center py-8">
                  <RefreshCw className="h-6 w-6 animate-spin text-primary" />
                </div>
              ) : projects.length > 0 ? (
                <div className="space-y-3">
                  {projects.map((project) => (
                    <button
                      type="button"
                      key={project._id}
                      className="w-full text-left flex items-start gap-4 p-4 bg-muted/50 rounded-lg border border-border hover:bg-muted transition-colors"
                      onClick={() => router.push(`/dashboard/projects/${project._id}`)}
                    >
                      <div className="w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center flex-shrink-0">
                        <Briefcase className="h-6 w-6 text-primary" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <h4 className="font-semibold text-foreground">{project.name}</h4>
                          <div className="flex flex-wrap gap-1">
                            {project.isArchived && <Badge variant="outline">Archived</Badge>}
                            <Badge variant="outline">{project.role === 'lead' ? 'Lead partner' : 'Collaborating'}</Badge>
                            <Badge variant={project.status === 'completed' ? 'default' : project.status === 'active' ? 'secondary' : 'outline'} className="capitalize">
                              {project.status}
                            </Badge>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-muted-foreground">
                          <span>{formatDate(project.startDate)} – {project.endDate ? formatDate(project.endDate) : 'Ongoing'}</span>
                          {project.manager && <span>Manager: {project.manager}</span>}
                          {project.priority && <span className="capitalize">Priority: {project.priority}</span>}
                        </div>
                      </div>
                    </button>
                  ))}
                  {projectsPages > 1 && (
                    <div className="flex items-center justify-between pt-2">
                      <p className="text-xs text-muted-foreground">
                        Page {projectsPage} of {projectsPages} · {projectsTotal} projects
                      </p>
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" disabled={projectsLoading || projectsPage <= 1}
                          onClick={() => void fetchPartnerProjects(projectsPage - 1)}>Previous</Button>
                        <Button size="sm" variant="outline" disabled={projectsLoading || projectsPage >= projectsPages}
                          onClick={() => void fetchPartnerProjects(projectsPage + 1)}>Next</Button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-center py-12">
                  <Briefcase className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
                  <p className="text-muted-foreground font-medium">No projects found</p>
                  <p className="text-sm text-muted-foreground mt-2">This partner is not associated with any projects yet</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="activity" className="space-y-4">
          <Card className="shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Activity className="h-5 w-5 text-primary" />Recent Activity</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-4 p-4 bg-info-subtle rounded-lg border-l-4 border-info">
                <ShoppingCart className="h-5 w-5 text-info flex-shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="font-semibold">Partner Created</p>
                  <p className="text-sm text-muted-foreground mt-1">{formatDateTime(partner.createdAt)}</p>
                </div>
              </div>
              {partner.updatedAt && partner.updatedAt !== partner.createdAt && (
                <div className="flex gap-4 p-4 bg-muted/50 rounded-lg border-l-4 border-border">
                  <Edit className="h-5 w-5 text-muted-foreground flex-shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="font-semibold">Last Updated</p>
                    <p className="text-sm text-muted-foreground mt-1">{formatDateTime(partner.updatedAt)}</p>
                  </div>
                </div>
              )}
              {partner.lastPurchaseDate && (
                <div className="flex gap-4 p-4 bg-success-subtle rounded-lg border-l-4 border-success">
                  <IndianRupee className="h-5 w-5 text-success flex-shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="font-semibold">Last Purchase</p>
                    <p className="text-sm text-muted-foreground mt-1">{formatDate(partner.lastPurchaseDate)}</p>
                  </div>
                </div>
              )}
              {(partner.loyaltyPoints ?? 0) > 0 && (
                <div className="flex gap-4 p-4 bg-warning-subtle rounded-lg border-l-4 border-warning">
                  <Award className="h-5 w-5 text-warning flex-shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="font-semibold">Loyalty Points</p>
                    <p className="text-sm text-muted-foreground mt-1">{partner.loyaltyPoints} points</p>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
    </PageShell>

    <ConfirmActionDialog
      open={confirmDelete}
      onOpenChange={setConfirmDelete}
      title={`Delete ${partner.name}?`}
      description="This cannot be undone. A partner linked to projects cannot be deleted — deactivate it instead."
      confirmLabel="Delete"
      destructive
      onConfirm={handleDelete}
    />
    </>
  );
}
