import api from '@/lib/api';
import { downloadBlob } from '@/lib/csvExport';

export type AudienceType = 'all' | 'department' | 'role' | 'specific' | 'group';

export interface TargetAudience {
  type: AudienceType;
  /** Department ids (policies saved earlier may hold names). */
  departments?: string[];
  /** Read-only: the departments' names, in the same order, as the list endpoints return them. */
  departmentNames?: string[];
  roles?: string[];
  /** Ids; populated reads may carry objects, which are normalised before sending. */
  teamMembers?: Array<string | { _id: string }>;
  groups?: Array<string | { _id: string; name?: string }>;
}

export interface PolicySummary {
  _id: string;
  title: string;
  description: string;
  category: string;
  version: string;
  status: 'draft' | 'published' | 'archived' | 'scheduled';
  acknowledgmentType: 'mandatory_immediate' | 'mandatory_grace' | 'optional';
  gracePeriodDays?: number;
  requiresOtp?: boolean;
  isEncrypted?: boolean;
  fileName?: string;
  mimeType?: string;
  effectiveDate: string;
  expiryDate?: string;
  publishedAt?: string;
  targetAudience?: TargetAudience;
}

const idOf = (v: string | { _id: string }): string => (typeof v === 'string' ? v : v._id);

/** The audience in the shape the API accepts (ids only, only the fields for its type). */
export function audiencePayload(audience: TargetAudience): TargetAudience {
  switch (audience.type) {
    case 'department':
      return { type: 'department', departments: audience.departments ?? [] };
    case 'role':
      return { type: 'role', roles: audience.roles ?? [] };
    case 'specific':
      return { type: 'specific', teamMembers: (audience.teamMembers ?? []).map(idOf) };
    case 'group':
      return { type: 'group', groups: (audience.groups ?? []).map(idOf) };
    default:
      return { type: 'all' };
  }
}

export function audienceIsComplete(audience: TargetAudience): boolean {
  switch (audience.type) {
    case 'department':
      return (audience.departments ?? []).length > 0;
    case 'role':
      return (audience.roles ?? []).length > 0;
    case 'specific':
      return (audience.teamMembers ?? []).length > 0;
    case 'group':
      return (audience.groups ?? []).length > 0;
    default:
      return true;
  }
}

export function describeAudience(audience?: TargetAudience): string {
  if (!audience || audience.type === 'all') return 'All team members';
  if (audience.type === 'department') {
    return `Departments: ${(audience.departmentNames ?? audience.departments ?? []).join(', ')}`;
  }
  if (audience.type === 'role') return `Roles: ${(audience.roles ?? []).join(', ')}`;
  if (audience.type === 'specific') return `${(audience.teamMembers ?? []).length} selected team member(s)`;
  const names = (audience.groups ?? []).map((g) => (typeof g === 'string' ? null : g.name)).filter(Boolean);
  return names.length ? `Groups: ${names.join(', ')}` : `${(audience.groups ?? []).length} target group(s)`;
}

/** Fetch a policy's current document (or one version's) as a Blob. */
export async function fetchPolicyBlob(policyId: string, versionId?: string): Promise<Blob> {
  const url = versionId ? `/policy-versions/versions/${versionId}/file` : `/policies/${policyId}/file`;
  const response = await api.get(url, { responseType: 'blob' });
  return response.data as Blob;
}

export async function downloadPolicyFile(policyId: string, fileName: string, versionId?: string): Promise<void> {
  downloadBlob(await fetchPolicyBlob(policyId, versionId), fileName || 'policy');
}
