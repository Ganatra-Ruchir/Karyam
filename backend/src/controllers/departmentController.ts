import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Department from '../models/Department';
import TeamMember from '../models/TeamMember';
import Team from '../models/Team';
import { logger } from '../utils/logger';
import { MAX_PAGE_SIZE, createPaginatedResponse, getPaginationOptions } from '../utils/pagination';
import { searchRegex } from '../utils/textSafety';
import { recordHRAudit } from '../utils/hrAudit';
import { NAME_COLLATION, departmentMemberFilter } from '../services/orgStructureService';

const HEAD_SELECT = 'firstName lastName teamMemberId';
const PARENT_SELECT = 'name code';
const MEMBER_SELECT = 'firstName lastName teamMemberId position status';

// Parent walks are bounded so a pre-existing cycle in the data cannot hang a request.
const MAX_HIERARCHY_DEPTH = 50;

/** Carries an HTTP status out of a transaction callback so the outer handler can answer with it. */
class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const readString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const duplicateMessage = (error: unknown): string | null => {
  const e = error as { code?: number; keyPattern?: Record<string, unknown> } | null;
  if (!e || e.code !== 11000) return null;
  return e.keyPattern && 'name' in e.keyPattern
    ? 'A department with this name already exists'
    : 'A department with this code already exists';
};

/** Does walking up from `startId` reach `ancestorId`? */
const isWithinSubtree = async (startId: string, ancestorId: string): Promise<boolean> => {
  let cursor: string | null = startId;
  for (let hop = 0; hop < MAX_HIERARCHY_DEPTH && cursor; hop++) {
    if (cursor === ancestorId) return true;
    const node = await Department.findById(cursor)
      .select('parentDepartment')
      .lean<{ parentDepartment?: mongoose.Types.ObjectId } | null>();
    if (!node || !node.parentDepartment) return false;
    cursor = String(node.parentDepartment);
  }
  return false;
};

/** Another department already using this name, in any letter case. */
const nameTaken = async (name: string, exceptId?: string): Promise<boolean> => {
  const filter: Record<string, unknown> = { name };
  if (exceptId) filter._id = { $ne: exceptId };
  return !!(await Department.findOne(filter).collation(NAME_COLLATION).select('_id').lean());
};

/** The head must be someone currently working here. */
const readHead = async (raw: unknown): Promise<{ id?: mongoose.Types.ObjectId | null; error?: [number, string] }> => {
  const head = readString(raw);
  if (!head) return { id: null };
  if (!mongoose.Types.ObjectId.isValid(head)) return { error: [400, 'Invalid department head id'] };
  const member = await TeamMember.findOne({ _id: head, status: 'active' }).select('_id').lean();
  if (!member) return { error: [400, 'The department head must be an active team member'] };
  return { id: new mongoose.Types.ObjectId(head) };
};

/** Active member counts per department: id-linked rows plus legacy rows that carry only the name. */
async function memberCounts(departments: Array<{ _id: unknown; name: string }>): Promise<Map<string, number>> {
  const [byId, byName] = await Promise.all([
    TeamMember.aggregate([
      { $match: { status: 'active', departmentId: { $in: departments.map((d) => d._id) } } },
      { $group: { _id: '$departmentId', count: { $sum: 1 } } },
    ]),
    TeamMember.aggregate([
      {
        $match: {
          status: 'active',
          departmentId: null,
          department: { $in: departments.map((d) => d.name) },
        },
      },
      { $group: { _id: '$department', count: { $sum: 1 } } },
    ]),
  ]);
  const idCounts = new Map(byId.map((r: { _id: unknown; count: number }) => [String(r._id), r.count]));
  const nameCounts = new Map(byName.map((r: { _id: string; count: number }) => [r._id, r.count]));
  return new Map(
    departments.map((d) => [String(d._id), (idCounts.get(String(d._id)) ?? 0) + (nameCounts.get(d.name) ?? 0)]),
  );
}

