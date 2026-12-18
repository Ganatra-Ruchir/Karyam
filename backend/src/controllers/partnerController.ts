// Path: backend/src/controllers/partnerController.ts

import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Partner from '../models/Partner';
import Project from '../models/Project';
import { logger } from '../utils/logger';
import { pickFields } from '../utils/pickFields';
import { escapeRegex, searchRegex } from '../utils/textSafety';

/**
 * Profile fields a client may set. Purchase-history and loyalty counters
 * (totalOrders, totalSpent, lastPurchaseDate, loyaltyPoints) and the derived
 * creditStatus are system-maintained and never accepted from a request body.
 */
const PARTNER_FIELDS = [
  'name', 'email', 'phone', 'address', 'contactPerson', 'designation', 'partnerType',
  'category', 'panNumber', 'gstNumber', 'taxId', 'notes', 'active', 'tags', 'creditLimit',
] as const;
const ADDRESS_FIELDS = ['street', 'city', 'state', 'zipCode', 'country'] as const;
const PARTNER_TYPES = ['regular', 'wholesale', 'vip'];
const SORT_FIELDS = new Set(['createdAt', 'updatedAt', 'name', 'email', 'partnerType', 'category', 'totalOrders', 'lastPurchaseDate']);
const TEXT_FIELDS = ['name', 'email', 'phone', 'contactPerson', 'designation', 'panNumber', 'gstNumber', 'taxId', 'notes'] as const;
const MAX_LIMIT = 100;
const MAX_TAGS = 50;
const MAX_TAG_LENGTH = 50;

const isValidId = (id: unknown): id is string => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);

const toInt = (value: unknown, fallback: number, min: number, max: number): number => {
  const parsed = parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
};

const toBoolean = (value: unknown): boolean | null => {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return null;
};

/** Trimmed, de-duplicated, length-capped tags, or an error message. */
const normalizeTags = (raw: unknown): { tags: string[] } | { error: string } => {
  if (!Array.isArray(raw)) return { error: 'Tags must be provided as a list' };
  const tags = [...new Set(raw
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.trim())
    .filter(Boolean))];
  if (tags.length > MAX_TAGS) return { error: `A partner can have at most ${MAX_TAGS} tags` };
  if (tags.some((t) => t.length > MAX_TAG_LENGTH)) return { error: `Tags can be at most ${MAX_TAG_LENGTH} characters` };
  return { tags };
};

/**
 * Validate and normalise the allowlisted fields of a create/update body.
 * Returns the values to write, with `address` flattened to dotted paths on
 * update so a partial address does not wipe the rest.
 */
