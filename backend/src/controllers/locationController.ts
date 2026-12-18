import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Location from '../models/Location';
import GeoFence from '../models/GeoFence';
import TeamMember from '../models/TeamMember';
import { logger } from '../utils/logger';
import { MAX_PAGE_SIZE, createPaginatedResponse, getPaginationOptions } from '../utils/pagination';
import { searchRegex } from '../utils/textSafety';
import { recordHRAudit } from '../utils/hrAudit';
import { isValidTimeZone } from '../services/orgStructureService';

const PARENT_SELECT = 'name code';
const MEMBER_SELECT = 'firstName lastName teamMemberId position status';
const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

const LOCATION_TYPES = ['office', 'branch', 'region', 'state', 'country'] as const;
type LocationType = typeof LOCATION_TYPES[number];

// Parent walks are bounded so a pre-existing cycle in the data cannot hang a request.
const MAX_HIERARCHY_DEPTH = 50;

/** Carries an HTTP status out of a transaction callback so the outer handler can answer with it. */
class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const readString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const isLocationType = (value: string): value is LocationType =>
  (LOCATION_TYPES as readonly string[]).includes(value);

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: number }).code === 11000;

/** Does walking up from `startId` reach `ancestorId`? */
const isWithinSubtree = async (startId: string, ancestorId: string): Promise<boolean> => {
  let cursor: string | null = startId;
  for (let hop = 0; hop < MAX_HIERARCHY_DEPTH && cursor; hop++) {
    if (cursor === ancestorId) return true;
    const node = await Location.findById(cursor)
      .select('parentLocation')
      .lean<{ parentLocation?: mongoose.Types.ObjectId } | null>();
    if (!node || !node.parentLocation) return false;
    cursor = String(node.parentLocation);
  }
  return false;
};

/** Active members per location id. Membership is TeamMember.locationId. */
const memberCountsByLocation = async (ids?: mongoose.Types.ObjectId[]): Promise<Map<string, number>> => {
  const match: Record<string, unknown> = { status: 'active', locationId: ids ? { $in: ids } : { $ne: null } };
  const rows = await TeamMember.aggregate([
    { $match: match },
    { $group: { _id: '$locationId', count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row: { _id: mongoose.Types.ObjectId; count: number }) => [String(row._id), row.count]));
};

/** The legacy `teamMembers` array was never written; responses never carry it. */
const present = (location: Record<string, any>, extra: Record<string, unknown>) => {
  const { teamMembers: _unused, ...rest } = location;
  return { ...rest, parentLocation: location.parentLocation ?? null, ...extra };
};

/** Timezone from a body: a valid IANA zone, the default when absent (on create), or an error message. */
const readTimeZone = (value: unknown, defaultWhenMissing: boolean): { value?: string; error?: string } => {
  const raw = readString(value);
  if (!raw) return defaultWhenMissing ? { value: DEFAULT_TIME_ZONE } : { error: 'Location timezone is required' };
  if (!isValidTimeZone(raw)) {
    return { error: `"${raw}" is not a recognised time zone. Use an IANA name such as Asia/Kolkata.` };
  }
  return { value: raw };
};

export const listLocations = async (req: Request, res: Response) => {
  try {
    const type = readString(req.query.type);
    const { isActive } = req.query;

    const filter: Record<string, unknown> = {};
    if (isActive === 'true') filter.isActive = true;
    if (isActive === 'false') filter.isActive = false;
    if (type) {
      if (!isLocationType(type)) {
        return res.status(400).json({ success: false, message: 'Invalid location type' });
      }
      filter.type = type;
    }

    const pattern = searchRegex(req.query.search);
    if (pattern) {
      filter.$or = [
        { name: pattern },
        { code: pattern },
        { 'address.city': pattern },
        { 'address.country': pattern }
      ];
    }

    const locations = await Location.find(filter)
      .populate('parentLocation', PARENT_SELECT)
      .sort({ name: 1 })
      .limit(MAX_PAGE_SIZE)
      .lean();

    const [subRows, fenceRows, memberCounts] = await Promise.all([
      Location.aggregate([
        { $match: { parentLocation: { $ne: null } } },
        { $group: { _id: '$parentLocation', count: { $sum: 1 } } }
      ]),
      GeoFence.aggregate([
        { $match: { isActive: true, locationId: { $ne: null } } },
        { $group: { _id: '$locationId', count: { $sum: 1 } } }
      ]),
      memberCountsByLocation(locations.map((l) => l._id as mongoose.Types.ObjectId)),
    ]);

    const subCountById = new Map<string, number>(
      subRows.map((row: { _id: mongoose.Types.ObjectId; count: number }) => [String(row._id), row.count])
    );
    const fenceCountById = new Map<string, number>(
      fenceRows.map((row: { _id: mongoose.Types.ObjectId; count: number }) => [String(row._id), row.count])
    );

    const data = locations.map((location) =>
      present(location, {
        memberCount: memberCounts.get(String(location._id)) ?? 0,
        subLocationCount: subCountById.get(String(location._id)) ?? 0,
        geofenceCount: fenceCountById.get(String(location._id)) ?? 0
      })
    );

    res.json({ success: true, data });
  } catch (error) {
    logger.error('Error listing locations', { error });
    res.status(500).json({ success: false, message: 'Error listing locations' });
  }
};

export const getLocationById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid location id' });
    }

    const location = await Location.findById(id).populate('parentLocation', PARENT_SELECT).lean();
    if (!location) {
      return res.status(404).json({ success: false, message: 'Location not found' });
    }

    const [subLocationCount, geofenceCount, memberCount] = await Promise.all([
      Location.countDocuments({ parentLocation: location._id }),
      GeoFence.countDocuments({ locationId: location._id, isActive: true }),
      TeamMember.countDocuments({ locationId: location._id, status: 'active' }),
    ]);

    res.json({ success: true, data: present(location, { memberCount, subLocationCount, geofenceCount }) });
  } catch (error) {
    logger.error('Error fetching location', { error });
    res.status(500).json({ success: false, message: 'Error fetching location' });
  }
};

