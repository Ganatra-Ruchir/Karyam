"use client";

import { useEffect, useState } from 'react';
import attendanceAPI, { AttendanceSettings, DEFAULT_ATTENDANCE_SETTINGS } from '@/lib/api/attendanceAPI';

let cached: AttendanceSettings | null = null;
let inFlight: Promise<AttendanceSettings> | null = null;

/** Read once per page load; every attendance surface shares the same answer. */
export function loadAttendanceSettings(): Promise<AttendanceSettings> {
  if (cached) return Promise.resolve(cached);
  inFlight ??= attendanceAPI.getSettings()
    .then(settings => { cached = settings; return settings; })
    .catch(() => DEFAULT_ATTENDANCE_SETTINGS)
    .finally(() => { inFlight = null; });
  return inFlight;
}

/**
 * The organisation's working day — opening and closing times, hour thresholds,
 * time zone — as the server applies it. Screens read this instead of carrying
 * their own copy of 11:00 and 18:00.
 */
export function useAttendanceSettings(): { settings: AttendanceSettings; loaded: boolean } {
  const [settings, setSettings] = useState<AttendanceSettings>(cached ?? DEFAULT_ATTENDANCE_SETTINGS);
  const [loaded, setLoaded] = useState(!!cached);
  useEffect(() => {
    let alive = true;
    loadAttendanceSettings().then(next => {
      if (!alive) return;
      setSettings(next);
      setLoaded(true);
    });
    return () => { alive = false; };
  }, []);
  return { settings, loaded };
}
