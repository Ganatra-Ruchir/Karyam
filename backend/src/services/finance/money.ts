/**
 * Money helpers. New finance models store integer paise; older ones store rupees
 * rounded to two decimals. Conversion happens at one boundary, here.
 */

/** Rupees (number or numeric string) → integer paise, or null when unusable or negative. */
export function toPaise(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const rupees = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(rupees) || rupees < 0) return null;
  const paise = Math.round(rupees * 100);
  return Number.isSafeInteger(paise) ? paise : null;
}

export const paiseToRupees = (paise: number): number => Math.round(paise) / 100;

/** Round a rupee figure to 2 decimals. */
export const roundRupees = (value: number): number => Math.round(value * 100) / 100;

/** Paise rounded to the nearest whole rupee (statutory figures are whole rupees). */
export const roundToRupee = (paise: number): number => Math.round(paise / 100) * 100;

/** Paise rounded up to the next whole rupee (ESI rounds contributions up). */
export const ceilToRupee = (paise: number): number => Math.ceil(paise / 100) * 100;

const INR_OPTIONS: Intl.NumberFormatOptions = {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
};

/** "₹1,23,456.00" — Indian digit grouping. */
export const formatINR = (rupees: number): string => roundRupees(rupees).toLocaleString('en-IN', INR_OPTIONS);
export const formatINRFromPaise = (paise: number): string => formatINR(Math.round(paise) / 100);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (month: number): string => MONTHS[month - 1] ?? String(month);

/** Calendar days in a month (month 1–12). */
export const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();