const normalizePartnerBody = (
  body: unknown,
  { partial }: { partial: boolean },
): { data: Record<string, unknown> } | { error: string } => {
  const picked = pickFields(body, PARTNER_FIELDS);
  const data: Record<string, unknown> = {};

  for (const field of TEXT_FIELDS) {
    const value = picked[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') return { error: `${field} must be text` };
    data[field] = value.trim();
  }

  if (picked.address !== undefined) {
    if (!picked.address || typeof picked.address !== 'object' || Array.isArray(picked.address)) {
      return { error: 'address must be an object' };
    }
    const address = pickFields(picked.address, ADDRESS_FIELDS);
    for (const key of ADDRESS_FIELDS) {
      const value = address[key];
      if (value === undefined) continue;
      if (typeof value !== 'string') return { error: `address.${key} must be text` };
      if (partial) data[`address.${key}`] = value.trim();
      else address[key] = value.trim();
    }
    if (!partial) data.address = address;
  }

  if (picked.partnerType !== undefined) {
    if (!PARTNER_TYPES.includes(picked.partnerType)) return { error: 'Invalid partner type' };
    data.partnerType = picked.partnerType;
  }
  if (picked.category !== undefined) data.category = picked.category;

  if (picked.active !== undefined) {
    const active = toBoolean(picked.active);
    if (active === null) return { error: 'active must be true or false' };
    data.active = active;
  }

  if (picked.creditLimit !== undefined && picked.creditLimit !== null && picked.creditLimit !== '') {
    const limit = Number(picked.creditLimit);
    if (!Number.isFinite(limit) || limit < 0) return { error: 'Credit limit must be zero or more' };
    data.creditLimit = Math.round(limit * 100) / 100;
  }

  if (picked.tags !== undefined) {
    const result = normalizeTags(picked.tags);
    if ('error' in result) return result;
    data.tags = result.tags;
  }

  if (!partial) {
    const address = data.address as Record<string, unknown> | undefined;
    if (!data.name || !data.email || !data.phone || !address) {
      return { error: 'Name, email, phone and address are required' };
    }
  }
  return { data };
};

const validationResponse = (res: Response, error: any) => {
  const errors = Object.values(error.errors ?? {}).map((err: any) => err.message);
  return res.status(400).json({ message: 'Validation error', errors });
};

// Get all partners with pagination, sorting, and filtering
export const getAllPartners = async (req: Request, res: Response) => {
  try {
    const { type, search, active, city, country, tags, startDate, endDate, sort, order } = req.query;
    const query: Record<string, unknown> = {};

    if (typeof type === 'string' && PARTNER_TYPES.includes(type)) query.partnerType = type;
    const activeFilter = toBoolean(active);
    if (activeFilter !== null) query.active = activeFilter;

    const cityPattern = searchRegex(city);
    if (cityPattern) query['address.city'] = cityPattern;
    // Country comes from a picker of existing values, so it is matched whole.
    if (typeof country === 'string' && country.trim()) {
      query['address.country'] = new RegExp(`^${escapeRegex(country.trim().slice(0, 100))}$`, 'i');
    }
    if (typeof tags === 'string' && tags.trim()) query.tags = tags.trim().slice(0, MAX_TAG_LENGTH);

    const created: Record<string, Date> = {};
    const from = typeof startDate === 'string' && startDate ? new Date(startDate) : null;
    const to = typeof endDate === 'string' && endDate ? new Date(endDate) : null;
    if (from && !Number.isNaN(from.getTime())) created.$gte = from;
    if (to && !Number.isNaN(to.getTime())) created.$lte = new Date(to.getTime() + 24 * 60 * 60 * 1000 - 1);
    if (Object.keys(created).length) query.createdAt = created;

    const pattern = searchRegex(search);
    if (pattern) {
      query.$or = [
        { name: pattern },
        { email: pattern },
        { phone: pattern },
        { 'address.city': pattern },
        { 'address.country': pattern },
        { contactPerson: pattern },
        { designation: pattern },
      ];
    }

    const pageNum = toInt(req.query.page, 1, 1, 100000);
    const limitNum = toInt(req.query.limit, 20, 1, MAX_LIMIT);
    const sortField = typeof sort === 'string' && SORT_FIELDS.has(sort) ? sort : 'createdAt';
    const sortOption: Record<string, 1 | -1> = { [sortField]: order === 'asc' ? 1 : -1 };
    if (sortField !== 'createdAt') sortOption._id = 1;

    const [partners, totalPartners] = await Promise.all([
      Partner.find(query).sort(sortOption).skip((pageNum - 1) * limitNum).limit(limitNum).lean(),
      Partner.countDocuments(query),
    ]);

    res.status(200).json({
      data: partners,
      pagination: {
        total: totalPartners,
        page: pageNum,
        limit: limitNum,
        pages: Math.max(1, Math.ceil(totalPartners / limitNum)),
      },
    });
  } catch (error) {
    logger.error('Error fetching partners', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching partners' });
  }
};

// Get partner by ID
export const getPartnerById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid partner ID format' });

    const partner = await Partner.findById(id).lean();
    if (!partner) return res.status(404).json({ message: 'Partner not found' });
    res.status(200).json(partner);
  } catch (error) {
    logger.error('Error fetching partner', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching partner' });
  }
};

/**
 * Projects this partner leads or collaborates on — every one of them, paged.
 * Summary fields only: no budget, spend or finance, since partner pages are
 * open to everyone signed in.
 */
export const getPartnerProjects = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid partner ID format' });
    if (!(await Partner.exists({ _id: id }))) return res.status(404).json({ message: 'Partner not found' });

    const partnerId = new mongoose.Types.ObjectId(id);
    const query = { $or: [{ partner: partnerId }, { collaboratingPartners: partnerId }] };
    const pageNum = toInt(req.query.page, 1, 1, 100000);
    const limitNum = toInt(req.query.limit, 20, 1, MAX_LIMIT);

    const [projects, total] = await Promise.all([
      Project.find(query)
        .select('name status priority startDate endDate isOngoing isArchived partner manager')
        .populate('manager', 'firstName lastName')
        .sort({ isArchived: 1, startDate: -1, _id: 1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Project.countDocuments(query),
    ]);

    res.status(200).json({
      data: projects.map((p: any) => ({
        _id: p._id,
        name: p.name,
        status: p.status,
        priority: p.priority,
        startDate: p.startDate,
        endDate: p.endDate,
        isOngoing: p.isOngoing,
        isArchived: !!p.isArchived,
        role: String(p.partner) === id ? 'lead' : 'collaborating',
        manager: p.manager ? `${p.manager.firstName ?? ''} ${p.manager.lastName ?? ''}`.trim() : null,
      })),
      pagination: { total, page: pageNum, limit: limitNum, pages: Math.max(1, Math.ceil(total / limitNum)) },
    });
  } catch (error) {
    logger.error('Error fetching partner projects', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching partner projects' });
  }
};

// Create a new partner
export const createPartner = async (req: Request, res: Response) => {
  try {
    const result = normalizePartnerBody(req.body, { partial: false });
    if ('error' in result) return res.status(400).json({ message: result.error });

    const email = String(result.data.email).toLowerCase();
    if (await Partner.exists({ email })) return res.status(409).json({ message: 'Email already in use' });

    const savedPartner = await new Partner(result.data).save();
    res.status(201).json(savedPartner);
  } catch (error: any) {
    if (error?.name === 'ValidationError') return validationResponse(res, error);
    if (error?.code === 11000) return res.status(409).json({ message: 'Email already in use' });
    logger.error('Error creating partner', { error: error?.message });
    res.status(500).json({ message: 'Error creating partner' });
  }
};

// Update partner
export const updatePartner = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid partner ID format' });

    const result = normalizePartnerBody(req.body, { partial: true });
    if ('error' in result) return res.status(400).json({ message: result.error });
    if (Object.keys(result.data).length === 0) return res.status(400).json({ message: 'Nothing to update' });

    if (result.data.email) {
      const clash = await Partner.exists({ email: String(result.data.email).toLowerCase(), _id: { $ne: id } });
      if (clash) return res.status(409).json({ message: 'Email already in use by another partner' });
    }

    const updatedPartner = await Partner.findByIdAndUpdate(id, { $set: result.data }, { new: true, runValidators: true });
    if (!updatedPartner) return res.status(404).json({ message: 'Partner not found' });
    res.status(200).json(updatedPartner);
  } catch (error: any) {
    if (error?.name === 'ValidationError') return validationResponse(res, error);
    if (error?.code === 11000) return res.status(409).json({ message: 'Email already in use by another partner' });
    logger.error('Error updating partner', { error: error?.message });
    res.status(500).json({ message: 'Error updating partner' });
  }
};

