/**
 * What to tell somebody when a request fails, and what to leave in the console.
 *
 * Two audiences, two messages. The person reading a toast gets a plain sentence
 * they can act on; the technical detail — status code, server payload, URL —
 * goes to the console for whoever is diagnosing it. Printing "endpoint not
 * found (404)" at a user tells them nothing they can do anything about, which
 * is what the QA report objected to, while throwing that detail away entirely
 * makes a fault impossible to place. So neither is discarded; they are simply
 * sent to different places.
 *
 * A message the server itself wrote is passed through as-is. Those are composed
 * for the person reading them — "This program is full", "9 of 12 days used" —
 * and are more useful than anything that could be substituted for them. The
 * status number that used to be appended to them is dropped: a code in brackets
 * belongs in the console, not in a toast.
 */

/**
 * The parts of a failed request this module reads.
 *
 * Narrower than the axios error it is usually given, so a caller can pass
 * anything shaped like one — including a plain Error, which has none of these.
 */
interface RequestFailure {
  response?: {
    status?: number;
    data?: { message?: string; error?: string };
  };
  config?: { url?: string; method?: string };
  message?: string;
}

/** Plain sentences for failures the server could not describe itself. */
const TRANSPORT_MESSAGES: Record<number, string> = {
  400: 'Some of the details were not accepted. Check them and try again.',
  401: 'Your session has expired. Please sign in again.',
  403: 'You do not have permission to do this.',
  404: 'That is not available right now. Please contact your administrator.',
  408: 'The server took too long to answer. Please try again.',
  409: 'That conflicts with something already saved. Reload and try again.',
  413: 'That file is too large to upload.',
  429: 'Too many attempts. Please wait a moment and try again.',
};

const SERVER_FAULT = 'Something went wrong on the server. Please try again, and tell your administrator if it keeps happening.';
const NO_RESPONSE = 'Could not reach the server. Check your connection and try again.';

/**
 * The technical detail, for whoever is diagnosing the fault.
 *
 * Deliberately console-only: it is not rendered anywhere, so a stray server
 * string cannot leak into the interface, and it survives in the browser's log
 * for an administrator or developer to read.
 */
function logTechnicalDetail(error: RequestFailure, fallback: string): void {
  if (typeof console === 'undefined') return;
  console.error('[request failed]', {
    context: fallback,
    status: error.response?.status ?? null,
    url: error.config?.url ?? null,
    method: error.config?.method ?? null,
    serverMessage: error.response?.data?.message ?? error.response?.data?.error ?? null,
    message: error.message ?? null,
  });
}

export function describeRequestError(error: unknown, fallback: string): string {
  const failure = (error ?? {}) as RequestFailure;
  logTechnicalDetail(failure, fallback);

  const status = failure.response?.status;
  const serverMessage = failure.response?.data?.message || failure.response?.data?.error;

  // The server's own wording wins: it knows what went wrong and it was written
  // for the person who will read it.
  if (serverMessage) return serverMessage;

  if (status === undefined) return `${fallback}. ${NO_RESPONSE}`;

  const known = TRANSPORT_MESSAGES[status];
  if (known) return `${fallback}. ${known}`;
  if (status >= 500) return `${fallback}. ${SERVER_FAULT}`;

  return `${fallback}. Please try again.`;
}
