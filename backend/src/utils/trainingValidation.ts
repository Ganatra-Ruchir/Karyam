import Joi from 'joi';

export const trainingProgramSchema = Joi.object({
  title: Joi.string().required().min(3).max(200).trim(),
  description: Joi.string().required().min(10).max(2000).trim(),
  category: Joi.string().required().trim(),
  duration: Joi.number().required().min(1).max(1000),
  level: Joi.string().valid('beginner', 'intermediate', 'advanced').required(),
  instructor: Joi.string().required().trim(),
  maxParticipants: Joi.number().min(1).max(500).default(30),
  skills: Joi.array().items(Joi.string().trim()).min(1),
  startDate: Joi.date().required().iso(),
  endDate: Joi.date().required().iso().greater(Joi.ref('startDate')),
  location: Joi.string().required().trim(),
  mode: Joi.string().valid('online', 'offline', 'hybrid').required(),
  cost: Joi.number().min(0).default(0),
  materials: Joi.array().items(Joi.string()),
  prerequisites: Joi.array().items(Joi.string()),
  status: Joi.string().valid('scheduled', 'ongoing', 'completed', 'cancelled').default('scheduled'),
});

export const enrollmentSchema = Joi.object({
  teamMember: Joi.string().required().regex(/^[0-9a-fA-F]{24}$/),
  program: Joi.string().required().regex(/^[0-9a-fA-F]{24}$/),
  enrollmentDate: Joi.date().iso().default(Date.now),
  status: Joi.string().valid('enrolled', 'in-progress', 'completed', 'dropped', 'failed').default('enrolled'),
  progress: Joi.number().min(0).max(100).default(0),
  completionDate: Joi.date().iso().optional(),
  score: Joi.number().min(0).max(100).optional(),
  feedback: Joi.string().max(1000).optional(),
});

export const updateEnrollmentSchema = Joi.object({
  status: Joi.string().valid('enrolled', 'in-progress', 'completed', 'dropped', 'failed').optional(),
  progress: Joi.number().min(0).max(100).optional(),
  completionDate: Joi.date().iso().optional(),
  score: Joi.number().min(0).max(100).optional(),
  feedback: Joi.string().max(1000).optional(),
});

export const certificationSchema = Joi.object({
  teamMember: Joi.string().required().regex(/^[0-9a-fA-F]{24}$/),
  name: Joi.string().required().min(3).max(200).trim(),
  issuingOrganization: Joi.string().required().min(2).max(200).trim(),
  issueDate: Joi.date().required().iso(),
  expiryDate: Joi.date().iso().greater(Joi.ref('issueDate')).optional(),
  credentialId: Joi.string().max(100).optional(),
  verificationUrl: Joi.string().uri().optional(),
  status: Joi.string().valid('active', 'expired', 'revoked').default('active'),
  skills: Joi.array().items(Joi.string().trim()).min(1),
  attachments: Joi.array().items(Joi.string()).optional(),
});

export const skillGapSchema = Joi.object({
  teamMember: Joi.string().required().regex(/^[0-9a-fA-F]{24}$/),
  department: Joi.string().required().trim(),
  position: Joi.string().required().trim(),
  requiredSkills: Joi.array().items(
    Joi.object({
      skill: Joi.string().required().trim(),
      level: Joi.number().required().min(1).max(5),
      priority: Joi.string().valid('high', 'medium', 'low').required(),
    })
  ).min(1).required(),
  currentSkills: Joi.array().items(
    Joi.object({
      skill: Joi.string().required().trim(),
      level: Joi.number().required().min(1).max(5),
    })
  ).min(1).required(),
  assessmentDate: Joi.date().iso().default(Date.now),
  nextReviewDate: Joi.date().iso().optional(),
  status: Joi.string().valid('identified', 'in-progress', 'closed').default('identified'),
});

export const querySchema = Joi.object({
  page: Joi.number().min(1).default(1),
  limit: Joi.number().min(1).max(100).default(10),
  sortBy: Joi.string().optional(),
  sortOrder: Joi.string().valid('asc', 'desc').default('desc'),
  search: Joi.string().optional(),
  status: Joi.string().optional(),
  category: Joi.string().optional(),
  mode: Joi.string().optional(),
  teamMember: Joi.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
  program: Joi.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
  department: Joi.string().optional(),
  startDate: Joi.date().iso().optional(),
  endDate: Joi.date().iso().optional(),
});
