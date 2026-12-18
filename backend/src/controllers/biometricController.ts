import { Request, Response } from 'express';
import BiometricMachine from '../models/BiometricMachine';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { BiometricService } from '../services/biometricService';
import { pickFields } from '../utils/pickFields';
import { logger } from '../utils/logger';

// `status`, `lastSync` and the push token are written by the server, never by a client.
const MACHINE_FIELDS = ['name','ipAddress','port','serialNumber','connectionType','protocol','location','isActive','notes'] as const;

const SERIAL_NUMBER = /^[A-Za-z0-9_-]{1,64}$/;

/** A push device needs a serial number: it is how the device identifies itself. */
const validateMachine = (data: Record<string, unknown>): string | null => {
  if (data.serialNumber !== undefined && data.serialNumber !== '' && !SERIAL_NUMBER.test(String(data.serialNumber))) {
    return 'Serial number may contain only letters, digits, - and _ (up to 64)';
  }
  if (data.connectionType === 'push' && !data.serialNumber) {
    return 'A push device needs its serial number';
  }
  return null;
};

export const getMachines = async (req: Request, res: Response) => {
  try {
    const machines = await BiometricMachine.find().sort({ createdAt: -1 });
    res.json(machines);
  } catch (error) {
    logger.error('Error fetching biometric machines', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching machines' });
  }
};

/**
 * Register a device. A push device is issued its token here; the response is
 * the only time the token is ever shown.
 */
export const createMachine = async (req: Request, res: Response) => {
  try {
    const data = pickFields(req.body, MACHINE_FIELDS) as Record<string, unknown>;
    const invalid = validateMachine(data);
    if (invalid) return res.status(400).json({ message: invalid });

    const machine = new BiometricMachine(data);
    let pushToken: string | undefined;
    if (machine.connectionType === 'push') {
      const issued = BiometricService.issuePushToken();
      machine.pushTokenHash = issued.hash;
      pushToken = issued.token;
    }
    await machine.save();
    const { pushTokenHash: _omit, ...json } = machine.toObject();
    res.status(201).json({ ...json, pushToken });
  } catch (error: any) {
    if (error?.code === 11000) return res.status(409).json({ message: 'A device with this serial number is already registered' });
    res.status(400).json({ message: 'Error creating machine' });
  }
};

export const updateMachine = async (req: Request, res: Response) => {
  try {
    const data = pickFields(req.body, MACHINE_FIELDS) as Record<string, unknown>;
    const invalid = validateMachine({ ...data, connectionType: undefined });
    if (invalid) return res.status(400).json({ message: invalid });

    const machine = await BiometricMachine.findByIdAndUpdate(req.params.id, { $set: data }, { new: true, runValidators: true });
    if (!machine) return res.status(404).json({ message: 'Machine not found' });
    res.json(machine);
  } catch (error: any) {
    if (error?.code === 11000) return res.status(409).json({ message: 'A device with this serial number is already registered' });
    res.status(400).json({ message: 'Error updating machine' });
  }
};

/** Issue a new push token; the old one stops working immediately. */
export const rotatePushToken = async (req: Request, res: Response) => {
  try {
    const machine = await BiometricMachine.findById(req.params.id);
    if (!machine) return res.status(404).json({ message: 'Machine not found' });
    if (machine.connectionType !== 'push') {
      return res.status(400).json({ message: 'Only push devices use a token' });
    }
    const issued = BiometricService.issuePushToken();
    await BiometricMachine.updateOne({ _id: machine._id }, { $set: { pushTokenHash: issued.hash } });
    logger.info('Biometric push token rotated', { machineId: String(machine._id), by: String(req.user?._id) });
    res.json({ pushToken: issued.token });
  } catch (error) {
    logger.error('Error rotating biometric push token', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error issuing a new token' });
  }
};

export const deleteMachine = async (req: Request, res: Response) => {
  try {
    const machine = await BiometricMachine.findByIdAndDelete(req.params.id);
    if (!machine) return res.status(404).json({ message: 'Machine not found' });
    res.json({ message: 'Machine deleted' });
  } catch (error) {
    logger.error('Error deleting biometric machine', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error deleting machine' });
  }
};

/**
 * Manually trigger a pull from an SDK machine
 */
export const syncSdkMachine = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const result = await BiometricService.pullLogsFromMachine(id);
    res.json({ message: 'Sync successful', result });
  } catch (error: any) {
    logger.warn('Biometric SDK sync failed', { machineId: req.params.id, error: error?.message });
    res.status(502).json({ message: 'Could not reach the device to sync' });
  }
};

/** The option block an ADMS device asks for in its first GET. */
const admsOptions = (sn: string): string => [
  `GET OPTION FROM: ${sn}`,
  'ATTLOGStamp=None',
  'OPERLOGStamp=9999',
  'ErrorDelay=30',
  'Delay=10',
  'TransTimes=00:00;14:05',
  'TransInterval=1',
  'TransFlag=TransData AttLog',
  'Realtime=1',
  'Encrypt=None',
].join('\n');

const presentedToken = (req: Request): string => {
  const fromPath = typeof req.params.token === 'string' ? req.params.token : '';
  const fromHeader = req.get('x-device-token') ?? '';
  const fromQuery = typeof req.query.token === 'string' ? req.query.token : '';
  return (fromPath || fromHeader || fromQuery).slice(0, 128);
};

/**
 * ADMS push endpoint for registered devices.
 *
 * A device is admitted only when its serial number belongs to an active push
 * device registered here AND it presents that device's token (in the URL path,
 * an `x-device-token` header or a `token` query value). Unknown serials are
 * refused, never auto-registered: the punches it sends become approved
 * attendance.
 */
export const handlePushApi = async (req: Request, res: Response) => {
  res.type('text/plain');
  try {
    const sn = typeof req.query.SN === 'string' ? req.query.SN.trim() : '';
    if (!SERIAL_NUMBER.test(sn)) return res.status(400).send('SN required');

    const machine = await BiometricMachine.findOne({ serialNumber: sn, connectionType: 'push' }).select('+pushTokenHash');
    if (!machine || !BiometricService.pushTokenMatches(presentedToken(req), machine.pushTokenHash)) {
      logger.warn('Biometric push refused: unknown device or bad token', { sn, ip: req.ip });
      return res.status(401).send('UNAUTHORIZED');
    }
    if (!machine.isActive) return res.status(403).send('DEVICE DISABLED');

    await BiometricMachine.updateOne({ _id: machine._id }, { $set: { status: 'online', lastPushAt: new Date() } });

    if (req.method === 'GET') {
      // First contact asks for options; later polls ask for pending commands (none).
      return res.send(req.path.endsWith('cdata') && req.query.options !== undefined ? admsOptions(sn) : 'OK');
    }
    if (req.method !== 'POST') return res.status(405).send('METHOD NOT ALLOWED');

    if (typeof req.body !== 'string') return res.status(400).send('TEXT BODY REQUIRED');

    // Devices also upload operation logs, user lists and photos; only
    // attendance punches are recorded, the rest are acknowledged.
    const table = typeof req.query.table === 'string' ? req.query.table.toUpperCase() : '';
    if (table && table !== 'ATTLOG') return res.send('OK');

    const logs = BiometricService.parsePushLogs(req.body, await resolveOrgTimeZone());
    if (logs.length === 0) return res.send('OK: 0');
    const summary = await BiometricService.processLogs(String(machine._id), logs);
    return res.send(`OK: ${summary.processed}`);
  } catch (error) {
    logger.error('Biometric push error', { error: (error as Error)?.message });
    return res.status(500).send('ERROR');
  }
};
