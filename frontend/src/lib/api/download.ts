import api from './client';

const filenameFrom = (disposition: string | undefined, fallback: string): string => {
  if (!disposition) return fallback;
  const star = disposition.match(/filename\*=(?:UTF-8'')?([^;]+)/i);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      /* fall through to the plain filename */
    }
  }
  const plain = disposition.match(/filename=["']?([^"';]+)["']?/i);
  return plain ? plain[1] : fallback;
};

const saveBlob = (blob: Blob, filename: string): void => {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
};

/**
 * Types safe to render in a tab of their own. A blob URL runs with the app's
 * origin, so anything that can carry script (HTML, SVG, XML) must never be
 * opened — it is downloaded instead.
 */
const PREVIEWABLE_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'text/plain',
]);

/**
 * Fetch a protected file through the API client (so the bearer token, 401
 * handling and base URL all apply) and hand it to the browser as a download.
 * `path` is relative to `/api`, e.g. `/projects/:id/files/:fileId/download`.
 */
export async function downloadViaApi(path: string, fallbackFilename = 'download'): Promise<void> {
  const res = await api.get(path, { responseType: 'blob' });
  saveBlob(res.data as Blob, filenameFrom(res.headers?.['content-disposition'], fallbackFilename));
}

/**
 * Fetch a protected file and open it in a new tab (for previews). Only PDFs,
 * raster images and plain text open; any other type is downloaded. The object
 * URL is revoked after a minute; the tab keeps its own copy.
 */
export async function openViaApi(path: string, fallbackFilename = 'download'): Promise<void> {
  const res = await api.get(path, { responseType: 'blob' });
  const blob = res.data as Blob;
  const type = String(blob.type || res.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase();

  if (!PREVIEWABLE_TYPES.has(type)) {
    saveBlob(blob, filenameFrom(res.headers?.['content-disposition'], fallbackFilename));
    return;
  }

  // Re-wrap with the checked type so the browser cannot sniff it as something else.
  const objectUrl = URL.createObjectURL(new Blob([blob], { type }));
  window.open(objectUrl, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}
