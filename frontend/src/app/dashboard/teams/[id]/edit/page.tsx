"use client";

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Save, UserRound } from 'lucide-react';
import Link from 'next/link';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import SkeletonLoader from '@/components/shared/SkeletonLoader';
import teamMemberAPI from '@/lib/api/teamMembersAPI';
import { SubmitButton } from '@/components/ui/submit-button';
import { useHasPermission } from '@/components/PermissionGuard';
import PlacementFields, {
  EMPTY_PLACEMENT,
  initialDepartmentValue,
  linksError,
  placementPayload,
  usePlacementOptions,
  type PlacementValue,
} from '@/components/team-members/PlacementFields';
import { describeRequestError } from '@/lib/api/requestError';
import { toDateInputValue, todayInputValue } from '@/lib/format';

interface StoredPlacement {
  departmentId?: string | null;
  department?: string | null;
  locationId?: string | null;
  manager?: string | { _id: string } | null;
}

const idOf = (v: StoredPlacement['manager']): string | null =>
  !v ? null : typeof v === 'string' ? v : v._id;
import { AuthedImage } from '@/components/ui/authed-image';
import { toast } from '@/components/ui/use-toast';

export default function EditTeamMemberPage() {
  const router = useRouter();
  const params = useParams();
  const teamMemberId = params?.id as string;

  const [loading, setLoading] = useState(false);
  const [fetchLoading, setFetchLoading] = useState(true);
  // Pay and the login email are separate decisions from maintaining the record.
  const canEditSalary = useHasPermission('update_salary');
  const canChangeEmail = useHasPermission('update_user');
  const { departments, locations, loaded: optionsLoaded } = usePlacementOptions();
  const [stored, setStored] = useState<StoredPlacement | null>(null);
  const [placement, setPlacement] = useState<PlacementValue>(EMPTY_PLACEMENT);
  const [placementReady, setPlacementReady] = useState(false);
  const [original, setOriginal] = useState({ email: '', salary: '', status: 'active' });
  // Photo lives outside formData: it is uploaded to its own endpoint the moment
  // it is chosen, not saved with the rest of the form.
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [formData, setFormData] = useState({
    firstName: '', lastName: '', email: '', phone: '', position: '',
    salary: '', hireDate: '', status: 'active',
    gender: '', maritalStatus: '', dateOfBirth: '', bloodGroup: '',
    address: { street: '', city: '', state: '', zipCode: '', country: '' },
    emergencyContact: { name: '', relationship: '', phone: '' },
    skills: [] as Array<{ name: string; proficiency: string }>,
    socialProfiles: { linkedin: '', instagram: '', twitter: '', portfolio: '' }
  });

  // The department shown depends on both the record and the organisation's
  // departments, so it is set once both have arrived.
  useEffect(() => {
    if (!stored || !optionsLoaded || placementReady) return;
    setPlacement({
      department: initialDepartmentValue(stored, departments),
      locationId: stored.locationId ? String(stored.locationId) : '',
      manager: idOf(stored.manager),
    });
    setPlacementReady(true);
  }, [stored, optionsLoaded, placementReady, departments]);

  const fetchTeamMember = useCallback(async () => {
    try {
      setFetchLoading(true);
      const teamMember = await teamMemberAPI.getById(teamMemberId);

      // Kept as the raw stored path: /api/avatars/<id> is protect-gated, so it has
      // to be fetched with the bearer token rather than handed to a plain <img>.
      setAvatarUrl(teamMember.avatarUrl || null);

      setFormData({
        firstName: teamMember.firstName || '',
        lastName: teamMember.lastName || '',
        email: teamMember.email || '',
        phone: teamMember.phone || '',
        position: teamMember.position || '',
        // Absent unless the viewer holds view_salaries.
        salary: teamMember.salary?.toString() || '',
        hireDate: teamMember.hireDate ? toDateInputValue(teamMember.hireDate) : '',
        status: teamMember.status || 'active',
        gender: teamMember.gender || '',
        maritalStatus: teamMember.maritalStatus || '',
        dateOfBirth: teamMember.dateOfBirth ? toDateInputValue(teamMember.dateOfBirth) : '',
        bloodGroup: teamMember.bloodGroup || '',
        address: {
          street: teamMember.address?.street || '',
          city: teamMember.address?.city || '',
          state: teamMember.address?.state || '',
          zipCode: teamMember.address?.zipCode || '',
          country: teamMember.address?.country || ''
        },
        emergencyContact: {
          name: teamMember.emergencyContact?.name || '',
          relationship: teamMember.emergencyContact?.relationship || '',
          phone: teamMember.emergencyContact?.phone || ''
        },
        skills: teamMember.skills || [],
        socialProfiles: {
          linkedin: teamMember.socialProfiles?.linkedin || '',
          instagram: teamMember.socialProfiles?.instagram || '',
          twitter: teamMember.socialProfiles?.twitter || '',
          portfolio: teamMember.socialProfiles?.portfolio || ''
        }
      });
      setOriginal({
        email: teamMember.email || '',
        salary: teamMember.salary?.toString() || '',
        status: teamMember.status || 'active',
      });
      setStored({
        departmentId: teamMember.departmentId,
        department: teamMember.department,
        locationId: teamMember.locationId,
        manager: teamMember.manager,
      });
    } catch (error) {
      toast({
        title: "Could not load the team member",
        description: describeRequestError(error, "Failed to fetch team member details"),
        variant: "destructive",
      });
    } finally {
      setFetchLoading(false);
    }
  }, [teamMemberId]);

  useEffect(() => {
    if (teamMemberId) fetchTeamMember();
  }, [teamMemberId, fetchTeamMember]);

  if (!teamMemberId) {
    return (
      <PageShell>
        <h1 className="text-2xl font-bold text-error">Invalid Team Member ID</h1>
      </PageShell>
    );
  }

  const handlePhotoUpload = async (file: File) => {
    setUploadingPhoto(true);
    try {
      const result = await teamMemberAPI.uploadAvatar(teamMemberId, file);
      // A re-upload stores a new GridFS id, so the changed src is what makes the
      // image refetch instead of redisplaying the previous photo.
      setAvatarUrl(result?.avatarUrl || null);
      toast({ title: "Photo updated" });
    } catch (error) {
      toast({
        title: "Could not upload the photo",
        description: describeRequestError(error, "Failed to upload photo"),
        variant: "destructive",
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleInputChange = (field: string, value: string) => {
    if (field.includes('.')) {
      const [parent, child] = field.split('.');
      setFormData(prev => ({
        ...prev,
        [parent]: {
          ...(prev[parent as keyof typeof prev] as Record<string, unknown>),
          [child]: value
        }
      }));
    } else {
      setFormData(prev => ({ ...prev, [field]: value }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!placement.department && !(stored?.department && departments.length > 0)) {
      toast({
        title: "Department required",
        description: "Select the team member's department before saving.",
        variant: "destructive",
      });
      return;
    }
    const linkError = linksError(formData.socialProfiles);
    if (linkError) {
      toast({ title: "Check the profile links", description: linkError, variant: "destructive" });
      return;
    }

    setLoading(true);

    try {
      // Only what this editor may change, and among the fields that carry their
      // own permission, only what actually changed.
      const { email, salary, status, ...rest } = formData;
      const submitData: Record<string, unknown> = {
        ...rest,
        ...placementPayload(placement, departments),
      };
      if (status !== original.status && status !== 'terminated') submitData.status = status;
      if (canChangeEmail && email.trim().toLowerCase() !== original.email.toLowerCase()) submitData.email = email.trim();
      if (canEditSalary && salary !== '' && salary !== original.salary) submitData.salary = parseFloat(salary);

      await teamMemberAPI.update(teamMemberId, submitData);

      toast({
        title: "Team member updated",
        description: `${formData.firstName} ${formData.lastName}`.trim(),
      });

      router.push(`/dashboard/teams/${teamMemberId}`);
    } catch (error) {
      toast({
        title: "Could not update the team member",
        description: describeRequestError(error, "Failed to update team member"),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  if (fetchLoading) {
    return (
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Loading..."
            description="Fetching team member details"
            icon={UserRound}
            breadcrumb={
              <Link href="/dashboard/teams">
                <Button variant="ghost" size="sm" className="-ml-2">
                  <ArrowLeft className="w-4 h-4 mr-1" />
                  Back to Team
                </Button>
              </Link>
            }
          />
          <SkeletonLoader type="card" count={3} />
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Edit Team Member"
          description="Update team member information"
          icon={UserRound}
          breadcrumb={
            <Link href="/dashboard/teams">
              <Button variant="ghost" size="sm" className="-ml-2">
                <ArrowLeft className="w-4 h-4 mr-1" />
                Back to Team
              </Button>
            </Link>
          }
        />

        <form onSubmit={handleSubmit} className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Personal Information</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="firstName">First Name</Label>
                  <Input
                    id="firstName"
                    value={formData.firstName}
                    onChange={(e) => handleInputChange('firstName', e.target.value)}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="lastName">Last Name</Label>
                  <Input
                    id="lastName"
                    value={formData.lastName}
                    onChange={(e) => handleInputChange('lastName', e.target.value)}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    value={formData.email}
                    onChange={(e) => handleInputChange('email', e.target.value)}
                    required
                    disabled={!canChangeEmail}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    {canChangeEmail
                      ? 'Must be on an allowed company domain. The linked login keeps its own email.'
                      : 'Changing the email needs account administration rights.'}
                  </p>
                </div>
                <div>
                  <Label htmlFor="phone">Phone</Label>
                  <Input
                    id="phone"
                    value={formData.phone}
                    onChange={(e) => handleInputChange('phone', e.target.value)}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="gender">Gender</Label>
                  <Select value={formData.gender} onValueChange={(value) => handleInputChange('gender', value)}>
                    <SelectTrigger id="gender">
                      <SelectValue placeholder="Select gender" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="male">Male</SelectItem>
                      <SelectItem value="female">Female</SelectItem>
                      <SelectItem value="other">Other</SelectItem>
                      <SelectItem value="prefer_not_to_say">Prefer not to say</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="dateOfBirth">Date of Birth</Label>
                  <Input
                    id="dateOfBirth"
                    type="date"
                    value={formData.dateOfBirth}
                    onChange={(e) => handleInputChange('dateOfBirth', e.target.value)}
                    max={todayInputValue()}
                  />
                </div>
                <div>
                  <Label htmlFor="bloodGroup">Blood Group</Label>
                  <Select value={formData.bloodGroup} onValueChange={(value) => handleInputChange('bloodGroup', value)}>
                    <SelectTrigger id="bloodGroup">
                      <SelectValue placeholder="Select blood group" />
                    </SelectTrigger>
                    <SelectContent>
                      {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(group => (
                        <SelectItem key={group} value={group}>{group}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="maritalStatus">Marital Status</Label>
                  <Select value={formData.maritalStatus} onValueChange={(value) => handleInputChange('maritalStatus', value)}>
                    <SelectTrigger id="maritalStatus">
                      <SelectValue placeholder="Select marital status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="single">Single</SelectItem>
                      <SelectItem value="married">Married</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Service Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <Label htmlFor="photo">Profile Photo</Label>
                  <div className="mt-1 flex items-center gap-4">
                    <AuthedImage
                      src={avatarUrl}
                      alt="Current profile photo"
                      className="h-16 w-16 rounded-full border object-cover"
                      fallback={
                        <div className="flex h-16 w-16 items-center justify-center rounded-full border bg-muted">
                          <UserRound className="h-7 w-7 text-muted-foreground" />
                        </div>
                      }
                    />
                    <div className="space-y-1">
                      <Input
                        id="photo"
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        disabled={uploadingPhoto}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handlePhotoUpload(file);
                        }}
                      />
                      <p className="text-xs text-muted-foreground">
                        {uploadingPhoto
                          ? 'Uploading…'
                          : 'PNG, JPEG, WEBP or GIF, up to 5MB. Saved as soon as it is chosen.'}
                      </p>
                    </div>
                  </div>
                </div>
                <PlacementFields
                  value={placement}
                  onChange={setPlacement}
                  departments={departments}
                  locations={locations}
                  memberId={teamMemberId}
                  unlinkedDepartmentName={stored?.department ?? undefined}
                  disabled={loading || !placementReady}
                />
                <div>
                  <Label htmlFor="position">Position</Label>
                  <Input
                    id="position"
                    value={formData.position}
                    onChange={(e) => handleInputChange('position', e.target.value)}
                    required
                  />
                </div>
                {canEditSalary && (
                  <div>
                    <Label htmlFor="salary">Annual Salary (₹)</Label>
                    <Input
                      id="salary"
                      type="number"
                      value={formData.salary}
                      onChange={(e) => handleInputChange('salary', e.target.value)}
                      min={0}
                      placeholder={original.salary ? undefined : 'Leave blank to keep the current salary'}
                    />
                  </div>
                )}
                <div>
                  <Label htmlFor="hireDate">Joining Date</Label>
                  <Input
                    id="hireDate"
                    type="date"
                    value={formData.hireDate}
                    onChange={(e) => handleInputChange('hireDate', e.target.value)}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="status">Status</Label>
                  <Select
                    onValueChange={(value) => handleInputChange('status', value)}
                    value={formData.status}
                    disabled={original.status === 'terminated'}
                  >
                    <SelectTrigger id="status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="inactive">Inactive</SelectItem>
                      {original.status === 'terminated' && (
                        <SelectItem value="terminated">Terminated</SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                  <p className="mt-1 text-xs text-muted-foreground">
                    To end employment, record a separation from the member&apos;s Lifecycle tab; it
                    handles notice, clearance and the final settlement.
                  </p>
                </div>
                <div>
                  <Label htmlFor="skills">Skills</Label>
                  <div className="space-y-2">
                    {formData.skills.map((skill, idx) => (
                      <div key={idx} className="flex gap-2">
                        <Input
                          placeholder="Skill name"
                          value={skill.name}
                          onChange={(e) => {
                            const newSkills = [...formData.skills];
                            newSkills[idx].name = e.target.value;
                            setFormData({...formData, skills: newSkills});
                          }}
                        />
                        <Select
                          value={skill.proficiency}
                          onValueChange={(value) => {
                            const newSkills = [...formData.skills];
                            newSkills[idx].proficiency = value;
                            setFormData({...formData, skills: newSkills});
                          }}
                        >
                          <SelectTrigger className="w-40">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="beginner">Beginner</SelectItem>
                            <SelectItem value="intermediate">Intermediate</SelectItem>
                            <SelectItem value="advanced">Advanced</SelectItem>
                            <SelectItem value="expert">Expert</SelectItem>
                          </SelectContent>
                        </Select>
                        <Button type="button" variant="outline" size="sm" onClick={() => {
                          setFormData({...formData, skills: formData.skills.filter((_, i) => i !== idx)});
                        }}>Remove</Button>
                      </div>
                    ))}
                    <Button type="button" variant="outline" size="sm" onClick={() => {
                      setFormData({...formData, skills: [...formData.skills, { name: '', proficiency: 'beginner' }]});
                    }}>Add Skill</Button>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Address</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <Label htmlFor="street">Street Address</Label>
                  <Input
                    id="street"
                    value={formData.address.street}
                    onChange={(e) => handleInputChange('address.street', e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="city">City</Label>
                  <Input
                    id="city"
                    value={formData.address.city}
                    onChange={(e) => handleInputChange('address.city', e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="state">State</Label>
                  <Input
                    id="state"
                    value={formData.address.state}
                    onChange={(e) => handleInputChange('address.state', e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="zipCode">Zip Code</Label>
                  <Input
                    id="zipCode"
                    value={formData.address.zipCode}
                    onChange={(e) => handleInputChange('address.zipCode', e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="country">Country</Label>
                  <Input
                    id="country"
                    value={formData.address.country}
                    onChange={(e) => handleInputChange('address.country', e.target.value)}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Emergency Contact</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <Label htmlFor="emergencyName">Name</Label>
                  <Input
                    id="emergencyName"
                    value={formData.emergencyContact.name}
                    onChange={(e) => handleInputChange('emergencyContact.name', e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="relationship">Relationship</Label>
                  <Input
                    id="relationship"
                    value={formData.emergencyContact.relationship}
                    onChange={(e) => handleInputChange('emergencyContact.relationship', e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="emergencyPhone">Phone</Label>
                  <Input
                    id="emergencyPhone"
                    value={formData.emergencyContact.phone}
                    onChange={(e) => handleInputChange('emergencyContact.phone', e.target.value)}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Social Profiles</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="linkedin">LinkedIn</Label>
                  <Input
                    id="linkedin"
                    value={formData.socialProfiles.linkedin}
                    onChange={(e) => setFormData({...formData, socialProfiles: {...formData.socialProfiles, linkedin: e.target.value}})}
                    placeholder="https://linkedin.com/in/username"
                  />
                </div>
                <div>
                  <Label htmlFor="instagram">Instagram</Label>
                  <Input
                    id="instagram"
                    value={formData.socialProfiles.instagram}
                    onChange={(e) => setFormData({...formData, socialProfiles: {...formData.socialProfiles, instagram: e.target.value}})}
                    placeholder="https://instagram.com/username"
                  />
                </div>
                <div>
                  <Label htmlFor="twitter">Twitter</Label>
                  <Input
                    id="twitter"
                    value={formData.socialProfiles.twitter}
                    onChange={(e) => setFormData({...formData, socialProfiles: {...formData.socialProfiles, twitter: e.target.value}})}
                    placeholder="https://twitter.com/username"
                  />
                </div>
                <div>
                  <Label htmlFor="portfolio">Portfolio</Label>
                  <Input
                    id="portfolio"
                    value={formData.socialProfiles.portfolio}
                    onChange={(e) => setFormData({...formData, socialProfiles: {...formData.socialProfiles, portfolio: e.target.value}})}
                    placeholder="https://portfolio.com"
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="flex justify-end gap-4">
            <Link href="/dashboard/teams">
              <Button variant="outline">Cancel</Button>
            </Link>
            <SubmitButton pending={loading} pendingText="Updating…" disabled={!placementReady}>
              <Save className="w-4 h-4 mr-2" />
              Update Team Member
            </SubmitButton>
          </div>
        </form>
      </div>
    </PageShell>
  );
}