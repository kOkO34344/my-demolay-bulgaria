import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { degrees, PDFDocument } from 'pdf-lib';

import { encryptedPdf, malformedPdf, PAD_15_MIB, samplePdf } from './fixtures/generate.ts';
import { readPages } from './testing/pdfText.ts';
import { UnreadablePdfError, watermarkPdf, type Watermark } from './watermark.ts';

const fixture = (name: string) => Deno.readFile(new URL(`./fixtures/${name}`, import.meta.url));

const mark = (name: string): Watermark => ({
  name,
  date: '2027-01-05',
  code: '0a1b2c3d',
  readerId: '33333333-3333-4333-8333-333333333333',
  requestedAt: '2027-01-05T10:00:00.000Z',
});

/** Capital letters that look alike in both alphabets are in the Cyrillic name on purpose. */
const NAMES = ['Maria Petrova-Smith', 'Александър Йовчев Щерев'];

for (const file of ['one-page.pdf', 'thirty-pages.pdf']) {
  for (const name of NAMES) {
    Deno.test(`every page of ${file} carries ${name} and the date`, async () => {
      const source = await fixture(file);
      const before = await readPages(source);
      // The control: without the watermark neither is anywhere.
      for (const page of before) {
        assert(!page.text.includes(name) && !page.text.includes('2027-01-05'));
      }

      const after = await readPages(await watermarkPdf(source, mark(name)));
      assertEquals(after.length, before.length);
      for (const [index, page] of after.entries()) {
        const line = `${name} · 2027-01-05 · 0a1b2c3d`;
        // Twelve tiles and the footer.
        assertEquals(page.text.split(line).length - 1, 13, `page ${index + 1}: ${page.text}`);
        assertStringIncludes(page.text, `My DeMolay Bulgaria · ${line}`);
        assertStringIncludes(page.text, before[index]!.text.slice(0, 30));
        assertEquals([page.width, page.height], [before[index]!.width, before[index]!.height]);
      }
    });
  }
}

Deno.test('the information fields name the reader and keep the document title', async () => {
  const source = await samplePdf(1, { title: 'Fictional rite' });
  const marked = await PDFDocument.load(await watermarkPdf(source, mark('A B')), {
    updateMetadata: false,
  });
  assertEquals(marked.getSubject(), 'My DeMolay Bulgaria');
  assertEquals(marked.getProducer(), 'My DeMolay Bulgaria');
  assertEquals(marked.getCreator(), 'My DeMolay Bulgaria');
  assertEquals(
    marked.getKeywords(),
    'reader:33333333-3333-4333-8333-333333333333; requested:2027-01-05T10:00:00.000Z',
  );
  assertEquals(marked.getTitle(), 'Fictional rite');

  const empty = await watermarkPdf(await samplePdf(1, { title: '' }), mark('A B'));
  const loaded = await PDFDocument.load(empty, { updateMetadata: false });
  assertEquals(loaded.getTitle(), undefined);
});

Deno.test('a rotated page keeps its size and carries the name', async () => {
  const document = await PDFDocument.load(await samplePdf(4));
  document.getPages().forEach((page, index) => page.setRotation(degrees(index * 90)));
  const source = await document.save();
  const before = await readPages(source);
  const after = await readPages(await watermarkPdf(source, mark('Ivan Petrov')));
  for (const [index, page] of after.entries()) {
    assertStringIncludes(page.text, 'My DeMolay Bulgaria · Ivan Petrov');
    assertEquals([page.width, page.height], [before[index]!.width, before[index]!.height]);
  }
});

Deno.test('a file that cannot be read gives no copy', async () => {
  for (const source of [await fixture('encrypted.pdf'), await fixture('malformed.pdf')]) {
    await assertRejects(() => watermarkPdf(source, mark('A B')), UnreadablePdfError);
  }
  await assertRejects(() => watermarkPdf(encryptedPdf(), mark('A B')), UnreadablePdfError);
  await assertRejects(() => watermarkPdf(malformedPdf(), mark('A B')), UnreadablePdfError);
});

/**
 * The limit is 1.5 s of CPU. Wall time is measured, which is never less for this single thread, so
 * a busy machine can only make the test stricter. Memory is measured with `testing/measure.ts`.
 */
for (const [label, pages, padBytes] of [
  ['30 pages', 30, 0],
  ['100 pages', 100, 0],
  ['100 pages and 15 MiB', 100, PAD_15_MIB],
] as const) {
  Deno.test(`watermarking ${label} stays within the CPU budget`, async () => {
    const source = await samplePdf(pages, { padBytes });
    assert(source.byteLength <= 15 * 1024 * 1024);
    const started = performance.now();
    const marked = await watermarkPdf(source, mark('Александър Йовчев'));
    const took = performance.now() - started;
    assert(marked.byteLength > 0);
    assert(took < 1500, `${Math.round(took)} ms`);
  });
}
