"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Mail,
  Phone,
  MapPin,
  Calendar,
  IndianRupee,
  Briefcase,
  Building2,
  UserCog,
  Clock,
  Instagram,
  Linkedin,
  Twitter,
  Globe,
  FileText,
  Plus,
  X,
  Download,
  Save,
  RotateCcw,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { AuthedAvatarImage } from '@/components/ui/authed-image';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import authAPI from '@/lib/api/authAPI';
import { getMyTeamMember, isHttpUrl, updateMyTeamMember } from '@/lib/api/teamMembersAPI';
import MemberDocuments from '@/components/team-members/MemberDocuments';
import { linksError } from '@/components/team-members/PlacementFields';
import { describeRequestError } from '@/lib/api/requestError';
import { formatDate, formatINR } from '@/lib/format';
import { Spinner } from '@/components/ui/spinner';
import { ErrorState } from '@/components/ui/error-state';
import { useConfirm } from '@/components/ui/confirm-dialog';

type Proficiency = 'beginner' | 'intermediate' | 'advanced' | 'expert';

interface Address {
  street?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  country?: string;
}

interface EmergencyContact {
  name?: string;
  relationship?: string;
  phone?: string;
}

interface Skill {
  name: string;
  proficiency: Proficiency;
}

interface SocialProfiles {
  linkedin?: string;
  instagram?: string;
  twitter?: string;
  portfolio?: string;
}

interface TeamMemberDocument {
  _id?: string;
  type: 'resume' | 'certificate' | 'id' | 'other';
  name: string;
  url: string;
  uploadedAt: string;
}

interface PopulatedManager {
  _id: string;
  firstName: string;
  lastName: string;
  teamMemberId: string;
  email?: string;
  position?: string;
  avatarUrl?: string;
}

interface PopulatedShift {
  _id: string;
  name: string;
  startTime?: string;
  endTime?: string;
}

interface MyTeamMember {
  _id: string;
  teamMemberId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  department?: string;
  position: string;
  /** Present only for holders of view_salaries; payslips are the self-service view of pay. */
  salary?: number;
  salaryType?: 'annual' | 'monthly';
  hireDate: string;
  status: 'active' | 'inactive' | 'terminated';
  avatarUrl?: string;
  address?: Address;
  emergencyContact?: EmergencyContact;
  skills?: Skill[];
  socialProfiles?: SocialProfiles;
  documents?: TeamMemberDocument[];
  manager?: PopulatedManager | string;
  shift?: PopulatedShift | string;
  createdAt: string;
  updatedAt: string;
}

interface EditableState {
  phone: string;
  address: Address;
  emergencyContact: EmergencyContact;
  skills: Skill[];
  socialProfiles: SocialProfiles;
}

const EMPTY_EDITABLE: EditableState = {
  phone: '',
  address: { street: '', city: '', state: '', zipCode: '', country: '' },
  emergencyContact: { name: '', relationship: '', phone: '' },
  skills: [],
  socialProfiles: { linkedin: '', instagram: '', twitter: '', portfolio: '' },
};

const resolveAvatarUrl = (url?: string): string | undefined => {
  if (!url) return undefined;
  if (url.startsWith('http')) return url;
  const base = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';
  return `${base}${url}`;
};

const isPopulated = <T extends { _id: string }>(val: T | string | undefined): val is T =>
  !!val && typeof val !== 'string';

// `hireDate` is the API/schema path behind the user-facing "Joining date".
const formatTenure = (hireDate?: string) => {
  if (!hireDate) return '—';
  const start = new Date(hireDate);
  if (isNaN(start.getTime())) return '—';
  const now = new Date();
  let years = now.getFullYear() - start.getFullYear();
  let months = now.getMonth() - start.getMonth();
  if (months < 0) { years -= 1; months += 12; }
  if (years <= 0 && months <= 0) return 'Less than a month';
  const yPart = years > 0 ? `${years}y` : '';
  const mPart = months > 0 ? `${months}m` : '';
  return [yPart, mPart].filter(Boolean).join(' ');
};

