/**
 * Capturing the browser's GPS fix for attendance.
 *
 * Every check-in surface used to do its own thing: one asked for a position,
 * two never asked at all, and check-out never asked anywhere — so most
 * attendance records carried no location, which is what "GPS is not being
 * tracked" describes. This is the single place that asks, so every surface
 * behaves the same and every record can carry a fix.
 */

export type GeoStatus = 'idle' | 'fetching' | 'granted' | 'denied' | 'unavailable' | 'insecure';

export interface GpsFix {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: string;
}

export interface GeoResult {
  fix: GpsFix | null;
  status: GeoStatus;
}

const DEFAULT_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 15000,
  maximumAge: 0,
};

/**
 * Ask the browser where we are. Never rejects — attendance must still be
 * recordable when location is refused or unavailable; the status says which.
 *
 * `navigator.geolocation` exists but silently fails outside a secure context,
 * which is reported separately so the UI can say something useful rather than
 * blaming the user's permissions for a deployment problem.
 */
export function getCurrentPosition(options: PositionOptions = DEFAULT_OPTIONS): Promise<GeoResult> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('geolocation' in navigator)) {
      resolve({ fix: null, status: 'unavailable' });
      return;
    }

    if (!window.isSecureContext) {
      resolve({ fix: null, status: 'insecure' });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          fix: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy,
            timestamp: new Date(position.timestamp || Date.now()).toISOString(),
          },
          status: 'granted',
        });
      },
      (error) => {
        resolve({
          fix: null,
          status: error.code === error.PERMISSION_DENIED ? 'denied' : 'unavailable',
        });
      },
      options,
    );
  });
}

/** What to tell the user when no fix could be taken. */
export function geoStatusMessage(status: GeoStatus): string | null {
  switch (status) {
    case 'denied':
      return 'Location access is blocked. Allow it in your browser to have your location recorded.';
    case 'unavailable':
      return 'Your location could not be determined right now.';
    case 'insecure':
      return 'Location needs a secure (https) connection, so none was recorded.';
    default:
      return null;
  }
}
