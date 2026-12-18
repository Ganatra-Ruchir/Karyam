// path: frontend/src/lib/reportsAPI.ts
import api from './client';
import { downloadViaApi } from './download';

/**
 * Reports.
 *
 * The storefront reports this module used to expose — product categories, sales
 * over time, top products, inventory and order status — are gone along with the
 * Analytics page that rendered them. What remains is work reporting.
 *
 * `from` and `to` are calendar days (YYYY-MM-DD). The server reads them as whole
 * days in the organisation's time zone, both ends inclusive.
 */
const rangeParams = (from?: string, to?: string, extra: Record<string, string | undefined> = {}) => {
  const params: Record<string, string> = {};
  if (from) params.from = from;
  if (to) params.to = to;
  for (const [key, value] of Object.entries(extra)) if (value) params[key] = value;
  return params;
};

export const reportsAPI = {
  getProjectReports: async (from?: string, to?: string) => {
    const response = await api.get('/reports/projects', { params: rangeParams(from, to) });
    return response.data;
  },

  getTaskReports: async (from?: string, to?: string, projectId?: string) => {
    const response = await api.get('/reports/tasks', { params: rangeParams(from, to, { projectId }) });
    return response.data;
  },

  getTeamProductivity: async (from?: string, to?: string) => {
    const response = await api.get('/reports/team-productivity', { params: rangeParams(from, to) });
    return response.data;
  },

  /** Download the project report as CSV (needs export_reports). */
  exportProjectReport: async (from?: string, to?: string) => {
    const query = new URLSearchParams(rangeParams(from, to)).toString();
    await downloadViaApi(`/reports/projects/export${query ? `?${query}` : ''}`, 'project-report.csv');
  },
};

// Export individual functions for flexibility
export const getProjectReports = reportsAPI.getProjectReports;
export const getTaskReports = reportsAPI.getTaskReports;
export const getTeamProductivity = reportsAPI.getTeamProductivity;
export const exportProjectReport = reportsAPI.exportProjectReport;

export default reportsAPI;
