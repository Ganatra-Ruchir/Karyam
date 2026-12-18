import { Request, Response } from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import PolicyAcknowledgment from '../models/PolicyAcknowledgment';
import PolicyOTP, { POLICY_OTP_MAX_ATTEMPTS } from '../models/PolicyOTP';
import TeamMember from '../models/TeamMember';
import Policy, { IPolicy } from '../models/Policy';
import HRAuditLog from '../models/HRAuditLog';
import { sendEmail } from '../utils/emailService';
import { logger } from '../utils/logger';
import { holdsAllPermissions } from '../utils/authorization';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';
import { toCsv } from '../utils/textSafety';
import { invalidateOverallAnalyticsCache } from './policyAnalyticsController';
import { logPolicyAccess } from './policyAccessLogController';
import {
  countingAcknowledgmentFilter,
  findTargetedMembers,
  hasAcknowledgedCurrentCycle,
  isMemberTargeted,
  isPolicyInEffect,
} from '../services/policyAudienceService';
import { escapeHtml } from '../services/policyNotificationService';
import { hashSensitiveData } from '../services/policyEncryption';

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_SIGNATURE_LENGTH = 120;

const userOf = (req: Request): any => (req as any).user;

const otpSecret = (): string => process.env.POLICY_OTP_SECRET || process.env.JWT_SECRET || 'policy-otp';
const hashOtp = (teamMemberId: unknown, policyId: unknown, otp: string): string =>
  crypto.createHmac('sha256', otpSecret()).update(`${String(teamMemberId)}:${String(policyId)}:${otp}`).digest('hex');
const sameHash = (a: string, b: string): boolean => {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

type SigningContext = { memberId: mongoose.Types.ObjectId; policy: IPolicy };

/**
 * Everything that must hold before the caller may act on a policy for
 * themselves: they have a linked, active team member record; the policy is
 * published, in effect and aimed at them; and they have not already
 * acknowledged the current cycle. Sends the error response and returns null
 * otherwise.
 */
const loadSigningContext = async (req: Request, res: Response, policyId: unknown): Promise<SigningContext | null> => {
  const memberId = await findLinkedTeamMemberId(userOf(req));
  if (!memberId) {
    res.status(403).json({ message: 'Your account is not linked to a team member record, so it cannot acknowledge policies.' });
    return null;
  }
  if (typeof policyId !== 'string' || !mongoose.Types.ObjectId.isValid(policyId)) {
    res.status(400).json({ message: 'A valid policy id is required' });
    return null;
  }
  const policy = await Policy.findById(policyId);
  if (!policy || !isPolicyInEffect(policy) || !(await isMemberTargeted(policy, memberId))) {
    res.status(404).json({ message: 'This policy is not available for you to acknowledge' });
    return null;
  }
  if (await hasAcknowledgedCurrentCycle(policy, memberId)) {
    res.status(409).json({ message: 'You have already acknowledged this policy' });
    return null;
  }
  return { memberId, policy };
};

export const sendPolicyOTP = async (req: Request, res: Response) => {
  try {
    const ctx = await loadSigningContext(req, res, req.body?.policyId);
    if (!ctx) return;
    if (!ctx.policy.requiresOtp) return res.status(400).json({ message: 'This policy does not require an OTP' });

    const member = await TeamMember.findById(ctx.memberId).select('firstName email').lean();
    if (!member?.email) return res.status(400).json({ message: 'Your team member record has no email address' });

    const otp = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);
    await PolicyOTP.deleteMany({ teamMemberId: ctx.memberId, policyId: ctx.policy._id });
    const record = await PolicyOTP.create({
      teamMemberId: ctx.memberId,
      policyId: ctx.policy._id,
      otpHash: hashOtp(ctx.memberId, ctx.policy._id, otp),
      expiresAt,
    });

    try {
      await sendEmail({
        to: member.email,
        subject: 'Your policy acknowledgment code',
        html: `
          <p>Hello ${escapeHtml(member.firstName)},</p>
          <p>Your code to acknowledge <strong>${escapeHtml(ctx.policy.title)}</strong> is:</p>
          <p style="font-size: 28px; letter-spacing: 6px; font-weight: bold;">${otp}</p>
          <p>It expires in 10 minutes. If you did not ask for it, you can ignore this email.</p>
        `,
      });
    } catch (emailError) {
      await record.deleteOne();
      logger.warn('Policy OTP email failed', { error: (emailError as Error)?.message });
      return res.status(502).json({ message: 'The code could not be emailed. Please try again shortly.' });
    }

    res.json({ message: 'A code has been sent to your email', expiresAt });
  } catch (error: any) {
    logger.error('Error sending policy OTP', { error: error?.message });
    res.status(500).json({ message: 'Error sending OTP' });
  }
};