/**
 * Delete a partner — refused while any project (archived ones included)
 * still points at it, so no project is left referencing a partner that no
 * longer exists. Deactivating is the way to retire such a partner.
 */
export const deletePartner = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid partner ID format' });

    const partnerId = new mongoose.Types.ObjectId(id);
    const linked = await Project.countDocuments({ $or: [{ partner: partnerId }, { collaboratingPartners: partnerId }] });
    if (linked > 0) {
      return res.status(409).json({
        message: `This partner is linked to ${linked} project${linked === 1 ? '' : 's'}. Remove it from those projects or deactivate the partner instead.`,
        linkedProjects: linked,
      });
    }

    const partner = await Partner.findByIdAndDelete(id);
    if (!partner) return res.status(404).json({ message: 'Partner not found' });
    res.status(200).json({ message: 'Partner deleted successfully' });
  } catch (error) {
    logger.error('Error deleting partner', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error deleting partner' });
  }
};

// Get partners by type
export const getPartnersByType = async (req: Request, res: Response) => {
  try {
    const { type } = req.params;
    if (!PARTNER_TYPES.includes(type)) return res.status(400).json({ message: 'Invalid partner type' });

    const partners = await Partner.find({ partnerType: type }).sort({ createdAt: -1 }).limit(500).lean();
    res.status(200).json(partners);
  } catch (error) {
    logger.error('Error fetching partners by type', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching partners by type' });
  }
};

// Search partners
export const searchPartners = async (req: Request, res: Response) => {
  try {
    const pattern = searchRegex(req.query.q);
    if (!pattern) return res.status(400).json({ message: 'Search query is required' });

    const partners = await Partner.find({
      $or: [
        { name: pattern },
        { email: pattern },
        { phone: pattern },
        { 'address.city': pattern },
        { 'address.state': pattern },
        { 'address.country': pattern },
        { contactPerson: pattern },
        { designation: pattern },
      ],
    }).sort({ createdAt: -1 }).limit(MAX_LIMIT).lean();

    res.status(200).json(partners);
  } catch (error) {
    logger.error('Error searching partners', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error searching partners' });
  }
};

// Get partner stats
export const getPartnerStats = async (_req: Request, res: Response) => {
  try {
    const stats = await Partner.aggregate([
      {
        $facet: {
          totalCount: [{ $count: 'count' }],
          activeCount: [{ $match: { active: true } }, { $count: 'count' }],
          inactiveCount: [{ $match: { active: false } }, { $count: 'count' }],
          byType: [{ $group: { _id: '$partnerType', count: { $sum: 1 } } }],
          byCountry: [
            { $group: { _id: '$address.country', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 5 },
          ],
          recentlyAdded: [
            { $sort: { createdAt: -1 } },
            { $limit: 5 },
            { $project: { name: 1, email: 1, phone: 1, partnerType: 1, createdAt: 1 } },
          ],
        },
      },
    ]);

    res.status(200).json({
      totalCount: stats[0].totalCount[0]?.count || 0,
      activeCount: stats[0].activeCount[0]?.count || 0,
      inactiveCount: stats[0].inactiveCount[0]?.count || 0,
      byType: stats[0].byType,
      byCountry: stats[0].byCountry,
      recentlyAdded: stats[0].recentlyAdded,
    });
  } catch (error) {
    logger.error('Error fetching partner statistics', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching partner statistics' });
  }
};

// Add tags to partner
export const addPartnerTags = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid partner ID format' });
    const result = normalizeTags(req.body?.tags);
    if ('error' in result) return res.status(400).json({ message: result.error });

    const partner = await Partner.findById(id).select('tags');
    if (!partner) return res.status(404).json({ message: 'Partner not found' });

    const merged = [...new Set([...(partner.tags || []), ...result.tags])];
    if (merged.length > MAX_TAGS) return res.status(400).json({ message: `A partner can have at most ${MAX_TAGS} tags` });

    const updatedPartner = await Partner.findByIdAndUpdate(id, { $set: { tags: merged } }, { new: true });
    res.status(200).json(updatedPartner);
  } catch (error) {
    logger.error('Error adding tags to partner', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error adding tags to partner' });
  }
};

// Remove tags from partner
export const removePartnerTags = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid partner ID format' });
    const result = normalizeTags(req.body?.tags);
    if ('error' in result) return res.status(400).json({ message: result.error });

    const updatedPartner = await Partner.findByIdAndUpdate(id, { $pull: { tags: { $in: result.tags } } }, { new: true });
    if (!updatedPartner) return res.status(404).json({ message: 'Partner not found' });
    res.status(200).json(updatedPartner);
  } catch (error) {
    logger.error('Error removing tags from partner', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error removing tags from partner' });
  }
};

// Update partner status (active/inactive)
export const updatePartnerStatus = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: 'Invalid partner ID format' });
    const active = toBoolean(req.body?.active);
    if (active === null) return res.status(400).json({ message: 'active must be true or false' });

    const updatedPartner = await Partner.findByIdAndUpdate(id, { $set: { active } }, { new: true });
    if (!updatedPartner) return res.status(404).json({ message: 'Partner not found' });
    res.status(200).json(updatedPartner);
  } catch (error) {
    logger.error('Error updating partner status', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error updating partner status' });
  }
};

// Get partners by tag
export const getPartnersByTag = async (req: Request, res: Response) => {
  try {
    const tag = typeof req.params.tag === 'string' ? req.params.tag.trim() : '';
    if (!tag || tag.length > MAX_TAG_LENGTH) return res.status(400).json({ message: 'Invalid tag' });

    const partners = await Partner.find({ tags: tag }).sort({ createdAt: -1 }).limit(500).lean();
    res.status(200).json(partners);
  } catch (error) {
    logger.error('Error fetching partners by tag', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching partners by tag' });
  }
};