export const listDepartments = async (req: Request, res: Response) => {
  try {
    const { isActive } = req.query;

    const filter: Record<string, unknown> = {};
    if (isActive === 'true') filter.isActive = true;
    if (isActive === 'false') filter.isActive = false;

    const pattern = searchRegex(req.query.search);
    if (pattern) {
      // `head` is a TeamMember ref, so resolve the matching team members first and match on ids.
      const heads = await TeamMember.find({ $or: [{ firstName: pattern }, { lastName: pattern }] })
        .select('_id')
        .limit(MAX_PAGE_SIZE)
        .lean();
      const or: Record<string, unknown>[] = [{ name: pattern }, { code: pattern }, { costCenter: pattern }];
      if (heads.length > 0) or.push({ head: { $in: heads.map((teamMember) => teamMember._id) } });
      filter.$or = or;
    }

    const departments = await Department.find(filter)
      .populate('head', HEAD_SELECT)
      .populate('parentDepartment', PARENT_SELECT)
      .sort({ name: 1 })
      .limit(MAX_PAGE_SIZE)
      .lean();

    const [counts, subRows] = await Promise.all([
      memberCounts(departments as Array<{ _id: unknown; name: string }>),
      Department.aggregate([
        { $match: { parentDepartment: { $ne: null } } },
        { $group: { _id: '$parentDepartment', count: { $sum: 1 } } }
      ])
    ]);
    const subCountById = new Map<string, number>(
      subRows.map((row: { _id: mongoose.Types.ObjectId; count: number }) => [String(row._id), row.count])
    );

    const data = departments.map((department) => ({
      ...department,
      // A populated ref reads back as null when the referenced document was deleted.
      head: department.head ?? null,
      parentDepartment: department.parentDepartment ?? null,
      memberCount: counts.get(String(department._id)) ?? 0,
      subDepartmentCount: subCountById.get(String(department._id)) ?? 0
    }));

    res.json({ success: true, data });
  } catch (error) {
    logger.error('Error listing departments', { error });
    res.status(500).json({ success: false, message: 'Error listing departments' });
  }
};

export const getDepartmentById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid department id' });
    }

    const department = await Department.findById(id)
      .populate('head', HEAD_SELECT)
      .populate('parentDepartment', PARENT_SELECT)
      .lean();
    if (!department) {
      return res.status(404).json({ success: false, message: 'Department not found' });
    }

    const [memberCount, subDepartmentCount] = await Promise.all([
      TeamMember.countDocuments({ status: 'active', ...departmentMemberFilter(department) }),
      Department.countDocuments({ parentDepartment: department._id })
    ]);

    res.json({
      success: true,
      data: {
        ...department,
        head: department.head ?? null,
        parentDepartment: department.parentDepartment ?? null,
        memberCount,
        subDepartmentCount
      }
    });
  } catch (error) {
    logger.error('Error fetching department', { error });
    res.status(500).json({ success: false, message: 'Error fetching department' });
  }
};

/** GET /departments/:id/members — who is in it. Names and role only. */
export const listDepartmentMembers = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid department id' });
    }
    const department = await Department.findById(id).select('_id name').lean();
    if (!department) {
      return res.status(404).json({ success: false, message: 'Department not found' });
    }
    const filter: Record<string, unknown> = { ...departmentMemberFilter(department) };
    if (req.query.includeInactive !== 'true') filter.status = 'active';

    const options = getPaginationOptions(req);
    const [rows, total] = await Promise.all([
      TeamMember.find(filter).select(MEMBER_SELECT).sort({ firstName: 1, lastName: 1 })
        .skip(options.skip).limit(options.limit).lean(),
      TeamMember.countDocuments(filter),
    ]);
    res.json({ success: true, ...createPaginatedResponse(rows, total, options) });
  } catch (error) {
    logger.error('Error listing department members', { error });
    res.status(500).json({ success: false, message: 'Error listing department members' });
  }
};