/** GET /locations/:id/members — who is based here. Names and role only. */
export const listLocationMembers = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid location id' });
    }
    if (!(await Location.exists({ _id: id }))) {
      return res.status(404).json({ success: false, message: 'Location not found' });
    }
    const filter: Record<string, unknown> = { locationId: id };
    if (req.query.includeInactive !== 'true') filter.status = 'active';

    const options = getPaginationOptions(req);
    const [rows, total] = await Promise.all([
      TeamMember.find(filter).select(MEMBER_SELECT).sort({ firstName: 1, lastName: 1 })
        .skip(options.skip).limit(options.limit).lean(),
      TeamMember.countDocuments(filter),
    ]);
    res.json({ success: true, ...createPaginatedResponse(rows, total, options) });
  } catch (error) {
    logger.error('Error listing location members', { error });
    res.status(500).json({ success: false, message: 'Error listing location members' });
  }
};

export const createLocation = async (req: Request, res: Response) => {
  try {
    const name = readString(req.body?.name);
    if (!name) {
      return res.status(400).json({ success: false, message: 'Location name is required' });
    }
    const code = readString(req.body?.code).toUpperCase();
    if (!code) {
      return res.status(400).json({ success: false, message: 'Location code is required' });
    }
    const type = readString(req.body?.type);
    if (!isLocationType(type)) {
      return res.status(400).json({ success: false, message: 'Invalid location type' });
    }
    const country = readString(req.body?.address?.country);
    if (!country) {
      return res.status(400).json({ success: false, message: 'Location country is required' });
    }
    const timezone = readTimeZone(req.body?.timezone, true);
    if (timezone.error) {
      return res.status(400).json({ success: false, message: timezone.error });
    }

    const parentLocation = readString(req.body?.parentLocation);
    if (parentLocation) {
      if (!mongoose.Types.ObjectId.isValid(parentLocation)) {
        return res.status(400).json({ success: false, message: 'Invalid parent location id' });
      }
      const parent = await Location.findById(parentLocation).select('_id').lean();
      if (!parent) {
        return res.status(404).json({ success: false, message: 'Parent location not found' });
      }
    }

    const location = await Location.create({
      name,
      code,
      type,
      address: {
        street: readString(req.body?.address?.street) || undefined,
        city: readString(req.body?.address?.city) || undefined,
        state: readString(req.body?.address?.state) || undefined,
        zipCode: readString(req.body?.address?.zipCode) || undefined,
        country
      },
      timezone: timezone.value,
      parentLocation: parentLocation ? new mongoose.Types.ObjectId(parentLocation) : undefined,
      isActive: req.body?.isActive === undefined ? true : !!req.body.isActive
    });

    await recordHRAudit(req, {
      action: 'location_created',
      entityType: 'location',
      entityId: location._id,
      changes: { code, type },
    });
    res.status(201).json({ success: true, data: present(location.toObject(), { memberCount: 0, subLocationCount: 0, geofenceCount: 0 }) });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ success: false, message: 'A location with this code already exists' });
    }
    logger.error('Error creating location', { error });
    res.status(500).json({ success: false, message: 'Error creating location' });
  }
};

