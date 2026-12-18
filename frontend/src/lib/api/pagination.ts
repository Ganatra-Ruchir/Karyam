/**
 * Reading paginated list responses, and walking every page when a screen
 * genuinely needs the whole set.
 *
 * The backend caps a page at 100 rows (`MAX_PAGE_SIZE` in
 * backend/src/utils/pagination.ts) and defaults to 20, so a list helper that
 * returns only `response.data.data` silently shows the first page as if it
 * were everything: a project picker with 20 projects, a directory with 100
 * people, a "total" that is really "rows loaded". Read `total` from here, and
 * for pickers prefer server search (`Combobox` in `@/components/ui/combobox`)
 * over loading everything.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

/** The page size the server will never exceed. */
export const MAX_PAGE_SIZE = 100;

export interface Page<T> {
  items: T[];
  /** Total rows across all pages, as the server counted them. */
  total: number;
  page: number;
  pages: number;
  limit: number;
}

export interface PageParams {
  page: number;
  limit: number;
}

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** An axios response carries the body under `data` beside `status` and `headers`. */
const unwrapAxios = (value: unknown): unknown =>
  isObj(value) && 'status' in value && 'headers' in value && 'data' in value ? value.data : value;

const ITEM_KEYS = ['data', 'items', 'docs', 'results', 'rows'] as const;

const findItems = (body: Obj): unknown[] | undefined => {
  for (const key of ITEM_KEYS) {
    if (Array.isArray(body[key])) return body[key] as unknown[];
  }
  return undefined;
};

const findMeta = (body: Obj): Obj => (isObj(body.pagination) ? body.pagination : isObj(body.meta) ? body.meta : body);

/**
 * Normalises the list shapes this API returns into one `Page<T>`:
 * - `{ data: [...], pagination: { page, limit, total, pages } }` (createPaginatedResponse)
 * - `{ success, data: { items | docs | data: [...], pagination } }`
 * - `{ items | docs | results: [...], total, page, totalPages }`
 * - a bare array (unpaginated endpoint: total = length)
 *
 * Accepts the axios response or its body.
 *
 * @example
 * const res = await api.get('/team-members', { params: { page: 2, limit: 50, search } });
 * const { items, total, pages } = normalizePage<TeamMember>(res);
 * setRows(items);
 * setTotal(total); // the real count, not items.length
 */
export function normalizePage<T = unknown>(response: unknown, fallback: Partial<PageParams> = {}): Page<T> {
  const body = unwrapAxios(response);

  if (Array.isArray(body)) {
    return { items: body as T[], total: body.length, page: 1, pages: 1, limit: body.length };
  }
  if (!isObj(body)) {
    return { items: [], total: 0, page: fallback.page ?? 1, pages: 0, limit: fallback.limit ?? 0 };
  }

  let container: Obj = body;
  let items = findItems(body);
  // `{ success, data: { items, pagination } }`: the list sits one level down.
  if (!items && isObj(body.data)) {
    container = body.data;
    items = findItems(body.data);
  }
  const list = (items ?? []) as T[];

  const meta = isObj(container.pagination) || isObj(container.meta) ? findMeta(container) : findMeta(body);
  const limit = num(meta.limit) ?? num(meta.pageSize) ?? num(meta.perPage) ?? fallback.limit ?? list.length;
  const page = num(meta.page) ?? num(meta.currentPage) ?? fallback.page ?? 1;
  const total = num(meta.total) ?? num(meta.totalCount) ?? num(meta.totalItems) ?? num(meta.count) ?? list.length;
  const pages =
    num(meta.pages) ?? num(meta.totalPages) ?? num(meta.pageCount) ?? (limit > 0 ? Math.ceil(total / limit) : 1);

  return { items: list, total, page, pages, limit };
}

export interface FetchAllPagesOptions {
  /** Rows per request. Default and maximum 100 (the server cap). */
  limit?: number;
  /** Safety stop. Default 50 pages (5,000 rows at the default limit). */
  maxPages?: number;
  /** Stop early, e.g. when the component unmounted. */
  signal?: AbortSignal;
}

export interface AllPages<T> {
  items: T[];
  /** The server's total; larger than `items.length` only if `maxPages` cut the walk short. */
  total: number;
  /** True when the walk stopped at `maxPages` before reaching `total`. */
  truncated: boolean;
}

