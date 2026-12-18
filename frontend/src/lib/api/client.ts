// API client configuration
import axios from "axios";
import { getAuthToken } from '../secureStorage';

// NEXT_PUBLIC_API_URL is inlined at build time. Validate in the browser, not at
// module-evaluation: a build-time throw aborts static prerendering of pages that
// never touch the API (e.g. /_not-found) and fails the entire build.
const API_URL = process.env.NEXT_PUBLIC_API_URL;
if (typeof window !== 'undefined' && !API_URL) {
  throw new Error("NEXT_PUBLIC_API_URL environment variable is not set");
}

// Create unified Axios instance
const api = axios.create({
  baseURL: `${API_URL ?? ''}/api`,
  withCredentials: true,
  timeout: 30000, // 30 second timeout — prevents hanging requests
  headers: {
    "Content-Type": "application/json",
  },
});

// ── Request deduplication ────────────────────────────────────────────────────
// If the same GET URL is requested while one is already in-flight, reuse the
// same Promise instead of firing a second network request.
const inFlight = new Map<string, Promise<any>>();

api.interceptors.request.use(
  (config) => {
    const token = getAuthToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    
    // A FormData body must reach the server as multipart, and this instance
    // defaults every request to `application/json`.
    //
    // That default is not inert here. Axios decides in `transformRequest`, before
    // the adapter runs, and a FormData body with a JSON content type is
    // *converted to JSON* (`JSON.stringify(formDataToJSON(data))`) — the files
    // are flattened away and the server receives a body with no upload in it.
    // The adapter would happily have set the right header, complete with
    // boundary, had the value not already been read by then.
    //
    // Deleting it leaves the content type unset until the browser writes it,
    // which is the only way the boundary can be correct. Call sites that set
    // `multipart/form-data` by hand are covered too: that value is equally
    // boundary-less, and dropping it here means it never has to be right.
    if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
      delete config.headers['Content-Type'];
      delete (config.headers as any)['content-type'];
    }

    // Add CSRF token if available
    if (typeof window !== 'undefined') {
      const csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');
      if (csrfToken) {
        config.headers['X-CSRF-Token'] = csrfToken;
      }
    }
    
    // Clean up URL paths
    if (config.url) {
      config.url = config.url.replace(/([^:])\/{2,}/g, '$1/');
      if (config.url.startsWith('/api') && config.baseURL?.endsWith('/api')) {
        config.url = config.url.substring(4);
      }
    }
    
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error.response?.status;

    // Handle unauthorized
    if (status === 401) {
      if (typeof window !== 'undefined' && !['/login', '/signup', '/pending-approval', '/change-password', '/forgot-password', '/reset-password'].includes(window.location.pathname)) {
        window.location.href = "/login";
      }
    }
    
    return Promise.reject(error);
  }
);

// Deduplicated GET helper — use this instead of api.get() for read-only calls
export const apiGet = <T = any>(url: string, params?: Record<string, any>): Promise<T> => {
  const key = url + (params ? JSON.stringify(params) : '');
  if (inFlight.has(key)) return inFlight.get(key)!;

  const promise = api.get<T>(url, { params })
    .then(r => r.data)
    .finally(() => inFlight.delete(key));

  inFlight.set(key, promise);
  return promise;
};

export default api;