export const updateLocation = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid location id' });
    }

    const existing = await Location.findById(id).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Location not found' });
    }

    const update: Record<string, unknown> = {};

    if (req.body?.name !== undefined) {
      const name = readString(req.body.name);
      if (!name) {
        return res.status(400).json({ success: false, message: 'Location name is required' });
      }
      update.name = name;
    }

    if (req.body?.code !== undefined) {
      const code = readString(req.body.code).toUpperCase();
      if (!code) {
        return res.status(400).json({ success: false, message: 'Location code is required' });
      }
      update.code = code;
    }

    if (req.body?.type !== undefined) {
      const type = readString(req.body.type);
      if (!isLocationType(type)) {
        return res.status(400).json({ success: false, message: 'Invalid location type' });
      }
      update.type = type;
    }

    if (req.body?.timezone !== undefined) {
      const timezone = readTimeZone(req.body.timezone, false);
      if (timezone.error) {
        return res.status(400).json({ success: false, message: timezone.error });
      }
      update.timezone = timezone.value;
    }

    if (req.body?.address !== undefined) {
      const incoming = req.body.address || {};
      const country = readString(incoming.country) || readString(existing.address?.country);
      if (!country) {
        return res.status(400).json({ success: false, message: 'Location country is required' });
      }
      update.address = {
        street: incoming.street !== undefined ? readString(incoming.street) : existing.address?.street,
        city: incoming.city !== undefined ? readString(incoming.city) : existing.address?.city,
        state: incoming.state !== undefined ? readString(incoming.state) : existing.address?.state,
        zipCode: incoming.zipCode !== undefined ? readString(incoming.zipCode) : existing.address?.zipCode,
        country
      };
    }

    if (req.body?.isActive !== undefined) update.isActive = !!req.body.isActive;

    if (req.body?.parentLocation !== undefined) {
      const parentLocation = readString(req.body.parentLocation);
      if (!parentLocation) {
        update.parentLocation = null;
      } else {
        if (!mongoose.Types.ObjectId.isValid(parentLocation)) {
          return res.status(400).json({ success: false, message: 'Invalid parent location id' });
        }
        const parent = await Location.findById(parentLocation).select('_id').lean();
        if (!parent) {
          return res.status(404).json({ success: false, message: 'Parent location not found' });
        }
        if (await isWithinSubtree(parentLocation, id)) {
          return res
            .status(400)
            .json({ success: false, message: 'That parent would create a circular location hierarchy' });
        }
        update.parentLocation = new mongoose.Types.ObjectId(parentLocation);
      }
    }

    if (Object.keys(update).length > 0) {
      await Location.updateOne({ _id: id }, { $set: update }, { runValidators: true });
      await recordHRAudit(req, {
        action: 'location_updated',
        entityType: 'location',
        entityId: id,
        changes: { fields: Object.keys(update) },
      });
    }

    const location = await Location.findById(id).populate('parentLocation', PARENT_SELECT).lean();
    if (!location) {
      return res.status(404).json({ success: false, message: 'Location not found' });
    }
    const memberCount = await TeamMember.countDocuments({ locationId: location._id, status: 'active' });

    res.json({ success: true, data: present(location, { memberCount }) });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ success: false, message: 'A location with this code already exists' });
    }
    logger.error('Error updating location', { error });
    res.status(500).json({ success: false, message: 'Error updating location' });
  }
};

