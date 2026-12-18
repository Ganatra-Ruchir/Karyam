/**
 * The completion certificate: the person's name on a page they can keep.
 *
 * Built and streamed on demand rather than written to disk. It used to write a
 * timestamped PDF into `public/certificates/` and hand back a URL — a directory
 * nothing serves, so the file was unreachable even when it was produced, and one
 * more file accumulated on every request. Nothing ever called it, so neither
 * showed up.
 *
 * The layout lives in one function on purpose. A supplied template replaces the
 * body of `drawCertificate` and nothing else: what the certificate SAYS is
 * decided here, and who may have one is decided by the caller.
 */

import PDFDocument from 'pdfkit';
import CourseEnrollment from '../models/CourseEnrollment';
import { resolveOrgTimeZone } from '../models/AdminSettings';

/**
 * Whether an outcome meets the programme's bar. A programme with no pass mark
 * has no assessment, and one with no attendance minimum does not track it.
 */
export const meetsPassCriteria = (
  program: { passMark?: number | null; minAttendancePercent?: number | null },
  outcome: { score?: number | null; attendancePercent?: number | null },
): boolean => {
  if (typeof program.passMark === 'number') {
    if (typeof outcome.score !== 'number' || outcome.score < program.passMark) return false;
  }
  if (typeof program.minAttendancePercent === 'number' && program.minAttendancePercent > 0) {
    if (typeof outcome.attendancePercent !== 'number' || outcome.attendancePercent < program.minAttendancePercent) {
      return false;
    }
  }
  return true;
};

/** A filename that survives a Content-Disposition header and a filesystem. */
const safeFilePart = (value: string): string =>
  value.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'certificate';

export interface CertificateDocument {
  doc: PDFKit.PDFDocument;
  filename: string;
  /** Who it names, so the caller can authorise before a byte is written. */
  teamMemberId: string;
}

/**
 * Build the certificate for a completed enrolment.
 *
 * Returns the document without ending it, so the caller pipes it to wherever it
 * is going and closes it there.
 */
export const buildCertificate = async (enrollmentId: string): Promise<CertificateDocument> => {
  const enrollment = await CourseEnrollment.findById(enrollmentId)
    .populate('teamMember', 'firstName lastName email teamMemberId')
    .populate('program', 'title description duration instructor passMark minAttendancePercent');

  if (!enrollment) {
    throw new CertificateError('Enrollment not found', 404);
  }
  if (enrollment.status !== 'completed') {
    throw new CertificateError('This training is not completed yet', 409);
  }

  const teamMember = enrollment.teamMember as any;
  const program = enrollment.program as any;
  if (!teamMember || !program) {
    throw new CertificateError('This enrolment is missing its team member or programme', 409);
  }
  // A certificate exists only once it has been issued, and only for an outcome
  // that meets the programme's bar — completing is not by itself passing.
  if (!enrollment.certificateIssued) {
    throw new CertificateError('No certificate has been issued for this training yet', 409);
  }
  if (!meetsPassCriteria(program, enrollment)) {
    throw new CertificateError('This result does not meet the programme pass criteria', 409);
  }

  const timeZone = await resolveOrgTimeZone();

  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margins: { top: 50, bottom: 50, left: 50, right: 50 },
  });

  drawCertificate(doc, { enrollment, teamMember, program, enrollmentId, timeZone });

  const name = safeFilePart(`${teamMember.firstName ?? ''} ${teamMember.lastName ?? ''}`.trim());
  const title = safeFilePart(String(program.title ?? 'training'));

  return {
    doc,
    filename: `certificate_${name}_${title}.pdf`,
    teamMemberId: String(teamMember._id ?? teamMember),
  };
};

/** Raised with the status the caller should answer with. */
export class CertificateError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message);
    this.name = 'CertificateError';
  }
}

/**
 * Everything the certificate says and how it looks.
 *
 * The seam for a supplied design: replace this body, keep the signature, and
 * nothing else in the system has to change.
 */
function drawCertificate(
  doc: PDFKit.PDFDocument,
  { enrollment, teamMember, program, enrollmentId, timeZone }: {
    enrollment: any; teamMember: any; program: any; enrollmentId: string; timeZone: string;
  },
): void {

    // Certificate border
    doc.rect(30, 30, doc.page.width - 60, doc.page.height - 60).stroke();
    doc.rect(35, 35, doc.page.width - 70, doc.page.height - 70).stroke();

    // Title
    doc.fontSize(40)
      .font('Helvetica-Bold')
      .fillColor('#1a56db')
      .text('CERTIFICATE OF COMPLETION', 0, 100, { align: 'center' });

    // Subtitle
    doc.fontSize(16)
      .font('Helvetica')
      .fillColor('#000000')
      .text('This is to certify that', 0, 180, { align: 'center' });

    // Team Member name
    doc.fontSize(32)
      .font('Helvetica-Bold')
      .fillColor('#1a56db')
      .text(`${teamMember.firstName} ${teamMember.lastName}`, 0, 220, { align: 'center' });

    // Body text
    doc.fontSize(16)
      .font('Helvetica')
      .fillColor('#000000')
      .text('has successfully completed the training program', 0, 280, { align: 'center' });

    // Program title
    doc.fontSize(24)
      .font('Helvetica-Bold')
      .fillColor('#1a56db')
      .text(program.title, 0, 320, { align: 'center', width: doc.page.width });

    // Program details
    doc.fontSize(14)
      .font('Helvetica')
      .fillColor('#000000')
      .text(`Duration: ${program.duration} hours`, 0, 380, { align: 'center' });

    if (typeof enrollment.score === 'number') {
      doc.text(`Score: ${enrollment.score}%`, 0, 405, { align: 'center' });
    }

    // Date
    const completionDate: Date = enrollment.completionDate || enrollment.certificateIssuedAt || new Date();
    doc.fontSize(14)
      .text(
        `Date: ${completionDate.toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric', timeZone })}`,
        0, 450, { align: 'center' },
      );

    // Instructor signature
    doc.fontSize(12)
      .font('Helvetica-Bold')
      .text('_______________________', 150, 520, { align: 'left' });
    doc.fontSize(10)
      .font('Helvetica')
      .text(program.instructor || 'Instructor', 150, 545, { align: 'left' });
    doc.text('Instructor', 150, 560, { align: 'left' });

    // HR signature
    doc.fontSize(12)
      .font('Helvetica-Bold')
      .text('_______________________', doc.page.width - 300, 520, { align: 'left' });
    doc.fontSize(10)
      .font('Helvetica')
      .text('HR Manager', doc.page.width - 300, 545, { align: 'left' });
    doc.text('Human Resources', doc.page.width - 300, 560, { align: 'left' });

    // Certificate ID
    doc.fontSize(8)
      .fillColor('#666666')
      .text(`Certificate ID: ${enrollmentId}`, 0, doc.page.height - 60, { align: 'center' });

}
