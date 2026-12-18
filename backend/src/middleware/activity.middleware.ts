import { Request, Response, NextFunction } from 'express';
import ActivityLog from '../models/ActivityLog';

export const logActivity = (action: string, resource: string) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    // Store original res.json to intercept response
    const originalJson = res.json;
    
    res.json = function(body: any) {
      // Skip logging for ROOT users entirely — root activities must never be visible
      const userRole = (req as any).user?.role;
      if (userRole === 'root' || userRole === 'ROOT') {
        return originalJson.call(this, body);
      }

      // Determine status based on response
      const status = res.statusCode >= 400 ? 'error' : 'success';
      const userId = (req as any).user?._id || (req as any).user?.id;
      
      // Log the activity asynchronously
      setImmediate(async () => {
        try {
          await ActivityLog.create({
            user: userId || 'Unknown',
            action,
            resource,
            status,
            details: `${action} ${resource} - ${status}`,
            ipAddress: req.ip || req.socket?.remoteAddress || 'unknown'
          });
        } catch (error) {
          console.error('Failed to log activity:', error);
        }
      });
      
      // Call original json method
      return originalJson.call(this, body);
    };
    
    next();
  };
};