/**
 * Prints the text of every page of a PDF as a JSON array, for tests (never imported by a function):
 *   scripts/deno.sh run --allow-read --allow-env supabase/functions/resource-download/testing/pdfText.ts <file>
 */
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface PageText {
  text: string;
  width: number;
  height: number;
}

export async function readPages(bytes: Uint8Array): Promise<PageText[]> {
  // pdf.js takes the buffer over, so it gets a copy.
  const task = getDocument({ data: bytes.slice(), verbosity: VerbosityLevel.ERRORS });
  const document = await task.promise;
  try {
    const pages: PageText[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      const viewport = page.getViewport({ scale: 1 });
      pages.push({
        text: content.items.map((item) => ('str' in item ? item.str : '')).join(''),
        width: viewport.width,
        height: viewport.height,
      });
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

if (import.meta.main) {
  const file = Deno.args[0];
  if (!file) {
    console.error('usage: pdfText.ts <file.pdf>');
    Deno.exit(2);
  }
  const pages = await readPages(await Deno.readFile(file));
  console.log(JSON.stringify(pages.map((page) => page.text)));
}
