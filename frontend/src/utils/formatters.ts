/**
 * Older formatting helpers, kept for existing imports. They delegate to
 * `@/lib/format` (en-IN, ₹, org time zone); new code should import from there.
 */
import { formatDate as formatDateIN, formatINR, formatNumberIN, formatPercent } from '@/lib/format';

/** Rupees by default; another ISO currency code still renders with en-IN grouping. */
export const formatCurrency = (amount: number, currency = 'INR'): string => {
  if (currency === 'INR') return formatINR(amount, { decimals: 2 });
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount);
};

/** `value` is a 0–1 ratio. */
export const formatPercentage = (value: number, decimals = 2): string =>
  formatPercent(value, { fraction: true, decimals });

export const formatDate = (date: Date | string): string => formatDateIN(date);

export const formatNumber = (value: number, decimals = 2): string => formatNumberIN(value, { decimals });
