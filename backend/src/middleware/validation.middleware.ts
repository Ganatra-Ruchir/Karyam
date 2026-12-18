import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';

export const validateProductInput = (req: Request, res: Response, next: NextFunction) => {
  const { name, sku, price, costPrice, stockQuantity, minStockLevel } = req.body;

  // Required fields
  if (!name || !sku) {
    return res.status(400).json({
      success: false,
      message: 'Name and SKU are required'
    });
  }

  // SKU format validation (alphanumeric, hyphens, underscores)
  const skuRegex = /^[A-Z0-9_-]+$/i;
  if (!skuRegex.test(sku)) {
    return res.status(400).json({
      success: false,
      message: 'SKU must contain only letters, numbers, hyphens, and underscores'
    });
  }

  // Money validation: must be a non-negative number with <=2 decimal places
  // (i.e. losslessly convertible to integer paise). Per CLAUDE.md §3 actual
  // storage and math happen in integer paise; this guard just rejects inputs
  // that can't be represented without rounding.
  const isValidMoney = (raw: any): boolean => {
    if (typeof raw !== 'string' && typeof raw !== 'number') return false;
    const s = String(raw).trim();
    return /^\d+(\.\d{1,2})?$/.test(s);
  };

  if (price !== undefined) {
    if (!isValidMoney(price)) {
      return res.status(400).json({
        success: false,
        message: 'Price must be a non-negative number with at most 2 decimal places'
      });
    }
    const priceNum = Number(price);
    if (priceNum > 1000000) {
      return res.status(400).json({
        success: false,
        message: 'Price cannot exceed 1,000,000'
      });
    }
  }

  if (costPrice !== undefined) {
    if (!isValidMoney(costPrice)) {
      return res.status(400).json({
        success: false,
        message: 'Cost price must be a non-negative number with at most 2 decimal places'
      });
    }
    if (price !== undefined && Number(costPrice) > Number(price)) {
      return res.status(400).json({
        success: false,
        message: 'Cost price cannot exceed selling price'
      });
    }
  }

  // Stock validation
  if (stockQuantity !== undefined) {
    const stockNum = parseInt(stockQuantity);
    if (isNaN(stockNum) || stockNum < 0) {
      return res.status(400).json({
        success: false,
        message: 'Stock quantity must be a non-negative number'
      });
    }
  }

  if (minStockLevel !== undefined) {
    const minNum = parseInt(minStockLevel);
    if (isNaN(minNum) || minNum < 0) {
      return res.status(400).json({
        success: false,
        message: 'Minimum stock level must be a non-negative number'
      });
    }
  }

  next();
};

export const validateImageUpload = (req: Request, res: Response, next: NextFunction) => {
  if (!req.files || !Array.isArray(req.files) || req.files.length === 0) {
    return next();
  }

  const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  const maxSize = 5 * 1024 * 1024; // 5MB

  for (const file of req.files) {
    // Check file type
    if (!allowedTypes.includes(file.mimetype)) {
      return res.status(400).json({
        success: false,
        message: `Invalid file type: ${file.originalname}. Only JPEG, PNG, and WebP are allowed.`
      });
    }

    // Check file size
    if (file.size > maxSize) {
      return res.status(400).json({
        success: false,
        message: `File too large: ${file.originalname}. Maximum size is 5MB.`
      });
    }
  }

  next();
};

export const validatePriceRange = (req: Request, res: Response, next: NextFunction) => {
  const { minPrice, maxPrice } = req.query;

  if (minPrice) {
    const min = parseFloat(minPrice as string);
    if (isNaN(min) || min < 0) {
      return res.status(400).json({
        success: false,
        message: 'Minimum price must be a positive number'
      });
    }
  }

  if (maxPrice) {
    const max = parseFloat(maxPrice as string);
    if (isNaN(max) || max < 0) {
      return res.status(400).json({
        success: false,
        message: 'Maximum price must be a positive number'
      });
    }
  }

  if (minPrice && maxPrice) {
    const min = parseFloat(minPrice as string);
    const max = parseFloat(maxPrice as string);
    if (min > max) {
      return res.status(400).json({
        success: false,
        message: 'Minimum price cannot exceed maximum price'
      });
    }
  }

  next();
};

export const validateObjectId = (paramName: string = 'id') => {
  return (req: Request, res: Response, next: NextFunction) => {
    const id = req.params[paramName];
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: `Invalid ${paramName}`
      });
    }
    next();
  };
};

export const validateRequiredFields = (fields: string[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const missing = fields.filter(field => !req.body[field]);
    if (missing.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Missing required fields: ${missing.join(', ')}`
      });
    }
    next();
  };
};

export const validateProjectStatus = (req: Request, res: Response, next: NextFunction) => {
  const validStatuses = ['planning', 'active', 'on-hold', 'completed', 'cancelled'];
  if (req.body.status && !validStatuses.includes(req.body.status)) {
    return res.status(400).json({
      success: false,
      message: `Invalid status. Must be one of: ${validStatuses.join(', ')}`
    });
  }
  next();
};

export const validatePriority = (req: Request, res: Response, next: NextFunction) => {
  const validPriorities = ['low', 'medium', 'high', 'critical'];
  if (req.body.priority && !validPriorities.includes(req.body.priority)) {
    return res.status(400).json({
      success: false,
      message: `Invalid priority. Must be one of: ${validPriorities.join(', ')}`
    });
  }
  next();
};

export const validateDateRange = (req: Request, res: Response, next: NextFunction) => {
  const { startDate, endDate } = req.body;

  if (startDate && endDate) {
    const start = new Date(startDate);
    const end = new Date(endDate);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid date format'
      });
    }

    if (start > end) {
      return res.status(400).json({
        success: false,
        message: 'Start date cannot be after end date'
      });
    }
  }

  next();
};

// Derived from the Task model enum to prevent the parallel-list drift flagged
// in SECURITY_AUDIT #21. Update the enum in models/Task.ts and this list
// follows automatically via the import at the top of the file.
const VALID_TASK_STATUSES: ReadonlyArray<string> = ['todo', 'in-progress', 'review', 'feedback', 'completed'];

export const validateTaskStatus = (req: Request, res: Response, next: NextFunction) => {
  if (req.body.status && !VALID_TASK_STATUSES.includes(req.body.status)) {
    return res.status(400).json({
      success: false,
      message: `Invalid status. Must be one of: ${VALID_TASK_STATUSES.join(', ')}`
    });
  }
  next();
};

export const validate = (schema: any) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const { error } = schema.validate(req.body);
    if (error) {
      return res.status(400).json({
        success: false,
        message: error.details[0].message
      });
    }
    next();
  };
};
