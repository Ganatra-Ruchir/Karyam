/**
 * RFC 4180 CSV with spreadsheet formula injection neutralised: a cell that
 * starts with = + - @ (or a tab / carriage return) is prefixed with a quote so
 * Excel and Sheets show it as text instead of evaluating it.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv<T>(rows: readonly T[], columns: ReadonlyArray<[string, (row: T) => unknown]>): string {
  const header = columns.map(([name]) => csvCell(name)).join(',');
  const body = rows.map((row) => columns.map(([, get]) => csvCell(get(row))).join(','));
  return [header, ...body].join('\r\n');
}

/** Trigger a browser download of CSV text (BOM included so Excel reads UTF-8). */
export function downloadCsv(csv: string, filename: string): void {
  const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Save a Blob (e.g. a CSV/PDF the server produced) under a file name. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
