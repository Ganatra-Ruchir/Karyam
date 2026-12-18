import GeoFence, { IGeoFence } from '../models/GeoFence';
import {
  haversineDistanceMeters,
  isValidLatitude,
  isValidLongitude,
  pointInPolygon
} from '../utils/geo';

export type GeoFenceMatch = {
  fenceId: string;
  name: string;
  type: 'circle' | 'polygon';
  allowDirectAttendance: boolean;
};

/**
 * A position is only evidence of being inside a fence when its error circle is
 * smaller than the fence itself, and never when it is wider than this: a fix
 * "accurate to 2 km" lands inside every office in the city.
 */
export const MAX_FIX_ACCURACY_M = 200;

/** Can a fix with this accuracy (metres) vouch for presence inside a fence of this radius? */
export const fixIsPreciseEnough = (accuracy: number | undefined, radiusMeters?: number): boolean => {
  if (typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy < 0) return false;
  if (accuracy > MAX_FIX_ACCURACY_M) return false;
  return radiusMeters === undefined || accuracy <= Math.max(radiusMeters, 25);
};

export class GeoFenceService {
  static validatePoint(latitude: number, longitude: number) {
    if (!isValidLatitude(latitude)) throw new Error('Invalid latitude');
    if (!isValidLongitude(longitude)) throw new Error('Invalid longitude');
  }

  static validateFencePayload(payload: any) {
    if (!payload || typeof payload !== 'object') throw new Error('Invalid payload');
    if (!payload.name || typeof payload.name !== 'string') throw new Error('name is required');
    if (payload.type !== 'circle' && payload.type !== 'polygon') throw new Error('type must be circle or polygon');

    if (payload.type === 'circle') {
      const center = payload.center;
      if (!center || typeof center !== 'object') throw new Error('center is required for circle');
      const latitude = Number(center.latitude);
      const longitude = Number(center.longitude);
      this.validatePoint(latitude, longitude);
      const radiusMeters = Number(payload.radiusMeters);
      if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) throw new Error('radiusMeters must be > 0');
      if (radiusMeters > 25000) throw new Error('radiusMeters too large (max 25,000)');
    }

    if (payload.type === 'polygon') {
      const polygon = payload.polygon;
      if (!Array.isArray(polygon) || polygon.length < 3) throw new Error('polygon must have at least 3 points');
      if (polygon.length > 500) throw new Error('polygon can have at most 500 points');
      for (const pt of polygon) {
        if (!Array.isArray(pt) || pt.length !== 2) throw new Error('polygon points must be [lng, lat]');
        const lng = Number(pt[0]);
        const lat = Number(pt[1]);
        if (!isValidLongitude(lng) || !isValidLatitude(lat)) throw new Error('polygon contains invalid coordinates');
      }
    }
  }

  /** Inside the fence, judged with the fix's accuracy when one is given. */
  static pointInsideFence(fence: Pick<IGeoFence, 'isActive' | 'type' | 'center' | 'radiusMeters' | 'polygon'>, latitude: number, longitude: number, accuracy?: number) {
    this.validatePoint(latitude, longitude);

    if (!fence.isActive) return false;

    if (fence.type === 'circle') {
      if (!fence.center || !fence.radiusMeters) return false;
      if (accuracy !== undefined && !fixIsPreciseEnough(accuracy, fence.radiusMeters)) return false;
      const d = haversineDistanceMeters(
        { latitude, longitude },
        { latitude: fence.center.latitude, longitude: fence.center.longitude }
      );
      return d <= fence.radiusMeters;
    }

    if (fence.type === 'polygon') {
      if (!fence.polygon || fence.polygon.length < 3) return false;
      if (accuracy !== undefined && !fixIsPreciseEnough(accuracy)) return false;
      return pointInPolygon({ latitude, longitude }, fence.polygon as Array<[number, number]>);
    }

    return false;
  }

  static async listActiveFences(params: { organizationId?: string; locationId?: string; directOnly?: boolean }) {
    const filter: any = { isActive: true };
    if (params.organizationId) filter.organizationId = params.organizationId;
    if (params.locationId) filter.locationId = params.locationId;
    if (params.directOnly) filter.allowDirectAttendance = true;
    return GeoFence.find(filter).select('name type center radiusMeters polygon allowDirectAttendance isActive').sort({ createdAt: -1 }).lean();
  }

  static async checkPointAgainstFences(params: {
    latitude: number;
    longitude: number;
    accuracy?: number;
    organizationId?: string;
    locationId?: string;
    directOnly?: boolean;
  }) {
    this.validatePoint(params.latitude, params.longitude);

    const fences = await this.listActiveFences({
      organizationId: params.organizationId,
      locationId: params.locationId,
      directOnly: params.directOnly,
    });

    const matches: GeoFenceMatch[] = [];
    for (const fence of fences) {
      if (this.pointInsideFence(fence as any, params.latitude, params.longitude, params.accuracy)) {
        matches.push({
          fenceId: String(fence._id),
          name: fence.name,
          type: fence.type,
          allowDirectAttendance: fence.allowDirectAttendance
        });
      }
    }

    return { matches, fencesChecked: fences.length };
  }
}
