//path: frontend/src/app/dashboard/projects/create/page.tsx

"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissions } from "@/contexts/PermissionContext";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { format } from "date-fns";
import { CalendarIcon, ArrowLeft, Save, FolderPlus } from "lucide-react";
import { createProject, type Project, type ProjectWriteInput } from "@/lib/api/projectsAPI";
import { getAllTeamMembers } from "@/lib/api/unified";
import { getAllPartners } from "@/lib/api/partnersAPI";
import { toast } from "@/components/ui/use-toast";
import { getErrorMessage } from "@/lib/errorHandler";

interface TeamMember {
  _id: string;
  firstName: string;
  lastName: string;
}

interface Partner {
  _id: string;
  name: string;
  email: string;
  partnerType: string;
}

const CreateProjectPage = () => {
  const { isAuthenticated } = useAuth();
  const { hasPermission } = usePermissions();
  // Budgets are finance data: the server only accepts them from this grant.
  const canSeeFinance = hasPermission('view_project_finance');
  const router = useRouter();
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [loading, setLoading] = useState(false);
  const [teamSearch, setTeamSearch] = useState("");
  const [partnerSearch, setPartnerSearch] = useState("");

  const filteredTeamMembers = teamMembers.filter(emp => 
    `${emp.firstName} ${emp.lastName}`.toLowerCase().includes(teamSearch.toLowerCase())
  );

  const filteredPartners = partners.filter(partner => 
    partner.name.toLowerCase().includes(partnerSearch.toLowerCase())
  );

  const [projectForm, setProjectForm] = useState({
    name: "",
    description: "",
    status: "planning" as Project["status"],
    priority: "medium" as Project["priority"],
    startDate: undefined as Date | undefined,
    endDate: undefined as Date | undefined,
    isOngoing: false,
    budget: 0,
    manager: "",
    team: [] as string[],
    partner: "",
    collaboratingPartners: [] as string[],
    tags: [] as string[]
  });

  useEffect(() => {
    if (isAuthenticated) {
      fetchTeamMembers();
      fetchPartners();
    }
  }, [isAuthenticated]);

  const fetchTeamMembers = async () => {
    try {
      const data = await getAllTeamMembers();
      setTeamMembers(data);
    } catch (error) {
      toast({ title: "Could not load team members", description: getErrorMessage(error, "The manager and team pickers are empty."), variant: "destructive" });
    }
  };

  const fetchPartners = async () => {
    try {
      const response = await getAllPartners();
      setPartners(response.data || []);
    } catch (error) {
      toast({ title: "Could not load partners", description: getErrorMessage(error, "The partner pickers are empty."), variant: "destructive" });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!projectForm.name || !projectForm.description || !projectForm.manager) {
      toast({
        title: "Validation Error",
        description: "Please fill in all required fields",
        variant: "destructive",
      });
      return;
    }

    if (!projectForm.startDate) {
      toast({
        title: "Validation Error",
        description: "Please select a start date",
        variant: "destructive",
      });
      return;
    }

    // An end date is only optional when the project is explicitly ongoing.
    if (!projectForm.isOngoing && !projectForm.endDate) {
      toast({
        title: "Validation Error",
        description: "Please select an end date, or mark the project as ongoing",
        variant: "destructive",
      });
      return;
    }

    try {
      setLoading(true);
      const projectData: ProjectWriteInput = {
        ...projectForm,
        startDate: projectForm.startDate.toISOString(),
        endDate: projectForm.isOngoing || !projectForm.endDate
          ? undefined
          : projectForm.endDate.toISOString(),
      };

      // Remove invalid ObjectId fields before sending
      if (!projectData.partner || projectData.partner === 'none') delete projectData.partner;
      if (!canSeeFinance) delete projectData.budget;
      if (!projectData.endDate) delete projectData.endDate;

      const newProject = await createProject(projectData);

      toast({
        title: "Success",
        description: "Project created successfully",
      });

      router.push(`/dashboard/projects/${newProject._id}`);
    } catch (error: any) {
      // Surface the server's reason — a bare "failed" leaves the user with no
      // way to tell a missing end date from a permissions problem.
      toast({
        title: "Error",
        description: error?.response?.data?.message || "Failed to create project",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleTeamMemberToggle = (teamMemberId: string) => {
    setProjectForm(prev => ({
      ...prev,
      team: prev.team.includes(teamMemberId)
        ? prev.team.filter(id => id !== teamMemberId)
        : [...prev.team, teamMemberId]
    }));
  };

  const handleCollaboratingPartnerToggle = (partnerId: string) => {
    setProjectForm(prev => ({
      ...prev,
      collaboratingPartners: prev.collaboratingPartners.includes(partnerId)
        ? prev.collaboratingPartners.filter(id => id !== partnerId)
        : [...prev.collaboratingPartners, partnerId]
    }));
  };

  if (!isAuthenticated) {
    return (
      <>
        <PageShell>
          <div className="flex h-[60vh] items-center justify-center">
            <Card>
              <CardContent className="pt-6 text-center">
                <h2 className="text-xl font-semibold mb-2">Access Required</h2>
                <p className="text-muted-foreground mb-4">Please log in to create projects</p>
                <Button onClick={() => router.push("/login")}>Login</Button>
              </CardContent>
            </Card>
          </div>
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
            title="Create New Project"
            description="Set up a new project with team members (Users) and timeline"
            icon={FolderPlus}
            breadcrumb={
              <Button
                variant="outline"
                size="sm"
                onClick={() => router.push("/dashboard/projects")}
              >
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back to Projects
              </Button>
            }
          />

          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Basic Information */}
              <Card>
                <CardHeader>
                  <CardTitle>Basic Information</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label htmlFor="name">Project Name *</Label>
                    <Input
                      id="name"
                      value={projectForm.name}
                      onChange={(e) => setProjectForm({ ...projectForm, name: e.target.value })}
                      placeholder="Enter project name"
                      required
                    />
                  </div>

                  <div>
                    <Label htmlFor="description">Description *</Label>
                    <Textarea
                      id="description"
                      value={projectForm.description}
                      onChange={(e) => setProjectForm({ ...projectForm, description: e.target.value })}
                      placeholder="Describe the project goals and objectives"
                      rows={4}
                      required
                    />
                  </div>

                  <div>
                    <Label htmlFor="partner">Partner</Label>
                    <Select
                      value={projectForm.partner}
                      onValueChange={(value) => setProjectForm({ ...projectForm, partner: value })}
                    >
                      <SelectTrigger id="partner">
                        <SelectValue placeholder="Select partner (optional)" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No Partner</SelectItem>
                        {partners.map((partner) => (
                          <SelectItem key={partner._id} value={partner._id}>
                            {partner.name} ({partner.partnerType})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="status">Status</Label>
                      <Select
                        value={projectForm.status}
                        onValueChange={(value) => setProjectForm({ ...projectForm, status: value as Project["status"] })}
                      >
                        <SelectTrigger id="status">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="planning">Planning</SelectItem>
                          <SelectItem value="active">Active</SelectItem>
                          <SelectItem value="on-hold">On Hold</SelectItem>
                          <SelectItem value="completed">Completed</SelectItem>
                          <SelectItem value="cancelled">Cancelled</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div>
                      <Label htmlFor="priority">Priority</Label>
                      <Select
                        value={projectForm.priority}
                        onValueChange={(value) => setProjectForm({ ...projectForm, priority: value as Project["priority"] })}
                      >
                        <SelectTrigger id="priority">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="low">Low</SelectItem>
                          <SelectItem value="medium">Medium</SelectItem>
                          <SelectItem value="high">High</SelectItem>
                          <SelectItem value="critical">Critical</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Timeline & Budget */}
              <Card>
                <CardHeader>
                  <CardTitle>Timeline & Budget</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label htmlFor="startDate">Start Date *</Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button id="startDate" variant="outline" className="w-full justify-start text-left font-normal">
                          <CalendarIcon className="mr-2 h-4 w-4" />
                          {projectForm.startDate ? format(projectForm.startDate, "PPP") : "Pick start date"}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0">
                        <Calendar
                          mode="single"
                          selected={projectForm.startDate}
                          onSelect={(date) => setProjectForm({ ...projectForm, startDate: date })}
                          initialFocus
                        />
                      </PopoverContent>
                    </Popover>
                  </div>

                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="isOngoing"
                      checked={projectForm.isOngoing}
                      onCheckedChange={(checked) =>
                        setProjectForm({
                          ...projectForm,
                          isOngoing: checked === true,
                          // Marking a project ongoing is a statement that it has no
                          // committed end date, so any date already picked is dropped.
                          endDate: checked === true ? undefined : projectForm.endDate,
                        })
                      }
                    />
                    <Label htmlFor="isOngoing" className="cursor-pointer font-normal">
                      Ongoing project (no fixed end date)
                    </Label>
                  </div>

                  <div>
                    <Label htmlFor="endDate">End Date {projectForm.isOngoing ? "" : "*"}</Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          id="endDate"
                          variant="outline"
                          className="w-full justify-start text-left font-normal"
                          disabled={projectForm.isOngoing}
                        >
                          <CalendarIcon className="mr-2 h-4 w-4" />
                          {projectForm.isOngoing
                            ? "Ongoing"
                            : projectForm.endDate
                              ? format(projectForm.endDate, "PPP")
                              : "Pick end date"}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0">
                        <Calendar
                          mode="single"
                          selected={projectForm.endDate}
                          onSelect={(date) => setProjectForm({ ...projectForm, endDate: date })}
                          disabled={(date) => (projectForm.startDate ? date < projectForm.startDate : false)}
                          initialFocus
                        />
                      </PopoverContent>
                    </Popover>
                  </div>

                  {canSeeFinance && (
                    <div>
                      <Label htmlFor="budget">Budget (₹)</Label>
                      <Input
                        id="budget"
                        type="number"
                        value={projectForm.budget}
                        onChange={(e) => setProjectForm({ ...projectForm, budget: parseFloat(e.target.value) || 0 })}
                        placeholder="0"
                        min="0"
                        step="0.01"
                      />
                    </div>
                  )}

                  <div>
                    <Label htmlFor="manager">Project Manager *</Label>
                    <Select
                      value={projectForm.manager}
                      onValueChange={(value) => setProjectForm({ ...projectForm, manager: value })}
                    >
                      <SelectTrigger id="manager">
                        <SelectValue placeholder="Select a project manager" />
                      </SelectTrigger>
                      <SelectContent>
                        {teamMembers.map((teamMember) => (
                          <SelectItem key={teamMember._id} value={teamMember._id}>
                            {teamMember.firstName} {teamMember.lastName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Team Members */}
            <Card>
              <CardHeader>
                <CardTitle>Team Members (Users)</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="mb-4">
                  <Input
                    placeholder="Search team members by name..."
                    aria-label="Search team members"
                    value={teamSearch}
                    onChange={(e) => setTeamSearch(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 max-h-96 overflow-y-auto">
                  {filteredTeamMembers.map((teamMember) => (
                    <div
                      key={teamMember._id}
                      className={`p-4 border rounded-lg cursor-pointer transition-colors ${
                        projectForm.team.includes(teamMember._id)
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                          : 'border-border hover:border-border'
                      }`}
                      onClick={() => handleTeamMemberToggle(teamMember._id)}
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 bg-muted rounded-full flex items-center justify-center">
                          <span className="text-sm font-medium">
                            {teamMember.firstName[0]}{teamMember.lastName[0]}
                          </span>
                        </div>
                        <div>
                          <p className="font-medium">{teamMember.firstName} {teamMember.lastName}</p>
                          <p className="text-sm text-muted-foreground">User</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                {projectForm.team.length > 0 && (
                  <p className="text-sm text-muted-foreground mt-4">
                    {projectForm.team.length} User(s) selected
                  </p>
                )}
              </CardContent>
            </Card>

            {/* Collaborating Partners */}
            <Card>
              <CardHeader>
                <CardTitle>Collaborating Partners</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="mb-4">
                  <Input
                    placeholder="Search partners by name..."
                    aria-label="Search partners"
                    value={partnerSearch}
                    onChange={(e) => setPartnerSearch(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 max-h-96 overflow-y-auto">
                  {filteredPartners.map((partner) => (
                    <div
                      key={partner._id}
                      className={`p-4 border rounded-lg cursor-pointer transition-colors ${
                        projectForm.collaboratingPartners.includes(partner._id)
                          ? 'border-green-500 bg-green-50 dark:bg-green-900/20'
                          : 'border-border hover:border-border'
                      }`}
                      onClick={() => handleCollaboratingPartnerToggle(partner._id)}
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 bg-muted rounded-full flex items-center justify-center">
                          <span className="text-sm font-medium">
                            {partner.name[0]}
                          </span>
                        </div>
                        <div>
                          <p className="font-medium">{partner.name}</p>
                          <p className="text-sm text-muted-foreground capitalize">{partner.partnerType}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                {filteredPartners.length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-4">
                    No partners found
                  </p>
                )}
                {projectForm.collaboratingPartners.length > 0 && (
                  <p className="text-sm text-muted-foreground mt-4">
                    {projectForm.collaboratingPartners.length} partner(s) selected
                  </p>
                )}
              </CardContent>
            </Card>

            {/* Submit Button */}
            <div className="flex justify-end gap-4">
              <Button 
                type="button" 
                variant="outline" 
                onClick={() => router.push("/dashboard/projects")}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={loading}>
                <Save className="h-4 w-4 mr-2" />
                {loading ? "Creating..." : "Create Project"}
              </Button>
            </div>
          </form>
        </div>
      </PageShell>
    </>
  );
};

export default CreateProjectPage;