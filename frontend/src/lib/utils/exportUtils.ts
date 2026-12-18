import { downloadCsv, toCsv } from '../csvExport';

export const exportToCSV = (data: Record<string, unknown>[], filename: string) => {
  if (!data.length) return;
  const headers = Object.keys(data[0]);
  downloadCsv(toCsv(data, headers.map((h) => [h, (row: Record<string, unknown>) => row[h]] as [string, (row: Record<string, unknown>) => unknown])), filename);
};

export const exportToPDF = (elementId: string) => {
  const element = document.getElementById(elementId);
  if (!element) return;
  window.print();
};

export const exportToJSON = (data: unknown[], filename: string) => {
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filename}.json`;
  a.click();
  URL.revokeObjectURL(url);
};