export const verifyPolicyOTP = async (req: Request, res: Response) => {
  try {
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    if (!/^\d{6}$/.test(otp)) return res.status(400).json({ message: 'Enter the 6-digit code' });

    const ctx = await loadSigningContext(req, res, req.body?.policyId);
    if (!ctx) return;

    const record = await PolicyOTP.findOne({
      teamMemberId: ctx.memberId,
      policyId: ctx.policy._id,
      verified: false,
      expiresAt: { $gt: new Date() },
    });
    if (!record) return res.status(400).json({ message: 'No active code. Please request a new one.' });

    if (record.attempts >= POLICY_OTP_MAX_ATTEMPTS) {
      await record.deleteOne();
      return res.status(429).json({ message: 'Too many incorrect attempts. Please request a new code.' });
    }

    if (!sameHash(record.otpHash, hashOtp(ctx.memberId, ctx.policy._id, otp))) {
      const updated = await PolicyOTP.findOneAndUpdate(
        { _id: record._id, attempts: { $lt: POLICY_OTP_MAX_ATTEMPTS } },
        { $inc: { attempts: 1 } },
        { new: true },
      );
      const remaining = Math.max(0, POLICY_OTP_MAX_ATTEMPTS - (updated?.attempts ?? POLICY_OTP_MAX_ATTEMPTS));
      if (remaining === 0) await PolicyOTP.deleteOne({ _id: record._id });
      return res.status(400).json({ message: 'Incorrect code', attemptsRemaining: remaining });
    }

    const verified = await PolicyOTP.findOneAndUpdate(
      { _id: record._id, verified: false },
      { $set: { verified: true, verifiedAt: new Date(), expiresAt: new Date(Date.now() + OTP_TTL_MS) } },
      { new: true },
    );
    if (!verified) return res.status(409).json({ message: 'This code has already been used' });
    res.json({ message: 'Code verified', verified: true });
  } catch (error: any) {
    logger.error('Error verifying policy OTP', { error: error?.message });
    res.status(500).json({ message: 'Error verifying OTP' });
  }
};

/**
 * The caller acknowledges a policy for THEMSELVES. Who signs, which policy,
 * its version and content are all taken from the server — never the body —
 * and OTP is enforced from the policy's own flag.
 */
