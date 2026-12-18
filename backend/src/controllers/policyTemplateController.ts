import { Request, Response } from 'express';
import PolicyTemplate from '../models/PolicyTemplate';
import HRAuditLog from '../models/HRAuditLog';

const stringList = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.map((v) => String(v ?? '').trim()).filter(Boolean).slice(0, 100) : [];

/** Templates only pre-fill broad audiences; member and group picks are made per policy. */
const templateAudience = (raw: any) => {
  const type = ['all', 'department', 'role'].includes(raw?.type) ? raw.type : 'all';
  return {
    type,
    departments: type === 'department' ? stringList(raw?.departments) : [],
    roles: type === 'role' ? stringList(raw?.roles) : [],
  };
};

export const createTemplate = async (req: Request, res: Response) => {
  try {
    const { name, description, category, content, defaultAcknowledgmentType, defaultGracePeriodDays, defaultTargetAudience, tags } = req.body;

    const template = await PolicyTemplate.create({
      name,
      description,
      category,
      content,
      defaultAcknowledgmentType,
      defaultGracePeriodDays,
      defaultTargetAudience: templateAudience(defaultTargetAudience),
      tags: stringList(tags),
      createdBy: (req as any).user._id
    });

    await HRAuditLog.create({
      action: 'policy_template_created',
      entityType: 'policy_template',
      entityId: template._id,
      performedBy: (req as any).user._id
    });

    res.status(201).json(template);
  } catch (error: any) {
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error creating template' });
  }
};

export const getAllTemplates = async (req: Request, res: Response) => {
  try {
    const { category, isActive } = req.query;
    const filter: any = {};
    
    if (category) filter.category = category;
    if (isActive !== undefined) filter.isActive = isActive === 'true';

    const templates = await PolicyTemplate.find(filter)
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 });
    
    res.json(templates);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching templates' });
  }
};

export const getTemplateById = async (req: Request, res: Response) => {
  try {
    const template = await PolicyTemplate.findById(req.params.id)
      .populate('createdBy', 'name email');
    
    if (!template) {
      return res.status(404).json({ message: 'Template not found' });
    }
    
    res.json(template);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching template' });
  }
};

export const updateTemplate = async (req: Request, res: Response) => {
  try {
    const { name, description, category, content, defaultAcknowledgmentType, defaultGracePeriodDays, defaultTargetAudience, tags, isActive } = req.body;
    
    const template = await PolicyTemplate.findByIdAndUpdate(
      req.params.id,
      {
        name,
        description,
        category,
        content,
        defaultAcknowledgmentType,
        defaultGracePeriodDays,
        ...(defaultTargetAudience !== undefined ? { defaultTargetAudience: templateAudience(defaultTargetAudience) } : {}),
        ...(tags !== undefined ? { tags: stringList(tags) } : {}),
        isActive
      },
      { new: true, runValidators: true }
    );

    if (!template) {
      return res.status(404).json({ message: 'Template not found' });
    }

    await HRAuditLog.create({
      action: 'policy_template_updated',
      entityType: 'policy_template',
      entityId: template._id,
      performedBy: (req as any).user._id
    });

    res.json(template);
  } catch (error: any) {
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error updating template' });
  }
};

export const deleteTemplate = async (req: Request, res: Response) => {
  try {
    const template = await PolicyTemplate.findById(req.params.id);
    if (!template) {
      return res.status(404).json({ message: 'Template not found' });
    }

    await template.deleteOne();

    await HRAuditLog.create({
      action: 'policy_template_deleted',
      entityType: 'policy_template',
      entityId: template._id,
      performedBy: (req as any).user._id
    });

    res.json({ message: 'Template deleted successfully' });
  } catch (error: any) {
    res.status(500).json({ message: 'Error deleting template' });
  }
};
