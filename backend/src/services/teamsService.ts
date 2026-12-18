import axios from 'axios';
import { logger } from '../utils/logger';

/**
 * Leave cards for a shared Microsoft Teams channel.
 *
 * Same rules as the Slack cards: no reason (often medical or personal) in a
 * channel everyone reads, and no in-card Approve/Reject — a Teams HttpPOST
 * action cannot carry the approver's login, so those buttons always failed.
 * The card links to the approval queue instead.
 */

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

export class TeamsService {
  private webhookUrl: string;

  constructor() {
    this.webhookUrl = process.env.TEAMS_WEBHOOK_URL || '';
  }

  async sendLeaveRequest(leave: any, _manager?: any) {
    if (!this.webhookUrl) return;

    const link = approvalsLink();
    const card: Record<string, unknown> = {
      '@type': 'MessageCard',
      '@context': 'https://schema.org/extensions',
      summary: 'New Leave Request',
      themeColor: '0078D4',
      title: 'New Leave Request',
      sections: [
        {
          activityTitle: memberName(leave),
          activitySubtitle: String(leave?.leaveType ?? ''),
          facts: [
            { name: 'Dates:', value: `${formatDay(leave?.startDate)} - ${formatDay(leave?.endDate)}` },
            { name: 'Days:', value: String(leave?.totalDays ?? '') },
          ]
        }
      ],
    };
    if (link) {
      card.potentialAction = [
        {
          '@type': 'OpenUri',
          name: 'Review in Karyam',
          targets: [{ os: 'default', uri: link }]
        },
      ];
    }

    try {
      await axios.post(this.webhookUrl, card);
    } catch (error) {
      logger.warn(`Teams leave notification failed: ${(error as Error)?.message}`);
    }
  }

  async sendLeaveStatusUpdate(leave: any, status: string) {
    if (!this.webhookUrl) return;

    const color = status === 'approved' ? '36a64f' : 'ff0000';

    const card = {
      '@type': 'MessageCard',
      '@context': 'https://schema.org/extensions',
      summary: `Leave request ${status}`,
      themeColor: color,
      title: `Leave request ${String(status).toUpperCase()}`,
      sections: [
        {
          facts: [
            { name: 'Team member:', value: memberName(leave) },
            { name: 'Type:', value: String(leave?.leaveType ?? '') },
            { name: 'Dates:', value: `${formatDay(leave?.startDate)} - ${formatDay(leave?.endDate)}` }
          ]
        }
      ]
    };

    try {
      await axios.post(this.webhookUrl, card);
    } catch (error) {
      logger.warn(`Teams leave notification failed: ${(error as Error)?.message}`);
    }
  }
}

export default new TeamsService();