export const createPolicyAcknowledgment = async (req: Request, res: Response) => {
  try {
    const { hasRead, hasUnderstood, agreesToFollow } = req.body ?? {};
    const missingConfirmations = [
      hasRead === true ? null : 'that you have read this policy',
      hasUnderstood === true ? null : 'that you understand this policy',
      agreesToFollow === true ? null : 'that you agree to follow this policy',
    ].filter(Boolean);
    if (missingConfirmations.length > 0) {
      return res.status(400).json({ message: `You must confirm ${missingConfirmations.join(', ')} to acknowledge this policy` });
    }

    const signature = typeof req.body?.signature === 'string' ? req.body.signature.trim() : '';
    if (!signature) return res.status(400).json({ message: 'Signature is required' });
    if (signature.length > MAX_SIGNATURE_LENGTH) return res.status(400).json({ message: 'Signature is too long' });

    const ctx = await loadSigningContext(req, res, req.body?.policyId);
    if (!ctx) return;
    const { memberId, policy } = ctx;

    let otpVerified = false;
    if (policy.requiresOtp) {
      // Consumed atomically so one verified code signs exactly once.
      const otp = await PolicyOTP.findOneAndDelete({
        teamMemberId: memberId,
        policyId: policy._id,
        verified: true,
        expiresAt: { $gt: new Date() },
      });
      if (!otp) return res.status(400).json({ message: 'This policy requires email verification. Verify the code first.' });
      otpVerified = true;
    }

    const acknowledgedAt = new Date();
    let acknowledgment;
    try {
      acknowledgment = await PolicyAcknowledgment.create({
        teamMemberId: memberId,
        policyId: policy._id,
        policyName: policy.title,
        policyVersion: policy.version,
        policyContent: policy.description,
        signature,
        signatureHash: hashSensitiveData(`${memberId}:${policy._id}:${policy.version}:${signature}:${acknowledgedAt.toISOString()}`),
        signedByUser: userOf(req)._id,
        acknowledgedAt,
        hasRead: true,
        hasUnderstood: true,
        agreesToFollow: true,
        agreedToTerms: true,
        verificationMethod: otpVerified ? 'otp' : 'signature',
        otpVerified,
        ipAddress: req.ip,
        deviceInfo: req.get('user-agent'),
      });
    } catch (error: any) {
      if (error?.code === 11000) return res.status(409).json({ message: 'You have already acknowledged this policy' });
      throw error;
    }

    await HRAuditLog.create({
      action: 'policy_acknowledged',
      entityType: 'policy',
      entityId: acknowledgment._id,
      performedBy: userOf(req)._id,
      ipAddress: req.ip,
    }).catch(() => undefined);
    logPolicyAccess(policy._id.toString(), userOf(req)._id, 'acknowledge', req, memberId.toString());

    invalidateOverallAnalyticsCache();
    res.status(201).json(acknowledgment);
  } catch (error: any) {
    logger.error('Error creating policy acknowledgment', { error: error?.message });
    res.status(400).json({ message: 'Error creating acknowledgment' });
  }
};

/** A member's valid acknowledgments: their own, or anyone's for view_policy_acknowledgments. */
export const getTeamMemberPolicies = async (req: Request, res: Response) => {
  try {
    const { teamMemberId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(teamMemberId)) return res.status(400).json({ message: 'Invalid team member id' });

    const own = await findLinkedTeamMemberId(userOf(req));
    const isOwn = !!own && own.toString() === teamMemberId;
    if (!isOwn && !holdsAllPermissions(userOf(req), ['view_policy_acknowledgments'])) {
      return res.status(403).json({ message: 'You can only view your own acknowledgments' });
    }

    const acknowledgments = await PolicyAcknowledgment.find({ teamMemberId, isValid: true })
      .select('-signatureHash -ipAddress -deviceInfo')
      .sort({ acknowledgedAt: -1 })
      .lean();
    res.json(acknowledgments);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching policies' });
  }
};

const clampLimit = (raw: unknown, fallback: number, max: number): number => {
  const n = parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};

export const getAllPolicyAcknowledgments = async (req: Request, res: Response) => {
  try {
    const { policyId, teamMemberId, limit } = req.query;
    const filter: Record<string, unknown> = { isValid: true };
    if (typeof policyId === 'string' && mongoose.Types.ObjectId.isValid(policyId)) filter.policyId = policyId;
    if (typeof teamMemberId === 'string' && mongoose.Types.ObjectId.isValid(teamMemberId)) filter.teamMemberId = teamMemberId;

    const acknowledgments = await PolicyAcknowledgment.find(filter)
      .select('-signatureHash')
      .populate('teamMemberId', 'firstName lastName teamMemberId email')
      .sort({ acknowledgedAt: -1 })
      .limit(clampLimit(limit, 200, 500))
      .lean();
    res.json(acknowledgments);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching acknowledgments' });
  }
};

