/**
 * What may be attached to a message, and what we call it once it is stored.
 *
 * Keyed on the file's EXTENSION, not on the content type the browser reports.
 * That distinction is the whole point of this file. A browser sends
 * `application/octet-stream` whenever it cannot infer a type — routinely for
 * .zip and .doc, and for anything whose extension it does not recognise — so an
 * allowlist of content types refuses perfectly ordinary files. There had been no
 * filter at all before one was added, which meant adding it turned working
 * uploads into 415s.
 *
 * The extension also decides the type that is STORED and later served.
 * `file.mimetype` is chosen by the client, and it is what a recipient's browser
 * is told the file is: a script labelled `image/png` would be rendered as one.
 * Deriving it here means the stored type is ours, not the sender's.
 *
 * Executables, SVG and HTML are absent deliberately — these files are served
 * back from the API's own origin, and all three can carry script.
 */

export const ATTACHMENT_TYPE_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.zip': 'application/zip',
};

/** Everything after the last dot, lower-cased. '' when there is no extension. */
const extensionOf = (originalname: string): string => {
  const base = String(originalname || '').split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
};

/**
 * The type this file will be stored and served as, or null when we do not
 * accept the extension. The browser's own `mimetype` is never consulted.
 */
export const attachmentTypeFor = (originalname: string): string | null =>
  ATTACHMENT_TYPE_BY_EXTENSION[extensionOf(originalname)] ?? null;

/** Listed back to the sender when their file is refused. */
export const SUPPORTED_ATTACHMENT_EXTENSIONS =
  Object.keys(ATTACHMENT_TYPE_BY_EXTENSION).join(', ');

/** Why this file was refused, in terms the sender can act on. */
export const unsupportedAttachmentMessage = (originalname: string): string => {
  const ext = extensionOf(originalname);
  return `${ext ? `${ext} files are` : 'Files without an extension are'} not supported. ` +
    `Supported types: ${SUPPORTED_ATTACHMENT_EXTENSIONS}`;
};

/**
 * A filename safe to write to disk and to put in a URL.
 *
 * `originalname` is whatever the client called the file. Interpolating it
 * straight into a path — which is what this did — means a name carrying a
 * separator or a parent reference writes outside the upload directory, and a
 * name whose directory does not exist fails the write outright.
 */
export const safeAttachmentFilename = (originalname: string, now: number = Date.now()): string => {
  const base = (String(originalname || 'file').split(/[\\/]/).pop() ?? 'file')
    .replace(/[^A-Za-z0-9._-]/g, '_');
  const trimmed = base.replace(/^\.+/, '').slice(0, 120);
  return `${now}-${trimmed || 'file'}`;
};
