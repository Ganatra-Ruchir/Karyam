import { Request, Response } from 'express';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import Policy from '../models/Policy';
import PolicyAcknowledgment from '../models/PolicyAcknowledgment';
import PolicyAccessLog from '../models/PolicyAccessLog';
import TeamMember from '../models/TeamMember';
import { recordHRAudit } from '../utils/hrAudit';
import { toCsv } from '../utils/textSafety';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayEndInstant, zonedDayStartInstant } from '../constants/workingHours';
import { logger } from '../utils/logger';
import { acknowledgedMemberIds, acknowledgmentDeadline, findTargetedMembers } from '../services/policyAudienceService';

type Row = Record<string, unknown>;

const readId = (value: unknown): string | null =>
  typeof value === 'string' && mongoose.isValidObjectId(value) ? value : null;

const readText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const FORMATS = new Set(['json', 'csv', 'pdf']);
const readFormat = (value: unknown): string => {
  const format = readText(value) || 'json';
  return FORMATS.has(format) ? format : 'json';
};

/** startDate/endDate ('YYYY-MM-DD') as an instant range in the organisation's time zone. */
async function readDateRange(req: Request): Promise<{ $gte?: Date; $lte?: Date } | null> {
  const timeZone = await resolveOrgTimeZone();
  const parse = (value: unknown, end: boolean): Date | null => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const day = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(day.getTime())) return null;
    return end ? zonedDayEndInstant(day, timeZone) : zonedDayStartInstant(day, timeZone);
  };
  const from = parse(req.query.startDate, false);
  const to = parse(req.query.endDate, true);
  if (!from && !to) return null;
  return { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
}

const percent = (part: number, whole: number): number =>
  whole > 0 ? Math.min(100, Math.max(0, Math.round((part / whole) * 10000) / 100)) : 0;

/**
 * Per published policy: how many current, active members it targets and how
 * many of THEM hold a valid acknowledgment of the current version.
 *
 * Counting every acknowledgment row (leavers, people no longer targeted, older
 * versions) is what produced rates over 100% and negative "pending" figures.
 */