export const getPolicyAcknowledgmentBreakdown = async (req: Request, res: Response) => {
  try {
    const policy = await Policy.findById(req.params.policyId);
    if (!policy) return res.status(404).json({ message: 'Policy not found' });

    const [targeted, acknowledgments] = await Promise.all([
      findTargetedMembers(policy, '_id firstName lastName teamMemberId email department position'),
      PolicyAcknowledgment.find(countingAcknowledgmentFilter(policy))
        .populate('teamMemberId', 'firstName lastName teamMemberId email')
        .sort({ acknowledgedAt: -1 })
        .lean(),
    ]);
    const targetedIds = new Set(targeted.map((m) => String(m._id)));
    const counted = acknowledgments.filter((a: any) => targetedIds.has(String(a.teamMemberId?._id ?? a.teamMemberId)));
    const acknowledgedIds = new Set(counted.map((a: any) => String(a.teamMemberId?._id ?? a.teamMemberId)));

    res.json({
      acknowledged: counted.map((a: any) => ({
        _id: a._id,
        teamMember: a.teamMemberId,
        acknowledgedAt: a.acknowledgedAt,
        policyVersion: a.policyVersion,
        verificationMethod: a.verificationMethod,
        signature: a.signature,
      })),
      pending: targeted
        .filter((m) => !acknowledgedIds.has(String(m._id)))
        .map((m) => ({ _id: m._id, firstName: m.firstName, lastName: m.lastName, teamMemberId: m.teamMemberId, email: m.email })),
      total: targeted.length,
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching breakdown' });
  }
};

export const revokeAcknowledgment = async (req: Request, res: Response) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3) return res.status(400).json({ message: 'A reason is required to revoke an acknowledgment' });
    if (reason.length > 500) return res.status(400).json({ message: 'Reason is too long' });

    const acknowledgment = await PolicyAcknowledgment.findOneAndUpdate(
      { _id: req.params.id, isValid: true },
      { $set: { isValid: false, invalidatedAt: new Date(), invalidatedReason: reason } },
      { new: true },
    );
    if (!acknowledgment) {
      const exists = await PolicyAcknowledgment.exists({ _id: req.params.id });
      return exists
        ? res.status(409).json({ message: 'This acknowledgment has already been revoked' })
        : res.status(404).json({ message: 'Acknowledgment not found' });
    }

    await HRAuditLog.create({
      action: 'policy_acknowledgment_revoked',
      entityType: 'policy',
      entityId: acknowledgment._id,
      performedBy: userOf(req)._id,
      changes: { reason },
    }).catch(() => undefined);

    invalidateOverallAnalyticsCache();
    res.json({ message: 'Acknowledgment revoked successfully' });
  } catch (error: any) {
    res.status(500).json({ message: 'Error revoking acknowledgment' });
  }
};

export const exportComplianceReport = async (req: Request, res: Response) => {
  try {
    const { policyId, startDate, endDate } = req.query;
    const filter: Record<string, any> = { isValid: true };
    if (typeof policyId === 'string' && mongoose.Types.ObjectId.isValid(policyId)) filter.policyId = policyId;
    const start = typeof startDate === 'string' && startDate ? new Date(startDate) : null;
    const end = typeof endDate === 'string' && endDate ? new Date(endDate) : null;
    if ((start && Number.isNaN(start.getTime())) || (end && Number.isNaN(end.getTime()))) {
      return res.status(400).json({ message: 'Invalid date range' });
    }
    if (start || end) {
      filter.acknowledgedAt = {};
      if (start) filter.acknowledgedAt.$gte = start;
      if (end) filter.acknowledgedAt.$lte = end;
    }

    const acknowledgments = await PolicyAcknowledgment.find(filter)
      .populate('teamMemberId', 'firstName lastName teamMemberId email department position')
      .populate('policyId', 'title category version')
      .sort({ acknowledgedAt: -1 })
      .limit(50000)
      .lean();

    const csv = toCsv(acknowledgments as any[], [
      ['Team Member ID', (a) => a.teamMemberId?.teamMemberId],
      ['First Name', (a) => a.teamMemberId?.firstName],
      ['Last Name', (a) => a.teamMemberId?.lastName],
      ['Email', (a) => a.teamMemberId?.email],
      ['Department', (a) => a.teamMemberId?.department],
      ['Position', (a) => a.teamMemberId?.position],
      ['Policy Title', (a) => a.policyId?.title ?? a.policyName],
      ['Category', (a) => a.policyId?.category],
      ['Policy Version', (a) => a.policyVersion],
      ['Acknowledged At', (a) => a.acknowledgedAt],
      ['Verification Method', (a) => a.verificationMethod],
      ['IP Address', (a) => a.ipAddress],
    ]);
    const filename = `compliance-report-${new Date().toISOString().split('T')[0]}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(`﻿${csv}`);
  } catch (error: any) {
    res.status(500).json({ message: 'Error exporting compliance report' });
  }
};
