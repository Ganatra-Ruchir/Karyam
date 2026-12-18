import { Request, Response } from 'express';
import mongoose from 'mongoose';
import GeoFence from '../models/GeoFence';
import { GeoFenceService } from '../services/geoFenceService';
import { pickFields } from '../utils/pickFields';
import { logger } from '../utils/logger';

const FENCE_FIELDS = ['name', 'description', 'organizationId', 'locationId', 'type', 'center', 'radiusMeters', 'polygon', 'allowDirectAttendance', 'isActive'] as const;
const isId = (v: unknown) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

/** Allow-listed, normalised fence fields; ids must be real ids. */
function readFence(body: unknown): { data: Record<string, any> } | { error: string } {
  const data = pickFields(body, FENCE_FIELDS);
  for (const ref of ['organizationId', 'locationId'] as const) {
    if (data[ref] === '' || data[ref] === null) data[ref] = undefined;
    else if (data[ref] !== undefined && !isId(data[ref])) return { error: `${ref} is not a valid id` };
  }
  if (typeof data.name === 'string') data.name = data.name.trim().slice(0, 120);
  if (typeof data.description === 'string') data.description = data.description.trim().slice(0, 1000);
  if (data.center) data.center = { latitude: Number(data.center.latitude), longitude: Number(data.center.longitude) };
  if (data.radiusMeters !== undefined) data.radiusMeters = Number(data.radiusMeters);
  if (Array.isArray(data.polygon)) data.polygon = data.polygon.map((pt: unknown) => (Array.isArray(pt) ? [Number(pt[0]), Number(pt[1])] : pt));
  if (data.allowDirectAttendance !== undefined) data.allowDirectAttendance = data.allowDirectAttendance === true;
  if (data.isActive !== undefined) data.isActive = data.isActive === true;
  return { data };
}

export const listGeoFences = async (req: Request, res: Response) => {
  try {
    const { organizationId, locationId, isActive } = req.query;
    const filter: Record<string, any> = {};
    if (isId(organizationId)) filter.organizationId = organizationId;
    if (isId(locationId)) filter.locationId = locationId;
    if (isActive === 'true') filter.isActive = true;
    if (isActive === 'false') filter.isActive = false;
    res.json(await GeoFence.find(filter).sort({ createdAt: -1 }).limit(1000));
  } catch (error: any) {
    logger.error('Error listing geo fences', { error: error?.message });
    res.status(500).json({ message: 'Error listing geo fences' });
  }
};

export const getGeoFenceById = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
    const fence = await GeoFence.findById(req.params.id);
    if (!fence) return res.status(404).json({ message: 'Geo fence not found' });
    res.json(fence);
  } catch (error: any) {
    logger.error('Error fetching geo fence', { error: error?.message });
    res.status(500).json({ message: 'Error fetching geo fence' });
  }
};

export const createGeoFence = async (req: Request, res: Response) => {
  try {
    const parsed = readFence(req.body);
    if ('error' in parsed) return res.status(400).json({ message: parsed.error });
    try {
      GeoFenceService.validateFencePayload(parsed.data);
    } catch (validation: any) {
      return res.status(400).json({ message: validation.message });
    }
    const userId = req.user?._id;
    const doc = await GeoFence.create({
      allowDirectAttendance: true,
      isActive: true,
      ...parsed.data,
      createdBy: userId,
      updatedBy: userId,
    });
    res.status(201).json(doc);
  } catch (error: any) {
    logger.error('Error creating geo fence', { error: error?.message });
    res.status(500).json({ message: 'Error creating geo fence' });
  }
};

export const updateGeoFence = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
    const fence = await GeoFence.findById(req.params.id);
    if (!fence) return res.status(404).json({ message: 'Geo fence not found' });
    const parsed = readFence(req.body);
    if ('error' in parsed) return res.status(400).json({ message: parsed.error });
    try {
      GeoFenceService.validateFencePayload({ ...fence.toObject(), ...parsed.data });
    } catch (validation: any) {
      return res.status(400).json({ message: validation.message });
    }
    fence.set(parsed.data);
    fence.updatedBy = req.user?._id;
    await fence.save();
    res.json(fence);
  } catch (error: any) {
    logger.error('Error updating geo fence', { error: error?.message });
    res.status(500).json({ message: 'Error updating geo fence' });
  }
};

export const deleteGeoFence = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid id' });
    const fence = await GeoFence.findById(req.params.id);
    if (!fence) return res.status(404).json({ message: 'Geo fence not found' });
    // Soft delete keeps the history of where past check-ins were verified.
    fence.isActive = false;
    fence.updatedBy = req.user?._id;
    await fence.save();
    res.json({ message: 'Geo fence deactivated', id: fence._id });
  } catch (error: any) {
    logger.error('Error deleting geo fence', { error: error?.message });
    res.status(500).json({ message: 'Error deleting geo fence' });
  }
};

/** Is a point inside any active fence? Names only — the geometry stays with fence administrators. */
export const checkPointInGeoFences = async (req: Request, res: Response) => {
  try {
    const { latitude, longitude, accuracy } = req.body || {};
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return res.status(400).json({ message: 'latitude and longitude are required' });
    const result = await GeoFenceService.checkPointAgainstFences({
      latitude: lat,
      longitude: lng,
      accuracy: accuracy === undefined ? undefined : Number(accuracy),
    });
    res.json({
      inside: result.matches.length > 0,
      matches: result.matches.map(m => ({ name: m.name, allowDirectAttendance: m.allowDirectAttendance })),
    });
  } catch (error: any) {
    if (/Invalid (latitude|longitude)/.test(error?.message ?? '')) return res.status(400).json({ message: error.message });
    logger.error('Error checking geo fences', { error: error?.message });
    res.status(500).json({ message: 'Error checking geo fences' });
  }
};
