import path from 'path';

/**
 * Where user uploads live on disk (served at /uploads). Set UPLOADS_DIR to keep
 * them outside the deployed code — e.g. /home/data/uploads on Azure App Service,
 * where every deploy replaces the app folder but /home persists.
 */
export const UPLOADS_ROOT = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.resolve(__dirname, '../../public/uploads');

/**
 * Resolve a stored upload URL (e.g. "/uploads/projects/x.pdf") to a file path,
 * or null when it would land outside the uploads directory.
 *
 * Any code that deletes or streams a file named by a database field must go
 * through this: those fields are often client-writable, and
 * "/uploads/../../dist/server.js" is otherwise a path to anything.
 */
export function resolveUploadPath(storedUrl: unknown): string | null {
  if (typeof storedUrl !== 'string' || !storedUrl) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(storedUrl.split(/[?#]/)[0]);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const relative = decoded.replace(/^\/+/, '').replace(/^uploads[\\/]/, '');
  const resolved = path.resolve(UPLOADS_ROOT, relative);
  return resolved.startsWith(UPLOADS_ROOT + path.sep) ? resolved : null;
}
