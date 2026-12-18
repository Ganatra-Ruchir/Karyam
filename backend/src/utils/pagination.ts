import { Request } from 'express';

export interface PaginationOptions {
  page: number;
  limit: number;
  skip: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    pages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}

// Hard cap on pagination size. Even authenticated users cannot request more
// than this many rows in one call; prevents accidental/intentional OOM.
export const MAX_PAGE_SIZE = 100;

export const getPaginationOptions = (req: Request): PaginationOptions => {
  const rawPage = parseInt(req.query.page as string, 10);
  const rawLimit = parseInt(req.query.limit as string, 10);
  const page = Math.max(1, Number.isFinite(rawPage) ? rawPage : 1);
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 20));
  const skip = (page - 1) * limit;

  return { page, limit, skip };
};

export const createPaginatedResponse = <T>(
  data: T[],
  total: number,
  options: PaginationOptions
): PaginatedResponse<T> => {
  const pages = Math.ceil(total / options.limit);
  
  return {
    data,
    pagination: {
      page: options.page,
      limit: options.limit,
      total,
      pages,
      hasNext: options.page < pages,
      hasPrev: options.page > 1
    }
  };
};

export const getFieldSelection = (req: Request): string | undefined => {
  const fields = req.query.fields as string;
  return fields ? fields.replace(/,/g, ' ') : undefined;
};