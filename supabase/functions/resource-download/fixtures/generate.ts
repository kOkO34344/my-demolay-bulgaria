/**
 * The PDF fixtures. All text is fictional. The small files are committed; the large ones (100 pages,
 * 15 MiB) are built in memory by the tests, or written for a manual run:
 *   scripts/deno.sh run --allow-read --allow-write --allow-env \
 *     supabase/functions/resource-download/fixtures/generate.ts <directory> [--large]
 */
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';

/** Fixed dates, so a second run writes the same bytes. */
const DATE = new Date('2027-01-01T00:00:00Z');

export async function samplePdf(
  pages: number,
  options: { padBytes?: number; title?: string } = {},
): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.setCreationDate(DATE);
  document.setModificationDate(DATE);
  if (options.title !== undefined) document.setTitle(options.title);
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let number = 1; number <= pages; number += 1) {
    const page = document.addPage([595, 842]);
    page.drawText(`Fictional sample document, page ${number}.`, { x: 60, y: 780, size: 14, font });
    for (let line = 0; line < 30; line += 1) {
      page.drawText('Lorem ipsum dolor sit amet, consectetur adipiscing elit.', {
        x: 60,
        y: 740 - line * 22,
        size: 11,
        font,
      });
    }
  }
  if (options.padBytes) {
    // Incompressible ballast, so the file reaches a real size.
    const noise = new Uint8Array(options.padBytes);
    for (let at = 0; at < noise.length; at += 65536) {
      crypto.getRandomValues(noise.subarray(at, at + 65536));
    }
    const ballast = document.context.register(document.context.stream(noise));
    document.catalog.set(PDFName.of('Ballast'), ballast);
  }
  return await document.save();
}

/** The trailer of an encrypted file: enough for any reader to know it may not read it. */
export function encryptedPdf(): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>',
    `<< /Filter /Standard /V 1 /R 2 /O (${'o'.repeat(32)}) /U (${'u'.repeat(32)}) /P -4 >>`,
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 4 0 R /ID [<00> <00>] >>\n`;
  body += `startxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

/** A PDF header followed by nothing a reader can use. */
export function malformedPdf(): Uint8Array {
  return new TextEncoder().encode('%PDF-1.7\nthis is not a document\n%%EOF\n');
}

export const PAD_15_MIB = 15 * 1024 * 1024 - 100 * 1024;

if (import.meta.main) {
  const directory = Deno.args[0];
  if (!directory) {
    console.error('usage: generate.ts <directory> [--large]');
    Deno.exit(2);
  }
  const write = (name: string, bytes: Uint8Array) => Deno.writeFile(`${directory}/${name}`, bytes);
  await write('one-page.pdf', await samplePdf(1));
  await write('thirty-pages.pdf', await samplePdf(30));
  await write('encrypted.pdf', encryptedPdf());
  await write('malformed.pdf', malformedPdf());
  if (Deno.args.includes('--large')) {
    await write('hundred-pages.pdf', await samplePdf(100));
    await write('fifteen-mib.pdf', await samplePdf(100, { padBytes: PAD_15_MIB }));
  }
}
