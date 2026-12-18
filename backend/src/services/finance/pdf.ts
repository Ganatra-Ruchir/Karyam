/**
 * Shared PDF setup for money documents. Noto Sans carries the rupee sign, which
 * the built-in Helvetica does not; if the font files are missing the document
 * falls back to Helvetica and writes "Rs." instead.
 */
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import { roundRupees } from './money';

const FONT_DIR = path.resolve(__dirname, '../../../templates/fonts');
const REGULAR = path.join(FONT_DIR, 'NotoSans-Regular.ttf');
const BOLD = path.join(FONT_DIR, 'NotoSans-Bold.ttf');

export interface MoneyPdf {
  doc: PDFKit.PDFDocument;
  regular: string;
  bold: string;
  /** "₹1,23,456.00", or "Rs. 1,23,456.00" without the font. */
  money: (paise: number) => string;
}

export function createMoneyPdf(options: PDFKit.PDFDocumentOptions = {}): MoneyPdf {
  const doc = new PDFDocument({ size: 'A4', margin: 48, ...options });
  let regular = 'Helvetica';
  let bold = 'Helvetica-Bold';
  let symbol = 'Rs. ';
  if (fs.existsSync(REGULAR) && fs.existsSync(BOLD)) {
    doc.registerFont('Body', REGULAR);
    doc.registerFont('Body-Bold', BOLD);
    regular = 'Body';
    bold = 'Body-Bold';
    symbol = '₹';
  }
  doc.font(regular);
  const money = (paise: number): string => {
    const value = roundRupees(Math.round(paise) / 100);
    const text = Math.abs(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${value < 0 ? '-' : ''}${symbol}${text}`;
  };
  return { doc, regular, bold, money };
}

/** Two-column label/value rows starting at the current y. */
export function keyValueRows(
  pdf: MoneyPdf,
  rows: Array<[string, string]>,
  x: number,
  width: number,
): void {
  const { doc } = pdf;
  for (const [label, value] of rows) {
    const y = doc.y;
    doc.font(pdf.regular).fontSize(9).fillColor('#555555').text(label, x, y, { width: width * 0.45 });
    doc.font(pdf.regular).fontSize(9).fillColor('#000000').text(value || '-', x + width * 0.45, y, { width: width * 0.55 });
    doc.moveDown(0.2);
  }
}

/** Format a date as 02 Dec 2026 in the given zone. */
export const pdfDate = (value: Date | string | undefined, timeZone = 'Asia/Kolkata'): string =>
  value ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone }) : '-';
