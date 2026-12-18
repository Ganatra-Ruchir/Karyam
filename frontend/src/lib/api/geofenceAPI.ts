import api from './client';

export type GeoFenceType = 'circle' | 'polygon';

export type GeoFence = {
  _id: string;
  name: string;
  description?: string;
  organizationId?: string;
  locationId?: string;
  type: GeoFenceType;
  center?: { latitude: number; longitude: number };
  radiusMeters?: number;
  polygon?: Array<[number, number]>;
  allowDirectAttendance: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type GeoFenceCreateInput =
  | {
      name: string;
      description?: string;
      organizationId?: string;
      locationId?: string;
      type: 'circle';
      center: { latitude: number; longitude: number };
      radiusMeters: number;
      allowDirectAttendance?: boolean;
      isActive?: boolean;
    }
  | {
      name: string;
      description?: string;
      organizationId?: string;
      locationId?: string;
      type: 'polygon';
      polygon: Array<[number, number]>;
      allowDirectAttendance?: boolean;
      isActive?: boolean;
    };

export type GeoFenceUpdateInput = Partial<
  Omit<GeoFenceCreateInput, 'type'> & { type: GeoFenceType }
>;

/** The server answers with fence names only; coordinates stay with fence administrators. */
export type GeoFenceCheckResult = {
  inside: boolean;
  matches: Array<{
    name: string;
    allowDirectAttendance: boolean;
  }>;
};

/**
 * A coordinate typed into a form, or null when it is blank, not a number or out
 * of range. `Number('')` is 0, which silently put empty fences at 0,0 in the
 * Gulf of Guinea.
 */
export function parseCoordinate(text: string, kind: 'latitude' | 'longitude'): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  const limit = kind === 'latitude' ? 90 : 180;
  return Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
}

/** Polygon text — JSON `[[lng,lat],…]` or one `lng,lat` per line — validated point by point. */
export function parsePolygonText(text: string): Array<[number, number]> {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('Give at least three polygon points');
  let raw: unknown[];
  if (trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Polygon JSON is not valid');
    }
    if (!Array.isArray(parsed)) throw new Error('Polygon JSON must be a list of [lng, lat] points');
    raw = parsed;
  } else {
    raw = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => line.split(',').map(part => part.trim()));
  }
  const points = raw.map((pt, i) => {
    if (!Array.isArray(pt) || pt.length !== 2) throw new Error(`Point ${i + 1} must be lng,lat`);
    const lng = parseCoordinate(String(pt[0]), 'longitude');
    const lat = parseCoordinate(String(pt[1]), 'latitude');
    if (lng === null || lat === null) throw new Error(`Point ${i + 1} has an invalid longitude or latitude`);
    return [lng, lat] as [number, number];
  });
  if (points.length < 3) throw new Error('A polygon needs at least three points');
  return points;
}

export const geofenceAPI = {
  list: async (params?: { organizationId?: string; locationId?: string; isActive?: boolean }) => {
    const response = await api.get<GeoFence[]>('/geofences', {
      params: {
        ...params,
        isActive: params?.isActive === undefined ? undefined : String(params.isActive)
      }
    });
    return response.data;
  },

  getById: async (id: string) => {
    const response = await api.get<GeoFence>(`/geofences/${id}`);
    return response.data;
  },

  create: async (data: GeoFenceCreateInput) => {
    const response = await api.post<GeoFence>('/geofences', data);
    return response.data;
  },

  update: async (id: string, data: GeoFenceUpdateInput) => {
    const response = await api.put<GeoFence>(`/geofences/${id}`, data);
    return response.data;
  },

  deactivate: async (id: string) => {
    const response = await api.delete(`/geofences/${id}`);
    return response.data;
  },

  check: async (data: { latitude: number; longitude: number; accuracy?: number }) => {
    const response = await api.post<GeoFenceCheckResult>('/geofences/check', data);
    return response.data;
  }
};

export default geofenceAPI;

