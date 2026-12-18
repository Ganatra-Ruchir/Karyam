import { toast } from '@/components/ui/use-toast';
import { describeRequestError } from '@/lib/api/requestError';

export interface ApiError {
  message: string;
  status?: number;
  code?: string;
  details?: unknown;
}

export class AppError extends Error {
  status?: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status?: number, code?: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const ERROR_MESSAGES: Record<number, string> = {
  400: 'Invalid request. Please check your input.',
  401: 'Session expired. Please login again.',
  403: 'You do not have permission to perform this action.',
  404: 'The requested resource was not found.',
  409: 'This action conflicts with existing data.',
  422: 'Validation failed. Please check your input.',
  429: 'Too many requests. Please try again later.',
  500: 'Server error. Please try again later.',
  502: 'Service temporarily unavailable.',
  503: 'Service temporarily unavailable.',
};

interface ResponseLike {
  status?: number;
  data?: {
    message?: unknown;
    error?: unknown;
    code?: unknown;
    details?: unknown;
    errors?: unknown;
  };
}

interface ErrorLike {
  response?: ResponseLike;
  request?: unknown;
  message?: string;
  isAxiosError?: boolean;
}

const asErrorLike = (error: unknown): ErrorLike => (error && typeof error === 'object' ? (error as ErrorLike) : {});

export const handleApiError = (error: unknown): AppError => {
  if (error instanceof AppError) return error;
  const e = asErrorLike(error);

  if (e.response) {
    const status = e.response.status ?? 0;
    const data = e.response.data ?? {};
    const serverMessage = typeof data.message === 'string' ? data.message : undefined;
    const message = serverMessage || ERROR_MESSAGES[status] || 'An error occurred';
    const code = typeof data.code === 'string' ? data.code : undefined;
    return new AppError(message, status, code, data.details ?? data.errors);
  }

  if (e.request) {
    return new AppError('Network error. Please check your connection.', 0, 'NETWORK_ERROR');
  }

  return new AppError(e.message || 'An unexpected error occurred');
};

/**
 * The sentence to show a person for any thrown value.
 *
 * Request failures go through `describeRequestError` (server wording wins,
 * transport detail goes to the console); an Error thrown by our own code shows
 * its message; anything else falls back.
 *
 * @example
 * catch (err) { toast({ title: 'Could not save', description: getErrorMessage(err, 'Could not save'), variant: 'destructive' }) }
 */
export const getErrorMessage = (error: unknown, fallback = 'Something went wrong'): string => {
  const e = asErrorLike(error);
  if (e.response || e.request || e.isAxiosError) return describeRequestError(error, fallback);
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return fallback;
};

export const showErrorToast = (error: unknown, customMessage?: string) => {
  toast({
    title: 'Error',
    description: customMessage || getErrorMessage(error, handleApiError(error).message),
    variant: 'destructive',
  });
};

export const showSuccessToast = (message: string, description?: string) => {
  toast({ title: message, description, variant: 'default' });
};

export const retryRequest = async <T>(
  fn: () => Promise<T>,
  retries: number = 3,
  delay: number = 1000
): Promise<T> => {
  try {
    return await fn();
  } catch (error) {
    if (retries === 0) throw error;
    const appError = handleApiError(error);
    // Client errors will fail the same way again.
    if (appError.status && appError.status >= 400 && appError.status < 500) throw error;
    await new Promise(resolve => setTimeout(resolve, delay));
    return retryRequest(fn, retries - 1, delay * 2);
  }
};

export const withErrorHandling = <T extends unknown[], R>(
  fn: (...args: T) => Promise<R>,
  errorMessage?: string
) => {
  return async (...args: T): Promise<R | null> => {
    try {
      return await fn(...args);
    } catch (error) {
      showErrorToast(error, errorMessage);
      return null;
    }
  };
};

/* -------------------------------------------------------------------------- */
/* Field errors                                                               */
/* -------------------------------------------------------------------------- */

const humanizeField = (field: string): string => {
  const last = field.split('.').pop() || field;
  const spaced = last.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
};

const pathToName = (path: unknown): string | null => {
  if (Array.isArray(path)) return path.filter(p => p !== undefined && p !== null).join('.') || null;
  if (typeof path === 'string' && path) return path;
  return null;
};

const JOI_MESSAGE = /^"([^"]+)"\s+(.+)$/;

/** Joi writes `"fieldName" must be ...`; turn the quoted key into a readable label. */
const fromJoiMessage = (message: string): [string, string] | null => {
  const match = message.trim().match(JOI_MESSAGE);
  if (!match) return null;
  const [, field, rest] = match;
  return [field, `${humanizeField(field)} ${rest}`];
};

const collect = (source: unknown, out: Record<string, string>) => {
  if (!source) return;

  if (Array.isArray(source)) {
    for (const item of source) {
      if (typeof item === 'string') {
        const joi = fromJoiMessage(item);
        if (joi && !out[joi[0]]) out[joi[0]] = joi[1];
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const name = pathToName(entry.field ?? entry.path ?? entry.param ?? entry.name ?? entry.key);
      const message = entry.message ?? entry.msg;
      if (typeof message !== 'string') continue;
      if (name) {
        if (!out[name]) out[name] = message.replace(/^"[^"]+"\s+/, `${humanizeField(name)} `);
      } else {
        const joi = fromJoiMessage(message);
        if (joi && !out[joi[0]]) out[joi[0]] = joi[1];
      }
    }
    return;
  }

  if (typeof source === 'object') {
    for (const [name, raw] of Object.entries(source as Record<string, unknown>)) {
      if (out[name]) continue;
      if (typeof raw === 'string') out[name] = raw;
      else if (Array.isArray(raw) && typeof raw[0] === 'string') out[name] = raw[0];
      else if (raw && typeof raw === 'object' && typeof (raw as { message?: unknown }).message === 'string') {
        out[name] = (raw as { message: string }).message;
      }
    }
  }
};

/**
 * Field-level errors from a failed request, keyed by field name (dot paths for
 * nested fields). Understands the shapes this backend sends on 400/422:
 * `errors` / `details` as `{ field: message }` maps, as arrays of
 * `{ field|path|param, message|msg }` (express-validator, Joi details), and a
 * bare Joi `message` such as `"reason" length must be at least 10 characters long`.
 *
 * Returns `{}` when the failure is not a validation error. Pair it with
 * `applyServerErrors(form, error)` from `@/components/ui/form-helpers`.
 */
export const extractFieldErrors = (error: unknown): Record<string, string> => {
  const response = asErrorLike(error).response;
  if (!response || (response.status !== 400 && response.status !== 422)) return {};
  const data = response.data ?? {};
  const out: Record<string, string> = {};
  collect(data.errors, out);
  collect(data.details, out);
  if (Object.keys(out).length === 0 && typeof data.message === 'string') {
    const joi = fromJoiMessage(data.message);
    if (joi) out[joi[0]] = joi[1];
  }
  return out;
};

/** Same as `extractFieldErrors`; the older name, kept for existing callers. */
export const handleValidationErrors = extractFieldErrors;
