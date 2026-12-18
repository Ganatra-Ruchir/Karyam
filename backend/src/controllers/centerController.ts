import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Center from '../models/Center';
import Project from '../models/Project';
import { logger } from '../utils/logger';

/**
 * Centres, and the sub-units at them, under a project.
 *
 * The organisation's structure lives here and only here — the requirement is
 * that it is managed in Organization Setup rather than duplicated in the
 * Projects section. Projects themselves are the existing Project collection, so
 * there is one notion of a project across the app; a centre points at one.
 */

/** Sub-units off the wire, or a message saying what is wrong with them. */
const parseSubUnits = (raw: unknown): { subUnits?: Array<{ type: string; count: number; notes?: string }>; error?: string } => {
  if (raw === undefined) return {};
  if (!Array.isArray(raw)) return { error: 'subUnits must be an array' };

  const subUnits: Array<{ type: string; count: number; notes?: string }> = [];
  const seen = new Set<string>();

  for (const entry of raw) {
    const type = typeof entry?.type === 'string' ? entry.type.trim() : '';
    if (!type) return { error: 'Every sub-unit needs a type' };

    // Two rows of one type at one centre would be added together everywhere they
    // are read, so the duplicate is refused rather than silently summed.
    const key = type.toLowerCase();
    if (seen.has(key)) return { error: `"${type}" is listed twice — give it a single row with the total count` };
    seen.add(key);

    const count = Number(entry?.count);
    if (!Number.isInteger(count) || count < 1) {
      return { error: `The count for "${type}" must be a whole number of at least 1` };
    }

    const notes = typeof entry?.notes === 'string' ? entry.notes.trim() : undefined;
    subUnits.push({ type, count, ...(notes ? { notes } : {}) });
  }

  return { subUnits };
};

/**
 * Every project that has centres, or all of them.
 *
 * Returns the tree the screen draws: projects, their centres, and a per-project
 * roll-up of sub-units by type, computed here so the client is not adding up
 * counts and reaching a different total from the server.
 */
export const getOrganizationStructure = async (req: Request, res: Response) => {
  try {
    const projects = await Project.find({ status: { $ne: 'cancelled' } })
      .select('name status')
      .sort({ name: 1 })
      .lean();

    const centers = await Center.find({ isActive: true })
      .sort({ name: 1 })
      .lean();

    const byProject = new Map<string, typeof centers>();
    for (const center of centers) {
      const key = center.project.toString();
      if (!byProject.has(key)) byProject.set(key, []);
      byProject.get(key)!.push(center);
    }

    const data = projects.map(project => {
      const projectCenters = byProject.get(project._id.toString()) ?? [];

      // Sub-unit totals by type across the project's centres. This is the figure
      // people quote ("3 salons"), and deriving it rather than storing it is
      // what stops the headline and the breakdown drifting apart.
      const totals = new Map<string, number>();
      for (const center of projectCenters) {
        for (const unit of center.subUnits ?? []) {
          totals.set(unit.type, (totals.get(unit.type) ?? 0) + unit.count);
        }
      }

      return {
        _id: project._id,
        name: project.name,
        status: project.status,
        centerCount: projectCenters.length,
        subUnitTotals: [...totals.entries()]
          .map(([type, count]) => ({ type, count }))
          .sort((a, b) => a.type.localeCompare(b.type)),
        centers: projectCenters,
      };
    });

    res.json({ success: true, data });
  } catch (error: any) {
    logger.error(`Error building organization structure: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not load the organisation structure' });
  }
};

export const createCenter = async (req: Request, res: Response) => {
  try {
    const { project, name, code, address, city, state, country } = req.body;

    if (!mongoose.Types.ObjectId.isValid(project ?? '')) {
      return res.status(400).json({ success: false, message: 'A valid project is required' });
    }
    if (!(await Project.exists({ _id: project }))) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ success: false, message: 'The centre needs a name' });
    }

    const { subUnits, error } = parseSubUnits(req.body.subUnits);
    if (error) return res.status(400).json({ success: false, message: error });

    const center = await Center.create({
      project,
      name: name.trim(),
      code,
      address,
      city,
      state,
      country,
      subUnits: subUnits ?? [],
      createdBy: (req as any).user?._id,
    });

    res.status(201).json({ success: true, data: center });
  } catch (error: any) {
    // The {project, name} unique index: the same locality twice under one
    // project would split its facilities and make every total wrong.
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'That project already has a centre with this name',
      });
    }
    logger.error(`Error creating centre: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not create the centre' });
  }
};

export const updateCenter = async (req: Request, res: Response) => {
  try {
    const center = await Center.findById(req.params.id);
    if (!center) return res.status(404).json({ success: false, message: 'Centre not found' });

    if (req.body.name !== undefined) {
      if (typeof req.body.name !== 'string' || !req.body.name.trim()) {
        return res.status(400).json({ success: false, message: 'The centre needs a name' });
      }
      center.name = req.body.name.trim();
    }

    for (const field of ['code', 'address', 'city', 'state', 'country'] as const) {
      // An explicit empty string clears the field, which `||` would refuse.
      if (req.body[field] !== undefined) center[field] = req.body[field];
    }

    if (req.body.subUnits !== undefined) {
      const { subUnits, error } = parseSubUnits(req.body.subUnits);
      if (error) return res.status(400).json({ success: false, message: error });
      center.subUnits = subUnits as any;
    }

    if (req.body.isActive !== undefined) center.isActive = !!req.body.isActive;

    await center.save();
    res.json({ success: true, data: center });
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'That project already has a centre with this name',
      });
    }
    logger.error(`Error updating centre: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not update the centre' });
  }
};

export const deleteCenter = async (req: Request, res: Response) => {
  try {
    const center = await Center.findByIdAndDelete(req.params.id);
    if (!center) return res.status(404).json({ success: false, message: 'Centre not found' });
    res.json({ success: true, message: `Removed ${center.name}` });
  } catch (error: any) {
    logger.error(`Error deleting centre: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not remove the centre' });
  }
};
