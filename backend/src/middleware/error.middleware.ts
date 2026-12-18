//path: backend/src/middleware/error.middleware.ts
import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger';

interface ErrorResponse extends Error {
  statusCode?: number;
  status?: number;
  type?: string;
  code?: number | string;
  keyValue?: any;
  errors?: any;
}

const errorMiddleware = (
  err: ErrorResponse,
  req: Request,
  res: Response,
  next: NextFunction
) => {
  let error = { ...err } as ErrorResponse;
  error.message = err.message;
  // body-parser / http-errors set `status`; app code sets `statusCode`. A spread
  // copy of an Error drops neither, but only `statusCode` was ever honoured, so a
  // malformed JSON body or an oversized payload came back as a 500.
  const upstreamStatus = err.statusCode ?? err.status;
  if (upstreamStatus && upstreamStatus >= 400 && upstreamStatus < 500) {
    error.statusCode = upstreamStatus;
  }

  logger.error(`${err.message} | ${req.method} ${req.path}`, {
    requestId: (req as any).requestId,
    statusCode: err.statusCode || err.status || 500,
    stack: err.stack,
  });

  if (err.name === 'MulterError') {
    error = new Error(
      err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : 'File upload failed'
    ) as ErrorResponse;
    error.statusCode = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
  }

  if (err.type === 'entity.too.large') {
    error = new Error('Request body is too large') as ErrorResponse;
    error.statusCode = 413;
  }

  if (err.type === 'entity.parse.failed') {
    error = new Error('Malformed JSON in request body') as ErrorResponse;
    error.statusCode = 400;
  }

  if (err.name === 'CastError') {
    error = new Error('Invalid ID format') as ErrorResponse;
    error.statusCode = 400;
  }

  if (err.code === 11000) {
    const field = Object.keys(err.keyValue || {})[0];
    error = new Error(field ? `${field} already exists` : 'Duplicate field value') as ErrorResponse;
    error.statusCode = 400;
  }

  if (err.name === 'ValidationError') {
    const message = Object.values(err.errors || {}).map((val: any) => val.message).join(', ');
    error = new Error(message) as ErrorResponse;
    error.statusCode = 400;
  }

  if (err.name === 'JsonWebTokenError') {
    error = new Error('Invalid token') as ErrorResponse;
    error.statusCode = 401;
  }

  if (err.name === 'TokenExpiredError') {
    error = new Error('Token expired') as ErrorResponse;
    error.statusCode = 401;
  }

  const status = error.statusCode || 500;
  // 5xx messages can carry driver / Mongo internals; keep them in the log only.
  const exposeMessage = status < 500 || process.env.NODE_ENV !== 'production';

  res.status(status).json({
    success: false,
    message: exposeMessage ? error.message || 'Internal Server Error' : 'Internal Server Error',
    requestId: (req as any).requestId,
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
  });
};

export default errorMiddleware;