import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Project from '../models/Project';
import Budget from '../models/finance/Budget';
import { logger } from '../utils/logger';

const isId = (value: unknown): value is string =>
  typeof value === 'string' && mongoose.Types.ObjectId.isValid(value);

export const getProjectAssignedBudget = async (req: Request, res: Response) => {
  try {
    const { projectId } = req.params;

    const project = await Project.findById(projectId)
      .select('assignedBudget')
      .populate({
        path: 'assignedBudget',
        populate: { path: 'createdBy approvedBy', select: 'name email' },
      });

    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }

    res.json({ success: true, data: project.assignedBudget ?? null });
  } catch (error: any) {
    logger.error('Error getting project budget', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error getting project budget' });
  }
};

export const assignBudgetToProject = async (req: Request, res: Response) => {
  try {
    const { projectId } = req.params;
    const { budgetId } = req.body;
    if (!isId(budgetId)) {
      return res.status(400).json({ success: false, message: 'A valid budgetId is required' });
    }

    const project = await Project.findById(projectId).select('_id assignedBudget');
    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }

    // Claim the budget atomically: only an approved budget that is free (or
    // already this project's) can be taken, so two projects cannot both win it.
    const budget = await Budget.findOneAndUpdate(
      {
        _id: budgetId,
        status: { $in: ['approved', 'active'] },
        $or: [{ project: { $exists: false } }, { project: null }, { project: project._id }],
      },
      { $set: { project: project._id, type: 'project' } },
      { new: true },
    );
    if (!budget) {
      const exists = await Budget.exists({ _id: budgetId });
      return exists
        ? res.status(409).json({ success: false, message: 'Only an approved budget that is not assigned to another project can be assigned' })
        : res.status(404).json({ success: false, message: 'Budget not found' });
    }

    // Release the budget the project held before, if it is being replaced.
    if (project.assignedBudget && project.assignedBudget.toString() !== budget._id.toString()) {
      await Budget.updateOne(
        { _id: project.assignedBudget, project: project._id },
        { $unset: { project: 1 } },
      );
    }

    const updated = await Project.findByIdAndUpdate(
      project._id,
      { $set: { assignedBudget: budget._id, budget: budget.totalAmount } },
      { new: true },
    ).select('_id name assignedBudget budget');

    res.json({ success: true, message: 'Budget assigned successfully', data: updated });
  } catch (error: any) {
    logger.error('Error assigning budget', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error assigning budget' });
  }
};

export const unassignBudgetFromProject = async (req: Request, res: Response) => {
  try {
    const { projectId } = req.params;

    const project = await Project.findById(projectId).select('_id assignedBudget');
    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }

    if (project.assignedBudget) {
      await Budget.updateOne(
        { _id: project.assignedBudget, project: project._id },
        { $unset: { project: 1 } },
      );
    }

    const updated = await Project.findByIdAndUpdate(
      project._id,
      { $unset: { assignedBudget: 1 } },
      { new: true },
    ).select('_id name assignedBudget budget');

    res.json({ success: true, message: 'Budget unassigned successfully', data: updated });
  } catch (error: any) {
    logger.error('Error unassigning budget', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error unassigning budget' });
  }
};

export const getAvailableBudgets = async (_req: Request, res: Response) => {
  try {
    const budgets = await Budget.find({
      status: { $in: ['approved', 'active'] },
      $or: [{ project: { $exists: false } }, { project: null }],
    })
      .select('name fiscalYear totalAmount type status department')
      .sort({ createdAt: -1 })
      .lean();

    res.json({ success: true, data: budgets });
  } catch (error: any) {
    logger.error('Error getting available budgets', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error getting available budgets' });
  }
};