/**
 * Requests page after page until the server's total is reached, a page comes
 * back short, or `maxPages` is hit. Use it for exports and for small reference
 * lists that must be complete; use server search for pickers.
 *
 * @example
 * const { items: allProjects, truncated } = await fetchAllPages<Project>(
 *   ({ page, limit }) => api.get('/projects', { params: { page, limit, status: 'active' } })
 * );
 * if (truncated) toast({ title: 'Showing the first 5,000 projects' });
 */
export async function fetchAllPages<T = unknown>(
  fetchPage: (params: PageParams) => Promise<unknown>,
  options: FetchAllPagesOptions = {}
): Promise<AllPages<T>> {
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, options.limit ?? MAX_PAGE_SIZE));
  const maxPages = Math.max(1, options.maxPages ?? 50);
  const items: T[] = [];
  let total = 0;

  for (let page = 1; page <= maxPages; page++) {
    if (options.signal?.aborted) break;
    const result = normalizePage<T>(await fetchPage({ page, limit }), { page, limit });
    items.push(...result.items);
    total = Math.max(result.total, items.length);

    const lastPage = result.pages > 0 && page >= result.pages;
    if (result.items.length < limit || items.length >= result.total || lastPage) {
      return { items, total, truncated: false };
    }
  }

  return { items, total, truncated: items.length < total };
}

/* -------------------------------------------------------------------------- */
/* usePaginatedList                                                           */
/* -------------------------------------------------------------------------- */

export interface UsePaginatedListOptions<P> {
  /** Rows per page. Default 20 (the server default); capped at 100. */
  pageSize?: number;
  /** Filters and search sent with every page. A change returns to page 1. */
  params?: P;
  /** Load only while true. Default true. */
  enabled?: boolean;
}

export interface PaginatedList<T> extends Page<T> {
  loading: boolean;
  /** The last failure, for `<ErrorState error={list.error} onRetry={list.refetch} />`. */
  error: unknown;
  hasNext: boolean;
  hasPrev: boolean;
  setPage: (page: number) => void;
  nextPage: () => void;
  prevPage: () => void;
  /** Reload the current page, e.g. from `useRealtimeRefetch`. */
  refetch: () => Promise<void>;
}

/**
 * One page of a server list at a time, with the server's real total, stale
 * responses dropped, and the page reset when filters change.
 *
 * @example
 * const list = usePaginatedList<Leave, { status: string; search: string }>(
 *   ({ page, limit, status, search }, signal) => api.get('/leaves', { params: { page, limit, status, search }, signal }),
 *   { params: { status, search: debouncedSearch } }
 * );
 * useRealtimeRefetch('leave:status:updated', list.refetch);
 * if (list.error) return <ErrorState error={list.error} onRetry={list.refetch} />;
 * // render list.items, "Showing {list.items.length} of {list.total}", and list.prevPage / list.nextPage
 */
export function usePaginatedList<T = unknown, P extends object = Record<string, never>>(
  fetchPage: (params: PageParams & P, signal: AbortSignal) => Promise<unknown>,
  options: UsePaginatedListOptions<P> = {}
): PaginatedList<T> {
  const { enabled = true } = options;
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, options.pageSize ?? 20));
  const paramsKey = JSON.stringify(options.params ?? {});

  const [page, setPageState] = useState(1);
  const [result, setResult] = useState<Page<T>>({ items: [], total: 0, page: 1, pages: 0, limit });
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<unknown>(null);

  const fetchRef = useRef(fetchPage);
  const paramsRef = useRef(options.params);
  useEffect(() => {
    fetchRef.current = fetchPage;
    paramsRef.current = options.params;
  });

  const controllerRef = useRef<AbortController | null>(null);

  const load = useCallback(async (targetPage: number) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const response = await fetchRef.current(
        { ...(paramsRef.current ?? ({} as P)), page: targetPage, limit },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setResult(normalizePage<T>(response, { page: targetPage, limit }));
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [limit]);

  // Filters changed: back to the first page.
  useEffect(() => {
    setPageState(1);
  }, [paramsKey]);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    void load(page);
    return () => controllerRef.current?.abort();
  }, [enabled, load, page, paramsKey]);

  const pages = result.pages || (result.total ? Math.ceil(result.total / limit) : 0);
  const setPage = useCallback((next: number) => setPageState(Math.max(1, Math.floor(next))), []);

  return {
    ...result,
    page,
    pages,
    limit,
    loading,
    error,
    hasPrev: page > 1,
    hasNext: pages > 0 ? page < pages : result.items.length === limit,
    setPage,
    nextPage: () => setPageState((p) => p + 1),
    prevPage: () => setPageState((p) => Math.max(1, p - 1)),
    refetch: () => load(page),
  };
}
