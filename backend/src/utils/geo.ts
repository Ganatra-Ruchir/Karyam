export type LatLng = { latitude: number; longitude: number };

const EARTH_RADIUS_M = 6371008.8;

function toRadians(deg: number) {
  return (deg * Math.PI) / 180;
}

export function isValidLatitude(lat: number) {
  return Number.isFinite(lat) && lat >= -90 && lat <= 90;
}

export function isValidLongitude(lng: number) {
  return Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

export function haversineDistanceMeters(a: LatLng, b: LatLng) {
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);
  const dLat = lat2 - lat1;
  const dLng = toRadians(b.longitude - a.longitude);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const aa = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(aa), Math.sqrt(1 - aa));
  return EARTH_RADIUS_M * c;
}

// Ray-casting algorithm. Treats a polygon as a closed ring; last point need not repeat first.
// Polygon is an array of [lng, lat] points (GeoJSON order).
export function pointInPolygon(point: LatLng, polygon: Array<[number, number]>) {
  const x = point.longitude;
  const y = point.latitude;

  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];

    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi + Number.EPSILON) + xi;
    if (intersect) inside = !inside;
  }

  return inside;
}