const buildEditable = (e: MyTeamMember | null): EditableState => {
  if (!e) return EMPTY_EDITABLE;
  return {
    phone: e.phone || '',
    address: {
      street: e.address?.street || '',
      city: e.address?.city || '',
      state: e.address?.state || '',
      zipCode: e.address?.zipCode || '',
      country: e.address?.country || '',
    },
    emergencyContact: {
      name: e.emergencyContact?.name || '',
      relationship: e.emergencyContact?.relationship || '',
      phone: e.emergencyContact?.phone || '',
    },
    skills: (e.skills || []).map(s => ({ name: s.name, proficiency: s.proficiency })),
    socialProfiles: {
      linkedin: e.socialProfiles?.linkedin || '',
      instagram: e.socialProfiles?.instagram || '',
      twitter: e.socialProfiles?.twitter || '',
      portfolio: e.socialProfiles?.portfolio || '',
    },
  };
};

const statusVariant = (status?: string) => {
  if (status === 'active') return 'default' as const;
  if (status === 'inactive') return 'secondary' as const;
  return 'destructive' as const;
};

export default function ProfilePage() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { user, updateUser } = useAuth();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [avatarLoading, setAvatarLoading] = useState(false);
  const [teamMember, setTeamMember] = useState<MyTeamMember | null>(null);
  const [form, setForm] = useState<EditableState>(EMPTY_EDITABLE);
  const [avatarPreview, setAvatarPreview] = useState<string | undefined>(undefined);
  const [fileSelected, setFileSelected] = useState(false);

  // New skill draft (entered before adding to the list)
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillProf, setNewSkillProf] = useState<Proficiency>('intermediate');

  // Initial fetch
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setLoadError(null);
        const data = await getMyTeamMember();
        if (cancelled) return;
        setTeamMember(data);
        setForm(buildEditable(data));
        setAvatarPreview(resolveAvatarUrl(user?.avatarUrl || data.avatarUrl));
      } catch (err) {
        if (!cancelled) setLoadError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  // Keep avatar preview in sync when AuthContext user.avatarUrl changes elsewhere.
  // Falls back to the team member record's photo: a photo uploaded from the team
  // member screens lands on TeamMember.avatarUrl, not on the linked User, and
  // without the fallback this effect would blank it out after the first render.
  useEffect(() => {
    if (!fileSelected) setAvatarPreview(resolveAvatarUrl(user?.avatarUrl || teamMember?.avatarUrl));
  }, [user?.avatarUrl, teamMember?.avatarUrl, fileSelected]);

  const isDirty = useMemo(() => {
    if (!teamMember) return false;
    return JSON.stringify(form) !== JSON.stringify(buildEditable(teamMember));
  }, [form, teamMember]);

  // ── Avatar ────────────────────────────────────────────────────────────────
  const handleAvatarPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarPreview(URL.createObjectURL(file));
    setFileSelected(true);
  };

  const handleAvatarUpload = async () => {
    const file = fileInputRef.current?.files?.[0];
    if (!file || !user?._id) return;
    setAvatarLoading(true);
    try {
      const data = await authAPI.uploadAvatar(user._id, file);
      const resolved = resolveAvatarUrl(data.avatarUrl);
      setAvatarPreview(resolved);
      updateUser({ avatarUrl: resolved });
      toast({ title: 'Avatar updated' });
    } catch (err) {
      setAvatarPreview(resolveAvatarUrl(user?.avatarUrl || teamMember?.avatarUrl));
      toast({
        title: 'Upload failed',
        description: describeRequestError(err, 'Could not upload avatar.'),
        variant: 'destructive',
      });
    } finally {
      setAvatarLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setFileSelected(false);
    }
  };

  const handleAvatarRemove = async () => {
    if (!user?._id) return;
    const ok = await confirm({
      title: 'Remove your photo?',
      description: 'Your initials are shown instead until you upload a new one.',
      confirmLabel: 'Remove photo',
      destructive: true,
    });
    if (!ok) return;
    setAvatarLoading(true);
    try {
      await authAPI.deleteAvatar(user._id);
      updateUser({ avatarUrl: undefined });
      setAvatarPreview(undefined);
      toast({ title: 'Avatar removed' });
    } catch (err) {
      toast({
        title: 'Remove failed',
        description: describeRequestError(err, 'Could not remove avatar.'),
        variant: 'destructive',
      });
    } finally {
      setAvatarLoading(false);
    }
  };

  // ── Skills ────────────────────────────────────────────────────────────────
  const addSkill = () => {
    const name = newSkillName.trim();
    if (!name) return;
    if (form.skills.some(s => s.name.toLowerCase() === name.toLowerCase())) {
      toast({ title: 'Already added', description: `${name} is already in your skills.` });
      return;
    }
    setForm(prev => ({ ...prev, skills: [...prev.skills, { name, proficiency: newSkillProf }] }));
    setNewSkillName('');
    setNewSkillProf('intermediate');
  };

  const removeSkill = (name: string) => {
    setForm(prev => ({ ...prev, skills: prev.skills.filter(s => s.name !== name) }));
  };

  const updateSkillProficiency = (name: string, proficiency: Proficiency) => {
    setForm(prev => ({
      ...prev,
      skills: prev.skills.map(s => (s.name === name ? { ...s, proficiency } : s)),
    }));
  };

  // ── Save / Reset ──────────────────────────────────────────────────────────
  const handleSave = async () => {
    const linkError = linksError(form.socialProfiles as Record<string, string | undefined>);
    if (linkError) {
      toast({ title: 'Check your profile links', description: linkError, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const updated = await updateMyTeamMember({
        phone: form.phone,
        address: form.address,
        emergencyContact: form.emergencyContact,
        skills: form.skills,
        socialProfiles: form.socialProfiles,
      });
      setTeamMember(updated);
      setForm(buildEditable(updated));
      toast({ title: 'Profile updated', description: 'Your changes have been saved.' });
    } catch (err) {
      toast({
        title: 'Save failed',
        description: describeRequestError(err, 'Could not update your profile.'),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    if (!teamMember) return;
    setForm(buildEditable(teamMember));
  };

  // ── Render ────────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <PageShell>
        <Spinner center size="lg" label="Loading your profile" />
      </PageShell>
    );
  }

  if (loadError) {
    return (
      <PageShell>
        <ErrorState error={loadError} fallback="Failed to load your profile" onRetry={() => setReloadKey(k => k + 1)} />
      </PageShell>
    );
  }

  if (!teamMember) {
    return (
      <PageShell>
        <Card>
          <CardHeader>
            <CardTitle>Profile unavailable</CardTitle>
            <CardDescription>We couldn&apos;t find a team member record for your account.</CardDescription>
          </CardHeader>
        </Card>
      </PageShell>
    );
  }

  const fullName = `${teamMember.firstName} ${teamMember.lastName}`.trim();
  const initials = `${teamMember.firstName?.[0] || ''}${teamMember.lastName?.[0] || ''}`.toUpperCase() || 'U';
  const manager = isPopulated<PopulatedManager>(teamMember.manager) ? teamMember.manager : null;
  const shift = isPopulated<PopulatedShift>(teamMember.shift) ? teamMember.shift : null;

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="My Profile"
          description={`Your personal and service information. Last updated ${formatDate(teamMember.updatedAt)}.`}
          icon={UserCog}
          actions={
            <>
              <Button variant="outline" onClick={handleReset} disabled={!isDirty || saving}>
                <RotateCcw className="mr-2 h-4 w-4" /> Reset
              </Button>
              <Button onClick={handleSave} disabled={!isDirty || saving}>
                <Save className="mr-2 h-4 w-4" /> {saving ? 'Saving…' : 'Save changes'}
              </Button>
            </>
          }
        />

        {/* Header card */}
        <Card>
          <CardContent className="pt-6">
            <div className="flex flex-col md:flex-row md:items-center gap-6">
              <div className="flex items-center gap-4">
                <Avatar className="h-24 w-24">
                  {fileSelected ? (
                    <AvatarImage src={avatarPreview} alt={fullName} />
                  ) : (
                    <AuthedAvatarImage src={avatarPreview} alt={fullName} />
                  )}
                  <AvatarFallback className="text-xl font-semibold">{initials}</AvatarFallback>
                </Avatar>
                <div className="flex flex-col gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleAvatarPick}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" type="button" disabled={avatarLoading}
                      onClick={() => fileInputRef.current?.click()}>
                      Change photo
                    </Button>
                    {fileSelected && (
                      <Button size="sm" type="button" disabled={avatarLoading} onClick={handleAvatarUpload}>
                        {avatarLoading ? 'Uploading…' : 'Upload'}
                      </Button>
                    )}
                    {!fileSelected && avatarPreview && (
                      <Button variant="ghost" size="sm" type="button" disabled={avatarLoading} onClick={handleAvatarRemove}>
                        Remove
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">JPG, PNG or GIF · Max 5MB</p>
                </div>
              </div>

              <div className="flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-2xl font-semibold">{fullName}</h2>
                  <Badge variant={statusVariant(teamMember.status)} className="capitalize">{teamMember.status}</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  <span className="flex items-center gap-1"><Briefcase className="h-4 w-4" /> {teamMember.position}</span>
                  {teamMember.department && (
                    <span className="flex items-center gap-1"><Building2 className="h-4 w-4" /> {teamMember.department}</span>
                  )}
                  <span className="flex items-center gap-1"><FileText className="h-4 w-4" /> {teamMember.teamMemberId}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span className="flex items-center gap-1 text-muted-foreground"><Mail className="h-4 w-4" /> {teamMember.email}</span>
                  <span className="flex items-center gap-1 text-muted-foreground"><Phone className="h-4 w-4" /> {teamMember.phone || '—'}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Service summary — read-only (HR-controlled) */}
        <Card>
          <CardHeader>
            <CardTitle>Service</CardTitle>
            <CardDescription>
              Managed by HR. To request a change, contact your administrator.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4 text-sm">
              <div>
                <dt className="text-muted-foreground flex items-center gap-1"><Calendar className="h-4 w-4" /> Joining date</dt>
                <dd className="font-medium">{formatDate(teamMember.hireDate)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground flex items-center gap-1"><Clock className="h-4 w-4" /> Tenure</dt>
                <dd className="font-medium">{formatTenure(teamMember.hireDate)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground flex items-center gap-1"><Briefcase className="h-4 w-4" /> Position</dt>
                <dd className="font-medium">{teamMember.position}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground flex items-center gap-1"><Building2 className="h-4 w-4" /> Field</dt>
                <dd className="font-medium">{teamMember.department || '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground flex items-center gap-1"><UserCog className="h-4 w-4" /> Reporting manager</dt>
                <dd className="font-medium">
                  {manager ? (
                    <span>
                      {manager.firstName} {manager.lastName}
                      {manager.position ? <span className="text-muted-foreground"> · {manager.position}</span> : null}
                    </span>
                  ) : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground flex items-center gap-1"><Clock className="h-4 w-4" /> Shift</dt>
                <dd className="font-medium">
                  {shift ? (
                    <span>
                      {shift.name}
                      {shift.startTime && shift.endTime ? (
                        <span className="text-muted-foreground"> · {shift.startTime}–{shift.endTime}</span>
                      ) : null}
                    </span>
                  ) : '—'}
                </dd>
              </div>
              {typeof teamMember.salary === 'number' && (
                <div>
                  <dt className="text-muted-foreground flex items-center gap-1"><IndianRupee className="h-4 w-4" /> Compensation</dt>
                  <dd className="font-medium">
                    {formatINR(teamMember.salary)}
                    <span className="text-muted-foreground"> / {teamMember.salaryType === 'annual' ? 'year' : 'month'}</span>
                  </dd>
                </div>
              )}
            </dl>
          </CardContent>
        </Card>

        {/* Personal & contact (only phone is editable here; email/name are HR-controlled) */}
        <Card>
          <CardHeader>
            <CardTitle>Contact</CardTitle>
            <CardDescription>Your phone number. Email and name changes require HR.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="phone">Phone number</Label>
              <Input
                id="phone"
                value={form.phone}
                onChange={(e) => setForm(prev => ({ ...prev, phone: e.target.value }))}
                placeholder="+91 90000 00000"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="profile-email">Email (read-only)</Label>
              <Input id="profile-email" value={teamMember.email} readOnly disabled />
            </div>
          </CardContent>
        </Card>

        {/* Address */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><MapPin className="h-5 w-5" /> Address</CardTitle>
            <CardDescription>Your current residential address.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="street">Street</Label>
              <Input id="street" value={form.address.street || ''}
                onChange={(e) => setForm(prev => ({ ...prev, address: { ...prev.address, street: e.target.value } }))} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="city">City</Label>
              <Input id="city" value={form.address.city || ''}
                onChange={(e) => setForm(prev => ({ ...prev, address: { ...prev.address, city: e.target.value } }))} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="state">State</Label>
              <Input id="state" value={form.address.state || ''}
                onChange={(e) => setForm(prev => ({ ...prev, address: { ...prev.address, state: e.target.value } }))} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="zipCode">ZIP / Postal code</Label>
              <Input id="zipCode" value={form.address.zipCode || ''}
                onChange={(e) => setForm(prev => ({ ...prev, address: { ...prev.address, zipCode: e.target.value } }))} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="country">Country</Label>
              <Input id="country" value={form.address.country || ''}
                onChange={(e) => setForm(prev => ({ ...prev, address: { ...prev.address, country: e.target.value } }))} />
            </div>
          </CardContent>
        </Card>

        {/* Emergency contact */}
        <Card>
          <CardHeader>
            <CardTitle>Emergency contact</CardTitle>
            <CardDescription>Whom we should reach in case of emergency.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label htmlFor="ecName">Full name</Label>
              <Input id="ecName" value={form.emergencyContact.name || ''}
                onChange={(e) => setForm(prev => ({ ...prev, emergencyContact: { ...prev.emergencyContact, name: e.target.value } }))} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ecRel">Relationship</Label>
              <Input id="ecRel" placeholder="e.g. Spouse, Parent" value={form.emergencyContact.relationship || ''}
                onChange={(e) => setForm(prev => ({ ...prev, emergencyContact: { ...prev.emergencyContact, relationship: e.target.value } }))} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ecPhone">Phone</Label>
              <Input id="ecPhone" value={form.emergencyContact.phone || ''}
                onChange={(e) => setForm(prev => ({ ...prev, emergencyContact: { ...prev.emergencyContact, phone: e.target.value } }))} />
            </div>
          </CardContent>
        </Card>

        {/* Skills */}
        <Card>
          <CardHeader>
            <CardTitle>Skills</CardTitle>
            <CardDescription>Add the skills you bring to the team and your proficiency.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                placeholder="Skill name (e.g. TypeScript)"
                aria-label="Skill name"
                value={newSkillName}
                onChange={(e) => setNewSkillName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSkill(); } }}
                className="sm:max-w-xs"
              />
              <Select value={newSkillProf} onValueChange={(v) => setNewSkillProf(v as Proficiency)}>
                <SelectTrigger className="sm:max-w-[180px]" aria-label="Proficiency for the new skill">
                  <SelectValue placeholder="Proficiency" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="beginner">Beginner</SelectItem>
                  <SelectItem value="intermediate">Intermediate</SelectItem>
                  <SelectItem value="advanced">Advanced</SelectItem>
                  <SelectItem value="expert">Expert</SelectItem>
                </SelectContent>
              </Select>
              <Button type="button" onClick={addSkill} variant="secondary">
                <Plus className="mr-2 h-4 w-4" /> Add skill
              </Button>
            </div>

            {form.skills.length === 0 ? (
              <p className="text-sm text-muted-foreground">No skills added yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {form.skills.map((s) => (
                  <div key={s.name} className="flex items-center gap-1 rounded-full border bg-muted/30 pl-3 pr-1 py-1 text-sm">
                    <span className="font-medium">{s.name}</span>
                    <Select value={s.proficiency} onValueChange={(v) => updateSkillProficiency(s.name, v as Proficiency)}>
                      <SelectTrigger className="h-6 border-0 bg-transparent px-2 text-xs w-[120px]" aria-label={`Proficiency for ${s.name}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="beginner">Beginner</SelectItem>
                        <SelectItem value="intermediate">Intermediate</SelectItem>
                        <SelectItem value="advanced">Advanced</SelectItem>
                        <SelectItem value="expert">Expert</SelectItem>
                      </SelectContent>
                    </Select>
                    <button
                      type="button"
                      aria-label={`Remove ${s.name}`}
                      onClick={() => removeSkill(s.name)}
                      className="rounded-full p-1 hover:bg-destructive/10 hover:text-destructive"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Social profiles */}
        <Card>
          <CardHeader>
            <CardTitle>Social profiles</CardTitle>
            <CardDescription>Optional links to your public professional presence.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="linkedin" className="flex items-center gap-2"><Linkedin className="h-4 w-4" /> LinkedIn</Label>
              <Input id="linkedin" placeholder="https://linkedin.com/in/…"
                value={form.socialProfiles.linkedin || ''}
                onChange={(e) => setForm(prev => ({ ...prev, socialProfiles: { ...prev.socialProfiles, linkedin: e.target.value } }))} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="instagram" className="flex items-center gap-2"><Instagram className="h-4 w-4" /> Instagram</Label>
              <Input id="instagram" placeholder="https://instagram.com/…"
                value={form.socialProfiles.instagram || ''}
                onChange={(e) => setForm(prev => ({ ...prev, socialProfiles: { ...prev.socialProfiles, instagram: e.target.value } }))} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="twitter" className="flex items-center gap-2"><Twitter className="h-4 w-4" /> Twitter / X</Label>
              <Input id="twitter" placeholder="https://twitter.com/…"
                value={form.socialProfiles.twitter || ''}
                onChange={(e) => setForm(prev => ({ ...prev, socialProfiles: { ...prev.socialProfiles, twitter: e.target.value } }))} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="portfolio" className="flex items-center gap-2"><Globe className="h-4 w-4" /> Portfolio</Label>
              <Input id="portfolio" placeholder="https://…"
                value={form.socialProfiles.portfolio || ''}
                onChange={(e) => setForm(prev => ({ ...prev, socialProfiles: { ...prev.socialProfiles, portfolio: e.target.value } }))} />
            </div>
          </CardContent>
        </Card>

        {/* Identity and onboarding documents: the member's own to upload and download. */}
        <MemberDocuments teamMemberId={teamMember._id} mode="self" title="My documents" />

        {/* Older document links recorded on the profile by HR. */}
        {teamMember.documents && teamMember.documents.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Other documents on file</CardTitle>
              <CardDescription>Links recorded by HR. Contact HR to replace any of them.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y rounded-md border">
                {teamMember.documents.map((doc) => (
                  <li key={doc._id || doc.url} className="flex items-center justify-between gap-3 p-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText className="h-5 w-5 text-muted-foreground shrink-0" />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{doc.name}</p>
                        <p className="text-xs text-muted-foreground capitalize">
                          {doc.type} · uploaded {formatDate(doc.uploadedAt)}
                        </p>
                      </div>
                    </div>
                    {/* Only an http(s) address is ever rendered as a link. */}
                    {isHttpUrl(doc.url) ? (
                      <Button asChild variant="ghost" size="sm">
                        <a href={doc.url} target="_blank" rel="noopener noreferrer">
                          <Download className="mr-2 h-4 w-4" /> Open
                        </a>
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">Link unavailable</span>
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        {/* Footer Save row (mirrors top) for long-page UX */}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={handleReset} disabled={!isDirty || saving}>
            <RotateCcw className="mr-2 h-4 w-4" /> Reset
          </Button>
          <Button onClick={handleSave} disabled={!isDirty || saving}>
            <Save className="mr-2 h-4 w-4" /> {saving ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </div>
    </PageShell>
  );
}
