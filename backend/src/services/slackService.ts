import axios from 'axios';
import { logger } from '../utils/logger';

/**
 * Leave cards for a shared Slack channel.
 *
 * Everyone in the channel reads these, so they carry only who, what kind and
 * when — never the reason (it is often medical or personal). Decisions happen in
 * Karyam: the card links to the approval queue, where the approver is
 * authenticated and permission-checked. Interactive Approve/Reject buttons had
 * no endpoint behind them and could never have been authenticated anyway.
 */

/** Slack mrkdwn treats &, < and > as control characters. */
const escapeMrkdwn = (value: unknown): string =>
  String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const memberName = (leave: any): string =>
  [leave?.teamMember?.firstName, leave?.teamMember?.lastName].filter(Boolean).join(' ') || 'A team member';

const formatDay = (value: unknown): string => {
  const date = new Date(value as any);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en-IN', { timeZone: process.env.ORG_TIME_ZONE?.trim() || 'Asia/Kolkata' });
};

const approvalsLink = (): string | null => {
  const base = process.env.FRONTEND_URL?.replace(/\/+$/, '');
  return base ? `${base}/dashboard/teams/approvals?tab=leaves` : null;
};

export class SlackService {
  private webhookUrl: string;

  constructor() {
    this.webhookUrl = process.env.SLACK_WEBHOOK_URL || '';
  }

  async sendLeaveRequest(leave: any, _manager?: any) {
    if (!this.webhookUrl) return;

    const name = escapeMrkdwn(memberName(leave));
    const link = approvalsLink();
    const blocks: any[] = [
      {
        type: 'header',
        text: { type: 'plain_text', text: 'New Leave Request' }
      },
      {
        type: 'section',
        fields: [
          { type: 'mrkdwn', text: `*Team member:*\n${name}` },
          { type: 'mrkdwn', text: `*Type:*\n${escapeMrkdwn(leave?.leaveType)}` },
          { type: 'mrkdwn', text: `*Dates:*\n${formatDay(leave?.startDate)} - ${formatDay(leave?.endDate)}` },
          { type: 'mrkdwn', text: `*Days:*\n${escapeMrkdwn(leave?.totalDays)}` }
        ]
      },
    ];
    if (link) {
      blocks.push({
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: { type: 'plain_text', text: 'Review in Karyam' },
            url: link
          }
        ]
      });
    }

    try {
      await axios.post(this.webhookUrl, { text: `New leave request from ${name}`, blocks });
    } catch (error) {
      logger.warn(`Slack leave notification failed: ${(error as Error)?.message}`);
    }
  }

  async sendLeaveStatusUpdate(leave: any, status: string) {
    if (!this.webhookUrl) return;

    const color = status === 'approved' ? '#36a64f' : '#ff0000';
    const label = escapeMrkdwn(String(status).toUpperCase());

    const message = {
      text: `Leave request ${escapeMrkdwn(status)}`,
      attachments: [
        {
          color,
          blocks: [
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text: `*Leave request ${label}*\n\n*Team member:* ${escapeMrkdwn(memberName(leave))}\n*Type:* ${escapeMrkdwn(leave?.leaveType)}\n*Dates:* ${formatDay(leave?.startDate)} - ${formatDay(leave?.endDate)}`
              }
            }
          ]
        }
      ]
    };

    try {
      await axios.post(this.webhookUrl, message);
    } catch (error) {
      logger.warn(`Slack leave notification failed: ${(error as Error)?.message}`);
    }
  }
}

export default new SlackService();