export const deleteLocation = async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ success: false, message: 'Invalid location id' });
  }

  const reassignTo = readString(req.query.reassignTo);
  if (reassignTo && !mongoose.Types.ObjectId.isValid(reassignTo)) {
    return res.status(400).json({ success: false, message: 'Invalid reassignment location id' });
  }
  if (reassignTo && reassignTo === id) {
    return res.status(400).json({ success: false, message: 'A location cannot be reassigned to itself' });
  }

  let moved = { members: 0, subLocations: 0, geofences: 0 };
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const location = await Location.findById(id).session(session).lean();
      if (!location) throw new HttpError(404, 'Location not found');

      // Everyone assigned, active or not, so no record is left pointing at a deleted location.
      const [memberCount, subLocationCount, geofenceCount] = await Promise.all([
        TeamMember.countDocuments({ locationId: location._id }).session(session),
        Location.countDocuments({ parentLocation: location._id }).session(session),
        GeoFence.countDocuments({ locationId: location._id, isActive: true }).session(session)
      ]);

      if (!reassignTo && (memberCount > 0 || subLocationCount > 0 || geofenceCount > 0)) {
        throw new HttpError(
          409,
          'This location still has ' + memberCount + ' team member(s), ' + subLocationCount +
            ' sub-location(s) and ' + geofenceCount +
            ' active geofence(s). Choose a location to reassign them to before deleting.'
        );
      }

      if (reassignTo) {
        const target = await Location.findById(reassignTo).select('_id parentLocation').session(session).lean();
        if (!target) throw new HttpError(404, 'Reassignment location not found');

        // A direct child can take over; it moves up to this location's parent.
        // Anything deeper would end up beneath its own new children.
        const isDirectChild = String(target.parentLocation ?? '') === String(location._id);
        if (!isDirectChild && (await isWithinSubtree(String(target._id), String(location._id)))) {
          throw new HttpError(400, 'Choose a location outside this one, or one of its direct sub-locations');
        }
        if (isDirectChild) {
          await Location.updateOne(
            { _id: target._id },
            { $set: { parentLocation: location.parentLocation ?? null } },
            { session }
          );
        }

        const members = await TeamMember.updateMany(
          { locationId: location._id },
          { $set: { locationId: target._id } },
          { session }
        );
        const children = await Location.updateMany(
          { parentLocation: location._id, _id: { $ne: target._id } },
          { $set: { parentLocation: target._id } },
          { session }
        );
        const fences = await GeoFence.updateMany(
          { locationId: location._id },
          { $set: { locationId: target._id } },
          { session }
        );
        moved = {
          members: members.modifiedCount ?? 0,
          subLocations: (children.modifiedCount ?? 0) + (isDirectChild ? 1 : 0),
          geofences: fences.modifiedCount ?? 0,
        };
      }

      await Location.deleteOne({ _id: location._id }, { session });
    });

    await recordHRAudit(req, {
      action: 'location_deleted',
      entityType: 'location',
      entityId: id,
      changes: { reassignedTo: reassignTo || null, ...moved },
    });
    res.json({ success: true, data: null, message: 'Location deleted' });
  } catch (error) {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    logger.error('Error deleting location', { error });
    res.status(500).json({ success: false, message: 'Error deleting location' });
  } finally {
    session.endSession();
  }
};
