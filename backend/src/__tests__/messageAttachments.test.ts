/**
 * What a message will accept as an attachment.
 *
 * The regression these exist for: an allowlist keyed on the browser's reported
 * content type. A browser sends `application/octet-stream` whenever it cannot
 * infer a type, so ordinary .zip and .doc files were refused with 415 — and
 * before that list was added there had been no filter at all, so uploads that
 * had always worked stopped working.
 */
import {
  attachmentTypeFor,
  safeAttachmentFilename,
  unsupportedAttachmentMessage,
} from '../constants/messageAttachments';

describe('attachmentTypeFor', () => {
  it.each([
    ['report.pdf', 'application/pdf'],
    ['archive.zip', 'application/zip'],
    ['notes.txt', 'text/plain'],
    ['sheet.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['photo.png', 'image/png'],
    ['photo.jpeg', 'image/jpeg'],
  ])('accepts %s', (name, expected) => {
    expect(attachmentTypeFor(name)).toBe(expected);
  });

  it('does not care what the browser called the file', () => {
    // The live defect. A .zip routinely arrives as application/octet-stream, and
    // keying on that is what refused it. Only the extension is consulted here.
    expect(attachmentTypeFor('archive.zip')).toBe('application/zip');
    expect(attachmentTypeFor('quarterly.doc')).toBe('application/msword');
  });

  it('is case-insensitive about the extension', () => {
    expect(attachmentTypeFor('SCAN.PDF')).toBe('application/pdf');
    expect(attachmentTypeFor('Photo.JPG')).toBe('image/jpeg');
  });

  it('reads the last extension, not the first', () => {
    // `invoice.pdf.exe` is an executable, whatever it wants to look like.
    expect(attachmentTypeFor('invoice.pdf.exe')).toBeNull();
  });

  it.each(['payload.svg', 'page.html', 'setup.exe', 'run.sh', 'lib.dll'])(
    'refuses %s — served from our own origin, and all of these can carry script',
    (name) => {
      expect(attachmentTypeFor(name)).toBeNull();
    },
  );

  it('refuses a file with no extension at all', () => {
    expect(attachmentTypeFor('README')).toBeNull();
    expect(attachmentTypeFor('')).toBeNull();
  });

  it('does not treat a dotfile as an extension', () => {
    expect(attachmentTypeFor('.env')).toBeNull();
  });
});

describe('unsupportedAttachmentMessage', () => {
  it('names the extension and what is accepted', () => {
    const message = unsupportedAttachmentMessage('setup.exe');
    expect(message).toContain('.exe files are not supported');
    expect(message).toContain('.pdf');
  });

  it('says something sensible when there is no extension', () => {
    expect(unsupportedAttachmentMessage('README')).toContain('without an extension');
  });
});

describe('safeAttachmentFilename', () => {
  it('keeps an ordinary name readable', () => {
    expect(safeAttachmentFilename('Q3 report.pdf', 111)).toBe('111-Q3_report.pdf');
  });

  it('strips a path so the write cannot escape the upload directory', () => {
    expect(safeAttachmentFilename('../../etc/passwd', 111)).toBe('111-passwd');
    expect(safeAttachmentFilename('a/b/c.pdf', 111)).toBe('111-c.pdf');
    expect(safeAttachmentFilename('..\\\\..\\\\windows\\\\system.ini', 111)).toBe('111-system.ini');
  });

  it('does not produce a leading-dot name', () => {
    expect(safeAttachmentFilename('...hidden.txt', 111)).toBe('111-hidden.txt');
  });

  it('never produces an empty name', () => {
    expect(safeAttachmentFilename('', 111)).toBe('111-file');
    expect(safeAttachmentFilename('...', 111)).toBe('111-file');
  });

  it('bounds the length', () => {
    const long = `${'a'.repeat(400)}.pdf`;
    expect(safeAttachmentFilename(long, 111).length).toBeLessThanOrEqual(124);
  });
});