export const generateComplianceReport = async (req: Request, res: Response) => {
  try {
    const format = readFormat(req.query.format);
    const policyId = readId(req.query.policyId);
    const department = readText(req.query.department);

    const filter: Record<string, unknown> = { status: 'published' };
    if (policyId) filter._id = policyId;

    const policies = await Policy.find(filter);

    const reportData: Row[] = [];
    for (const policy of policies) {
      // The same audience and acknowledgment-cycle rules the policy screens use.
      const targeted = (await findTargetedMembers(policy, '_id department'))
        .filter((m) => !department || m.department === department);
      const acked = await acknowledgedMemberIds(policy);
      const totalTargeted = targeted.length;
      const totalAcknowledged = targeted.filter((m) => acked.has(String(m._id))).length;
      const totalPending = Math.max(0, totalTargeted - totalAcknowledged);
      const deadline = acknowledgmentDeadline(policy);
      const overdue = policy.acknowledgmentType === 'mandatory_grace' && deadline && Date.now() > deadline.getTime()
        ? totalPending
        : 0;

      reportData.push({
        policyId: String(policy._id),
        policyTitle: policy.title,
        category: policy.category,
        version: policy.version,
        acknowledgmentType: policy.acknowledgmentType,
        totalTargeted,
        totalAcknowledged,
        totalPending,
        overdue,
        complianceRate: percent(totalAcknowledged, totalTargeted).toFixed(2),
        publishedAt: policy.publishedAt,
        effectiveDate: policy.effectiveDate,
      });
    }

    await recordHRAudit(req, {
      action: 'compliance_report_generated',
      entityType: 'report',
      changes: { format, policyId, department: department || undefined },
    });

    if (format === 'pdf') return sendPdf(res, reportData, 'Compliance Report');
    if (format === 'csv') return sendCsv(res, reportData, 'compliance_report');

    res.json({ generatedAt: new Date(), totalPolicies: reportData.length, data: reportData });
  } catch (error) {
    logger.error('Error generating compliance report', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error generating compliance report' });
  }
};

export const generateAuditReport = async (req: Request, res: Response) => {
  try {
    const format = readFormat(req.query.format);
    const policyId = readId(req.query.policyId);
    const userId = readId(req.query.userId);
    const action = readText(req.query.action);

    const filter: Record<string, unknown> = {};
    if (policyId) filter.policyId = policyId;
    if (userId) filter.userId = userId;
    if (action) filter.action = action;
    const range = await readDateRange(req);
    if (range) filter.accessedAt = range;

    const logs = await PolicyAccessLog.find(filter)
      .populate('policyId', 'title category version')
      .populate('userId', 'name email')
      .populate('teamMemberId', 'firstName lastName email')
      .sort({ accessedAt: -1 })
      .limit(10000)
      .lean();

    const reportData: Row[] = logs.map((log: any) => ({
      timestamp: log.accessedAt,
      policy: log.policyId?.title || 'N/A',
      category: log.policyId?.category || 'N/A',
      user: log.userId?.name || 'Unknown',
      teamMember: log.teamMemberId ? `${log.teamMemberId.firstName} ${log.teamMemberId.lastName}` : 'N/A',
      action: log.action,
      actionDetails: log.actionDetails,
      ipAddress: log.ipAddress,
      deviceInfo: typeof log.deviceInfo === 'object' ? JSON.stringify(log.deviceInfo) : log.deviceInfo,
      duration: log.duration,
    }));

    await recordHRAudit(req, {
      action: 'audit_report_generated',
      entityType: 'report',
      changes: { format, policyId, userId, action: action || undefined, rows: reportData.length },
    });

    if (format === 'pdf') return sendPdf(res, reportData, 'Audit Trail Report');
    if (format === 'csv') return sendCsv(res, reportData, 'audit_report');

    res.json({ generatedAt: new Date(), totalRecords: reportData.length, data: reportData });
  } catch (error) {
    logger.error('Error generating audit report', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error generating audit report' });
  }
};

export const generateAcknowledgmentReport = async (req: Request, res: Response) => {
  try {
    const format = readFormat(req.query.format);
    const policyId = readId(req.query.policyId);
    const teamMemberId = readId(req.query.teamMemberId);

    const filter: Record<string, unknown> = { isValid: true };
    if (policyId) filter.policyId = policyId;
    if (teamMemberId) filter.teamMemberId = teamMemberId;
    const range = await readDateRange(req);
    if (range) filter.acknowledgedAt = range;

    const acknowledgments = await PolicyAcknowledgment.find(filter)
      .populate('policyId', 'title category version')
      .populate('teamMemberId', 'firstName lastName email department position')
      .sort({ acknowledgedAt: -1 })
      .limit(10000)
      .lean();

    const reportData: Row[] = acknowledgments.map((ack: any) => ({
      acknowledgedAt: ack.acknowledgedAt,
      policy: ack.policyId?.title || 'N/A',
      policyVersion: ack.policyVersion,
      category: ack.policyId?.category || 'N/A',
      teamMember: ack.teamMemberId ? `${ack.teamMemberId.firstName} ${ack.teamMemberId.lastName}` : 'N/A',
      email: ack.teamMemberId?.email,
      department: ack.teamMemberId?.department,
      position: ack.teamMemberId?.position,
      verificationMethod: ack.verificationMethod,
      ipAddress: ack.ipAddress,
      signatureHash: ack.signatureHash,
    }));

    await recordHRAudit(req, {
      action: 'acknowledgment_report_generated',
      entityType: 'report',
      changes: { format, policyId, teamMemberId, rows: reportData.length },
    });

    if (format === 'pdf') return sendPdf(res, reportData, 'Acknowledgment Report');
    if (format === 'csv') return sendCsv(res, reportData, 'acknowledgment_report');

    res.json({ generatedAt: new Date(), totalAcknowledgments: reportData.length, data: reportData });
  } catch (error) {
    logger.error('Error generating acknowledgment report', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error generating acknowledgment report' });
  }
};

const formatCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  return String(value);
};

const sendPdf = (res: Response, data: Row[], title: string) => {
  const doc = new PDFDocument({ margin: 50 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${title.replace(/\s+/g, '_')}_${Date.now()}.pdf"`);
  doc.pipe(res);

  doc.fontSize(20).text(title, { align: 'center' });
  doc.moveDown();
  doc.fontSize(10).text(`Generated: ${formatCell(new Date())}`, { align: 'center' });
  doc.moveDown(2);

  if (data.length === 0) doc.fontSize(12).text('No records match the selected filters.');
  data.forEach((item, index) => {
    doc.fontSize(12).text(`Record ${index + 1}:`, { underline: true });
    Object.entries(item).forEach(([key, value]) => {
      doc.fontSize(10).text(`${key}: ${formatCell(value)}`);
    });
    doc.moveDown();
    if (doc.y > 700) doc.addPage();
  });

  doc.end();
};

/** RFC 4180 with spreadsheet-formula neutralisation (see utils/textSafety). */
const sendCsv = (res: Response, data: Row[], filename: string) => {
  if (data.length === 0) {
    return res.status(400).json({ message: 'No data to export' });
  }
  const headers = Object.keys(data[0]);
  const csv = toCsv(data, headers.map((h) => [h, (row: Row) => formatCell(row[h])] as [string, (row: Row) => unknown]));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}_${Date.now()}.csv"`);
  // The byte-order mark makes Excel read the file as UTF-8 (₹, Indic names).
  res.send(`\uFEFF${csv}`);
};

export const getReportStatistics = async (_req: Request, res: Response) => {
  try {
    const [totalPolicies, totalAcknowledgments, totalAccessLogs, totalTeamMembers, recentLogs] = await Promise.all([
      Policy.countDocuments({ status: 'published' }),
      PolicyAcknowledgment.countDocuments({ isValid: true }),
      PolicyAccessLog.countDocuments(),
      TeamMember.countDocuments({ status: 'active' }),
      PolicyAccessLog.find()
        .sort({ accessedAt: -1 })
        .limit(10)
        .populate('policyId', 'title')
        .populate('userId', 'name')
        .lean(),
    ]);

    res.json({
      statistics: { totalPolicies, totalAcknowledgments, totalAccessLogs, totalTeamMembers },
      recentActivity: recentLogs,
    });
  } catch (error) {
    logger.error('Error fetching report statistics', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching report statistics' });
  }
};
