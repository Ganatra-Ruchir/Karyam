// backend/src/controllers/settingsController.ts
import { Request, Response } from 'express';
import Setting, { SettingScope } from '../models/Settings';
import mongoose from 'mongoose';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { logger } from '../utils/logger';

// Organisation-wide settings: reading needs view_settings (or update_settings),
// writing needs update_settings. Your own USER-scope settings need neither.
const canReadSharedSettings = (req: Request): boolean =>
  isRoot(req.user) || holdsAllPermissions(req.user, ['view_settings']) || holdsAllPermissions(req.user, ['update_settings']);
const canWriteSharedSettings = (req: Request): boolean =>
  isRoot(req.user) || holdsAllPermissions(req.user, ['update_settings']);

const SCOPES: readonly string[] = Object.values(SettingScope);
const SETTING_KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,99}$/;

const isValidKey = (key: unknown): key is string => typeof key === 'string' && SETTING_KEY.test(key);

// Get settings based on scope and optional identifiers.
//   - USER scope: any authenticated user, but only their OWN settings.
//   - Anything else (GLOBAL / ORGANIZATION / unspecified): view_settings.
export const getSettings = async (req: Request, res: Response) => {
  try {
    const { scope, key } = req.query;
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({ message: 'Not authenticated' });
    }
    if (scope !== undefined && (typeof scope !== 'string' || !SCOPES.includes(scope))) {
      return res.status(400).json({ message: 'Invalid scope' });
    }
    if (key !== undefined && !isValidKey(key)) {
      return res.status(400).json({ message: 'Invalid key' });
    }

    const query: Record<string, unknown> = {};
    if (scope) query.scope = scope;
    if (key) query.key = key;

    if (scope === SettingScope.USER) {
      // Lock USER scope to the current caller — never leak someone else's prefs.
      query.userId = userId;
    } else if (!canReadSharedSettings(req)) {
      return res.status(403).json({ message: 'Insufficient permissions', required: 'view_settings' });
    }

    const settings = await Setting.find(query);

    if (req.query.format === 'keyValue') {
      const keyValueSettings = settings.reduce((acc, setting) => {
        acc[setting.key] = setting.value;
        return acc;
      }, {} as Record<string, any>);
      return res.status(200).json(keyValueSettings);
    }

    return res.status(200).json(settings);
  } catch (error) {
    logger.error('Error fetching settings', { error: (error as Error)?.message });
    return res.status(500).json({ message: 'Failed to fetch settings' });
  }
};

// Update a specific setting
export const updateSetting = async (req: Request, res: Response) => {
  try {
    const { key, value, scope } = req.body ?? {};

    if (!isValidKey(key) || value === undefined || typeof scope !== 'string' || !SCOPES.includes(scope)) {
      return res.status(400).json({ message: 'A valid key, value and scope are required' });
    }

    const userId = req.user?.id;

    // For user settings, ensure we're updating the current user's settings
    if (scope === SettingScope.USER && !userId) {
      return res.status(401).json({ message: 'User ID is required for user settings' });
    }

    if (scope !== SettingScope.USER && !canWriteSharedSettings(req)) {
      return res.status(403).json({ message: 'Insufficient permissions', required: 'update_settings' });
    }

    const query: Record<string, unknown> = { key, scope };
    if (scope === SettingScope.USER) {
      query.userId = userId;
    }

    const updatedSetting = await Setting.findOneAndUpdate(
      query,
      { value, ...query },
      { new: true, upsert: true }
    );

    return res.status(200).json(updatedSetting);
  } catch (error) {
    logger.error('Error updating setting', { error: (error as Error)?.message });
    return res.status(500).json({ message: 'Failed to update setting' });
  }
};

// Bulk update settings
export const bulkUpdateSettings = async (req: Request, res: Response) => {
  try {
    const { settings, scope } = req.body ?? {};

    if (!Array.isArray(settings) || typeof scope !== 'string' || !SCOPES.includes(scope)) {
      return res.status(400).json({ message: 'Valid settings array and scope are required' });
    }
    // Cap bulk size to prevent abuse.
    if (settings.length > 200) {
      return res.status(400).json({ message: 'Too many settings in a single request' });
    }
    if (!settings.every((s: any) => s && isValidKey(s.key) && s.value !== undefined)) {
      return res.status(400).json({ message: 'Every setting needs a valid key and a value' });
    }

    const userId = req.user?.id;

    if (scope === SettingScope.USER && !userId) {
      return res.status(401).json({ message: 'User ID is required for user settings' });
    }

    if (scope !== SettingScope.USER && !canWriteSharedSettings(req)) {
      return res.status(403).json({ message: 'Insufficient permissions', required: 'update_settings' });
    }

    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const results = [];

      for (const { key, value } of settings) {
        const query: Record<string, unknown> = { key, scope };
        if (scope === SettingScope.USER) {
          query.userId = userId;
        }

        const updatedSetting = await Setting.findOneAndUpdate(
          query,
          { value, ...query },
          { new: true, upsert: true, session }
        );

        results.push(updatedSetting);
      }

      await session.commitTransaction();
      return res.status(200).json(results);
    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      session.endSession();
    }
  } catch (error) {
    logger.error('Error bulk updating settings', { error: (error as Error)?.message });
    return res.status(500).json({ message: 'Failed to update settings' });
  }
};

// Delete a setting
export const deleteSetting = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user?.id;

    const setting = await Setting.findById(id);

    if (!setting) {
      return res.status(404).json({ message: 'Setting not found' });
    }

    // Users can only delete their own settings; shared scopes need update_settings.
    if (setting.scope === SettingScope.USER) {
      if (setting.userId?.toString() !== userId) {
        return res.status(403).json({ message: 'Not authorized to delete this setting' });
      }
    } else if (!canWriteSharedSettings(req)) {
      return res.status(403).json({ message: 'Insufficient permissions', required: 'update_settings' });
    }

    await Setting.findByIdAndDelete(id);

    return res.status(200).json({ message: 'Setting deleted successfully' });
  } catch (error) {
    logger.error('Error deleting setting', { error: (error as Error)?.message });
    return res.status(500).json({ message: 'Failed to delete setting' });
  }
};
