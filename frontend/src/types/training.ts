export interface TeamMember {
  _id: string;
  firstName: string;
  lastName: string;
  email: string;
  teamMemberId: string;
}

export interface TrainingProgram {
  _id: string;
  title: string;
  description: string;
  category: string;
  duration: number;
  level: 'beginner' | 'intermediate' | 'advanced';
  instructor: string;
  maxParticipants: number;
  skills: string[];
  startDate: string;
  endDate: string;
  location: string;
  mode: 'online' | 'offline' | 'hybrid';
  cost: number;
  status: string;
}

export interface Enrollment {
  _id: string;
  teamMember: TeamMember;
  program: TrainingProgram;
  status: string;
  progress: number;
  enrollmentDate: string;
  completionDate?: string;
}

export interface Certification {
  _id: string;
  teamMember: TeamMember;
  name: string;
  issuingOrganization: string;
  issueDate: string;
  expiryDate?: string;
  credentialId: string;
  skills: string[];
  status: string;
}

export interface SkillGap {
  _id: string;
  teamMember: TeamMember;
  department: string;
  position: string;
  status: string;
  gaps: Array<{
    skill: string;
    gap: number;
  }>;
}

export interface TrainingStats {
  totalPrograms: number;
  activePrograms: number;
  totalEnrollments: number;
  completionRate: number;
  activeCertifications: number;
  openSkillGaps: number;
}

export interface ProgramFormData {
  title: string;
  description: string;
  category: string;
  duration: number;
  level: 'beginner' | 'intermediate' | 'advanced';
  instructor: string;
  maxParticipants: number;
  skills: string;
  startDate: string;
  endDate: string;
  location: string;
  mode: 'online' | 'offline' | 'hybrid';
  cost: number;
}

export interface EnrollFormData {
  teamMember: string;
  program: string;
}

export interface CertFormData {
  teamMember: string;
  name: string;
  issuingOrganization: string;
  issueDate: string;
  expiryDate: string;
  credentialId: string;
  skills: string;
}

export interface SkillGapFormData {
  teamMember: string;
  department: string;
  position: string;
  requiredSkills: Array<{
    skill: string;
    level: number;
    priority: string;
  }>;
  currentSkills: Array<{
    skill: string;
    level: number;
  }>;
}