export const createDepartment = async (req: Request, res: Response) => {
  try {
    const name = readString(req.body?.name);
    if (!name) {
      return res.status(400).json({ success: false, message: 'Department name is required' });
    }
    const code = readString(req.body?.code).toUpperCase();
    if (!code) {
      return res.status(400).json({ success: false, message: 'Department code is required' });
    }
    if (await nameTaken(name)) {
      return res.status(409).json({ success: false, message: 'A department with this name already exists' });
    }

    const parentDepartment = readString(req.body?.parentDepartment);
    if (parentDepartment) {
      if (!mongoose.Types.ObjectId.isValid(parentDepartment)) {
        return res.status(400).json({ success: false, message: 'Invalid parent department id' });
      }
      const parent = await Department.findById(parentDepartment).select('_id').lean();
      if (!parent) {
        return res.status(404).json({ success: false, message: 'Parent department not found' });
      }
    }

    const head = await readHead(req.body?.head);
    if (head.error) return res.status(head.error[0]).json({ success: false, message: head.error[1] });

    const department = await Department.create({
      name,
      code,
      description: readString(req.body?.description) || undefined,
      costCenter: readString(req.body?.costCenter) || undefined,
      head: head.id ?? undefined,
      parentDepartment: parentDepartment ? new mongoose.Types.ObjectId(parentDepartment) : undefined,
      isActive: req.body?.isActive === undefined ? true : !!req.body.isActive
    });

    await recordHRAudit(req, {
      action: 'department_created',
      entityType: 'department',
      entityId: department._id,
      changes: { code },
    });
    res.status(201).json({ success: true, data: { ...department.toObject(), memberCount: 0, subDepartmentCount: 0 } });
  } catch (error) {
    const duplicate = duplicateMessage(error);
    if (duplicate) return res.status(409).json({ success: false, message: duplicate });
    logger.error('Error creating department', { error });
    res.status(500).json({ success: false, message: 'Error creating department' });
  }
};

export const updateDepartment = async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ success: false, message: 'Invalid department id' });
  }

  const session = await mongoose.startSession();
  try {
    const existing = await Department.findById(id).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Department not found' });
    }

    const update: Record<string, unknown> = {};

    if (req.body?.name !== undefined) {
      const name = readString(req.body.name);
      if (!name) {
        return res.status(400).json({ success: false, message: 'Department name is required' });
      }
      if (await nameTaken(name, id)) {
        return res.status(409).json({ success: false, message: 'A department with this name already exists' });
      }
      update.name = name;
    }

    if (req.body?.code !== undefined) {
      const code = readString(req.body.code).toUpperCase();
      if (!code) {
        return res.status(400).json({ success: false, message: 'Department code is required' });
      }
      update.code = code;
    }

    if (req.body?.description !== undefined) update.description = readString(req.body.description);
    if (req.body?.costCenter !== undefined) update.costCenter = readString(req.body.costCenter);
    if (req.body?.isActive !== undefined) update.isActive = !!req.body.isActive;

    if (req.body?.head !== undefined) {
      const head = await readHead(req.body.head);
      if (head.error) return res.status(head.error[0]).json({ success: false, message: head.error[1] });
      update.head = head.id ?? null;
    }

    if (req.body?.parentDepartment !== undefined) {
      const parentDepartment = readString(req.body.parentDepartment);
      if (!parentDepartment) {
        update.parentDepartment = null;
      } else {
        if (!mongoose.Types.ObjectId.isValid(parentDepartment)) {
          return res.status(400).json({ success: false, message: 'Invalid parent department id' });
        }
        const parent = await Department.findById(parentDepartment).select('_id').lean();
        if (!parent) {
          return res.status(404).json({ success: false, message: 'Parent department not found' });
        }
        if (await isWithinSubtree(parentDepartment, id)) {
          return res
            .status(400)
            .json({ success: false, message: 'That parent would create a circular department hierarchy' });
        }
        update.parentDepartment = new mongoose.Types.ObjectId(parentDepartment);
      }
    }

    const renamedTo = typeof update.name === 'string' && update.name !== existing.name ? update.name : null;
    let membersRenamed = 0;

    await session.withTransaction(async () => {
      if (Object.keys(update).length > 0) {
        await Department.updateOne({ _id: id }, { $set: update }, { session, runValidators: true });
      }
      if (renamedTo) {
        // Members carry the name alongside the id for the readers that group by
        // it. Rows that still carry only the old name are linked as they go.
        const result = await TeamMember.updateMany(
          departmentMemberFilter(existing),
          { $set: { department: renamedTo, departmentId: existing._id } },
          { session }
        );
        membersRenamed = result.modifiedCount ?? 0;
      }
    });

    if (Object.keys(update).length > 0) {
      await recordHRAudit(req, {
        action: 'department_updated',
        entityType: 'department',
        entityId: id,
        changes: { fields: Object.keys(update), ...(renamedTo ? { membersRenamed } : {}) },
      });
    }

    const department = await Department.findById(id)
      .populate('head', HEAD_SELECT)
      .populate('parentDepartment', PARENT_SELECT)
      .lean();
    if (!department) {
      return res.status(404).json({ success: false, message: 'Department not found' });
    }
    const memberCount = await TeamMember.countDocuments({ status: 'active', ...departmentMemberFilter(department) });

    res.json({
      success: true,
      data: {
        ...department,
        head: department.head ?? null,
        parentDepartment: department.parentDepartment ?? null,
        memberCount
      }
    });
  } catch (error) {
    const duplicate = duplicateMessage(error);
    if (duplicate) return res.status(409).json({ success: false, message: duplicate });
    logger.error('Error updating department', { error });
    res.status(500).json({ success: false, message: 'Error updating department' });
  } finally {
    session.endSession();
  }
};

