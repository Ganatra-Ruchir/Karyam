import { Request, Response } from 'express';
import PolicyCategory from '../models/PolicyCategory';
import Policy from '../models/Policy';
import PolicyTemplate from '../models/PolicyTemplate';
import HRAuditLog from '../models/HRAuditLog';
import { escapeRegex } from '../utils/textSafety';

const sameNameFilter = (name: string) => ({ name: { $regex: new RegExp(`^${escapeRegex(name)}$`, 'i') } });

export const createPolicyCategory = async (req: Request, res: Response) => {
  try {
    const { name, description } = req.body;

    if (!name) {
      return res.status(400).json({ message: 'Category name is required' });
    }

    if (!(req as any).user || !(req as any).user._id) {
      return res.status(401).json({ message: 'User not authenticated' });
    }

    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ message: 'Category name is required' });
    }
    if (name.trim().length > 100) {
      return res.status(400).json({ message: 'Category name is too long' });
    }
    const existingCategory = await PolicyCategory.findOne(sameNameFilter(name.trim()));
    if (existingCategory) {
      return res.status(400).json({ message: 'Category already exists' });
    }

    const category = await PolicyCategory.create({
      name: name.trim(),
      description: typeof description === 'string' ? description.trim().slice(0, 500) : undefined,
      createdBy: (req as any).user._id
    });

    await HRAuditLog.create({
      action: 'policy_category_created',
      entityType: 'policy_category',
      entityId: category._id,
      performedBy: (req as any).user._id
    });

    res.status(201).json(category);
  } catch (error: any) {
    res.status(500).json({ message: 'Error creating category' });
  }
};

export const getAllPolicyCategories = async (req: Request, res: Response) => {
  try {
    const { isActive } = req.query;
    const filter: any = {};
    
    if (isActive !== undefined) {
      filter.isActive = isActive === 'true';
    }

    const categories = await PolicyCategory.find(filter)
      .populate('createdBy', 'name email')
      .sort({ name: 1 });
    
    res.json(categories);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching categories' });
  }
};

export const updatePolicyCategory = async (req: Request, res: Response) => {
  try {
    const { name, description, isActive } = req.body ?? {};
    const current = await PolicyCategory.findById(req.params.id);
    if (!current) {
      return res.status(404).json({ message: 'Category not found' });
    }

    const set: Record<string, unknown> = {};
    if (name !== undefined) {
      const trimmed = typeof name === 'string' ? name.trim() : '';
      if (!trimmed || trimmed.length > 100) return res.status(400).json({ message: 'A category name of up to 100 characters is required' });
      const clash = await PolicyCategory.findOne({ ...sameNameFilter(trimmed), _id: { $ne: current._id } });
      if (clash) return res.status(400).json({ message: 'Category already exists' });
      set.name = trimmed;
    }
    if (description !== undefined) set.description = typeof description === 'string' ? description.trim().slice(0, 500) : '';
    if (isActive !== undefined) set.isActive = isActive === true || isActive === 'true';

    const previousName = current.name;
    const category = await PolicyCategory.findByIdAndUpdate(current._id, { $set: set }, { new: true, runValidators: true });
    if (!category) {
      return res.status(404).json({ message: 'Category not found' });
    }

    // Policies and templates store the category by name; keep them attached on rename.
    if (set.name && set.name !== previousName) {
      await Promise.all([
        Policy.updateMany({ category: previousName }, { $set: { category: set.name } }),
        PolicyTemplate.updateMany({ category: previousName }, { $set: { category: set.name } }),
      ]);
    }

    await HRAuditLog.create({
      action: 'policy_category_updated',
      entityType: 'policy_category',
      entityId: category._id,
      performedBy: (req as any).user._id
    });

    res.json(category);
  } catch (error: any) {
    res.status(400).json({ message: 'Error updating category' });
  }
};

export const deletePolicyCategory = async (req: Request, res: Response) => {
  try {
    const existing = await PolicyCategory.findById(req.params.id).select('name');
    if (!existing) {
      return res.status(404).json({ message: 'Category not found' });
    }
    const inUse = await Policy.countDocuments({ category: existing.name });
    if (inUse > 0) {
      return res.status(409).json({ message: `${inUse} polic${inUse === 1 ? 'y uses' : 'ies use'} this category. Deactivate it instead.` });
    }

    const category = await PolicyCategory.findByIdAndDelete(existing._id);
    if (!category) {
      return res.status(404).json({ message: 'Category not found' });
    }

    await HRAuditLog.create({
      action: 'policy_category_deleted',
      entityType: 'policy_category',
      entityId: category._id,
      performedBy: (req as any).user._id
    });

    res.json({ message: 'Category deleted successfully' });
  } catch (error: any) {
    res.status(500).json({ message: 'Error deleting category' });
  }
};
