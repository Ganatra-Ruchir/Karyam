"use client";

import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Save, UserRound } from 'lucide-react';
import { SubmitButton } from '@/components/ui/submit-button';
import { useHasPermission } from '@/components/PermissionGuard';
import PlacementFields, {
  EMPTY_PLACEMENT,
  linksError,
  placementPayload,
  usePlacementOptions,
  type PlacementValue,
} from '@/components/team-members/PlacementFields';
import { describeRequestError } from '@/lib/api/requestError';
import { todayInputValue } from '@/lib/format';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import teamMemberAPI from '@/lib/api/teamMembersAPI';

/** Conventional Indian default; 0 means the hire has no probation. */
const DEFAULT_PROBATION_MONTHS = '6';
import { toast } from '@/components/ui/use-toast';

export default function CreateTeamMemberPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  // Setting pay is a payroll decision; without it the record starts at 0 and
  // payroll records the salary.
  const canSetSalary = useHasPermission('update_salary');
  const { departments, locations } = usePlacementOptions();
  const [placement, setPlacement] = useState<PlacementValue>(EMPTY_PLACEMENT);
  const [probationMonths, setProbationMonths] = useState(DEFAULT_PROBATION_MONTHS);
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    position: '',
    salary: '',
    hireDate: '',
    status: 'active',
    biometricId: '',
    gender: '',
    maritalStatus: '',
    dateOfBirth: '',
    bloodGroup: '',
    address: {
      street: '',
      city: '',
      state: '',
      zipCode: '',
      country: ''
    },
    emergencyContact: {
      name: '',
      relationship: '',
      phone: ''
    },
    skills: [] as Array<{ name: string; proficiency: string }>,
    socialProfiles: {
      linkedin: '',
      instagram: '',
      twitter: '',
      portfolio: ''
    }
  });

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

  // Release the last preview URL on unmount. Read through a ref so the effect
  // stays mount-only instead of re-running (and revoking the live URL) on every
  // re-pick.
  const photoPreviewRef = useRef<string | null>(null);
  photoPreviewRef.current = photoPreview;
  useEffect(() => () => {
    if (photoPreviewRef.current) URL.revokeObjectURL(photoPreviewRef.current);
  }, []);

  const handlePhotoChange = (file: File | null) => {
    setPhoto(file);
    // Revoke the previous object URL, or each re-pick leaks one for the lifetime
    // of the page.
    setPhotoPreview(prev => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!placement.department) {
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
    const months = Number(probationMonths);
    if (!Number.isInteger(months) || months < 0 || months > 24) {
      toast({
        title: "Check the probation length",
        description: "Enter 0 to 24 months (0 for no probation).",
        variant: "destructive",
      });
      return;
    }

    setLoading(true);

    try {
      const submitData = {
        ...formData,
        ...placementPayload(placement, departments),
        salary: canSetSalary && formData.salary !== '' ? parseFloat(formData.salary) : 0,
        biometricId: formData.biometricId ? parseInt(formData.biometricId, 10) : undefined,
        maritalStatus: formData.maritalStatus || undefined,
        probationMonths: months,
      };

      const created = await teamMemberAPI.create(submitData);

      // The photo upload is keyed by team member id, so it can only run once the
      // record exists. A failure here must not read as "member not created" —
      // the record is already saved and the photo can be added from the profile.
      if (photo && created?._id) {
        try {
          await teamMemberAPI.uploadAvatar(created._id, photo);
        } catch {
          toast({
            title: "Photo not uploaded",
            description: "The team member was created; add their photo from their profile.",
            variant: "destructive",
          });
        }
      }

      toast({
        title: "Success",
        description: "Team member created successfully",
      });

      router.push('/dashboard/teams');
    } catch (error) {
      toast({
        title: "Could not create the team member",
        description: describeRequestError(error, "Failed to create team member"),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
    <PageShell>
    <div className="space-y-6">
      <PageHeader
        title="Add New Team Member"
        description="Create a new team member record"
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
                />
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
                <Label htmlFor="gender">Gender <span className="text-destructive">*</span></Label>
                <Select
                  value={formData.gender}
                  onValueChange={(value) => handleInputChange('gender', value)}
                  required
                >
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
                <Label htmlFor="dateOfBirth">Date of Birth <span className="text-destructive">*</span></Label>
                <Input
                  id="dateOfBirth"
                  type="date"
                  value={formData.dateOfBirth}
                  onChange={(e) => handleInputChange('dateOfBirth', e.target.value)}
                  max={todayInputValue()}
                  required
                />
              </div>
              <div>
                <Label htmlFor="bloodGroup">Blood Group <span className="text-destructive">*</span></Label>
                <Select
                  value={formData.bloodGroup}
                  onValueChange={(value) => handleInputChange('bloodGroup', value)}
                  required
                >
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
                <Select
                  value={formData.maritalStatus}
                  onValueChange={(value) => handleInputChange('maritalStatus', value)}
                >
                  <SelectTrigger id="maritalStatus">
                    <SelectValue placeholder="Select marital status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="single">Single</SelectItem>
                    <SelectItem value="married">Married</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Label htmlFor="photo">Profile Photo</Label>
                <div className="mt-1 flex items-center gap-4">
                  {photoPreview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={photoPreview}
                      alt="Selected profile photo preview"
                      className="h-16 w-16 rounded-full border object-cover"
                    />
                  ) : (
                    <div className="flex h-16 w-16 items-center justify-center rounded-full border bg-muted">
                      <UserRound className="h-7 w-7 text-muted-foreground" />
                    </div>
                  )}
                  <div className="space-y-1">
                    <Input
                      id="photo"
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={(e) => handlePhotoChange(e.target.files?.[0] ?? null)}
                    />
                    <p className="text-xs text-muted-foreground">
                      PNG, JPEG, WEBP or GIF, up to 5MB. Uploaded once the record is created.
                    </p>
                  </div>
                </div>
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
              <PlacementFields
                value={placement}
                onChange={setPlacement}
                departments={departments}
                locations={locations}
                disabled={loading}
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
              {canSetSalary && (
                <div>
                  <Label htmlFor="salary">Annual Salary (₹)</Label>
                  <Input
                    id="salary"
                    type="number"
                    value={formData.salary}
                    onChange={(e) => handleInputChange('salary', e.target.value)}
                    required
                    min={0}
                  />
                </div>
              )}
              <div>
                <Label htmlFor="probationMonths">Probation (months)</Label>
                <Input
                  id="probationMonths"
                  type="number"
                  min={0}
                  max={24}
                  value={probationMonths}
                  onChange={(e) => setProbationMonths(e.target.value)}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  Starts on the joining date. Enter 0 if this hire has no probation.
                </p>
              </div>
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
                <Select onValueChange={(value) => handleInputChange('status', value)} defaultValue={formData.status}>
                  <SelectTrigger id="status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="biometricId">Biometric / Card ID</Label>
                <Input
                  id="biometricId"
                  type="number"
                  value={formData.biometricId}
                  onChange={(e) => handleInputChange('biometricId', e.target.value)}
                  placeholder="Enroll Number (e.g. 101)"
                />
              </div>
              <div className="md:col-span-2">
                <Label id="create-skills">Skills</Label>
                <div className="space-y-2" role="group" aria-labelledby="create-skills">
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
          <SubmitButton pending={loading} pendingText="Creating…">
            <Save className="w-4 h-4 mr-2" />
            Create Team Member
          </SubmitButton>
        </div>
      </form>
    </div>
    </PageShell>
    </>
  );
}