export const deleteDepartment = async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ success: false, message: 'Invalid department id' });
  }

  const reassignTo = readString(req.query.reassignTo);
  if (reassignTo && !mongoose.Types.ObjectId.isValid(reassignTo)) {
    return res.status(400).json({ success: false, message: 'Invalid reassignment department id' });
  }
  if (reassignTo && reassignTo === id) {
    return res.status(400).json({ success: false, message: 'A department cannot be reassigned to itself' });
  }

  let moved = { members: 0, subDepartments: 0, teams: 0 };
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const department = await Department.findById(id).session(session).lean();
      if (!department) throw new HttpError(404, 'Department not found');

      // Everyone in it, active or not, so no record is left pointing at a deleted department.
      const members = departmentMemberFilter(department);
      const [memberCount, subDepartmentCount] = await Promise.all([
        TeamMember.countDocuments(members).session(session),
        Department.countDocuments({ parentDepartment: department._id }).session(session)
      ]);

      if (!reassignTo && (memberCount > 0 || subDepartmentCount > 0)) {
        throw new HttpError(
          409,
          'This department still has ' + memberCount + ' team member(s) and ' + subDepartmentCount +
            ' sub-department(s). Choose a department to reassign them to before deleting.'
        );
      }

      if (reassignTo) {
        const target = await Department.findById(reassignTo).session(session).lean();
        if (!target) throw new HttpError(404, 'Reassignment department not found');
        if (!target.isActive) throw new HttpError(400, 'Choose an active department to reassign to');

        // A direct sub-department can take over; it moves up to this one's parent.
        // Anything deeper would end up beneath its own new children.
        const isDirectChild = String(target.parentDepartment ?? '') === String(department._id);
        if (!isDirectChild && (await isWithinSubtree(String(target._id), String(department._id)))) {
          throw new HttpError(400, 'Choose a department outside this one, or one of its direct sub-departments');
        }
        if (isDirectChild) {
          await Department.updateOne(
            { _id: target._id },
            { $set: { parentDepartment: department.parentDepartment ?? null } },
            { session }
          );
        }

        const memberResult = await TeamMember.updateMany(
          members,
          { $set: { departmentId: target._id, department: target.name } },
          { session }
        );
        const childResult = await Department.updateMany(
          { parentDepartment: department._id, _id: { $ne: target._id } },
          { $set: { parentDepartment: target._id } },
          { session }
        );
        const teamResult = await Team.updateMany(
          { department: department._id },
          { $set: { department: target._id } },
          { session }
        );
        moved = {
          members: memberResult.modifiedCount ?? 0,
          subDepartments: (childResult.modifiedCount ?? 0) + (isDirectChild ? 1 : 0),
          teams: teamResult.modifiedCount ?? 0,
        };
      } else {
        // Teams only reference a department for grouping; they lose the link, not their members.
        const teamResult = await Team.updateMany(
          { department: department._id },
          { $unset: { department: 1 } },
          { session }
        );
        moved.teams = teamResult.modifiedCount ?? 0;
      }

      await Department.deleteOne({ _id: department._id }, { session });
    });

    await recordHRAudit(req, {
      action: 'department_deleted',
      entityType: 'department',
      entityId: id,
      changes: { reassignedTo: reassignTo || null, ...moved },
    });
    res.json({ success: true, data: null, message: 'Department deleted' });
  } catch (error) {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    logger.error('Error deleting department', { error });
    res.status(500).json({ success: false, message: 'Error deleting department' });
  } finally {
    session.endSession();
  }
};
