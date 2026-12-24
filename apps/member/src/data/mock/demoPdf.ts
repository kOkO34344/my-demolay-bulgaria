/**
 * A tiny generated PDF for the demo reader: no text and no fonts (so nothing has to be fetched to
 * draw it), only a page frame and one bar per page number, so every page looks different. The
 * document is fictional and built in memory; nothing is stored.
 */
export const PAGES_OF_DEMO_PDF = 3;

const PAGE_WIDTH = 420;
const PAGE_HEIGHT = 595;

function pageContent(index: number): string {
  const parts = ['0.93 0.95 0.98 rg 20 20 380 555 re f', '0.05 0.11 0.19 rg 40 520 340 24 re f'];
  for (let bar = 0; bar <= index; bar += 1) {
    parts.push(`0.72 0.58 0.2 rg 40 ${470 - bar * 40} ${300 - bar * 30} 22 re f`);
  }
  return parts.join('\n');
}

/** Builds a valid PDF 1.4 file with `pages` pages. */
export function buildDemoPdf(pages: number = PAGES_OF_DEMO_PDF): ArrayBuffer {
  const objects: string[] = [];
  const pageIds = Array.from({ length: pages }, (_, i) => 3 + i * 2);
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages} >>`,
  );
  for (let i = 0; i < pages; i += 1) {
    const content = pageContent(i);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Contents ${4 + i * 2} 0 R /Resources << >> >>`,
    );
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }

  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const bytes = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i += 1) bytes[i] = body.charCodeAt(i);
  return bytes.buffer;
}
