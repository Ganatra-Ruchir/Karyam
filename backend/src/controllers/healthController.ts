import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { logger } from '../utils/logger';

interface HealthStatus {
  status: 'healthy' | 'unhealthy' | 'degraded';
  timestamp: string;
  uptime: number;
  services: {
    database: 'connected' | 'disconnected';
    memory: {
      used: number;
      total: number;
      percentage: number;
    };
  };
  version: string;
}

export const healthCheck = async (req: Request, res: Response) => {
  try {
    const dbStatus = mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
    const memUsage = process.memoryUsage();
    const memTotal = memUsage.heapTotal;
    const memUsed = memUsage.heapUsed;
    const memPercentage = Math.round((memUsed / memTotal) * 100);

    const health: HealthStatus = {
      status: dbStatus === 'connected' ? 'healthy' : 'unhealthy',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      services: {
        database: dbStatus,
        memory: {
          used: Math.round(memUsed / 1024 / 1024),
          total: Math.round(memTotal / 1024 / 1024),
          percentage: memPercentage,
        },
      },
      version: process.env.npm_package_version || '1.0.0',
    };

    const statusCode = health.status === 'healthy' ? 200 : 503;
    res.status(statusCode).json(health);
  } catch (error) {
    logger.error('Health check failed:', error);
    res.status(503).json({
      status: 'unhealthy',
      timestamp: new Date().toISOString(),
      error: 'Health check failed',
    });
  }
};

export const readinessCheck = async (req: Request, res: Response) => {
  try {
    const dbReady = mongoose.connection.readyState === 1;
    
    if (dbReady) {
      res.status(200).json({ ready: true });
    } else {
      res.status(503).json({ ready: false, reason: 'Database not connected' });
    }
  } catch (error) {
    res.status(503).json({ ready: false, reason: 'Readiness check failed' });
  }
};

export const livenessCheck = (req: Request, res: Response) => {
  res.status(200).json({ alive: true });
};
