/**
 * The only module that imports pdf.js. It is loaded with a dynamic import when a reader opens, so
 * the library and its worker never enter the main bundle. The legacy build is used because the
 * modern one needs newer JavaScript than iPhone Safari 16 and older offer. The worker is a hashed
 * same-origin asset, so the CSP's `worker-src 'self'` is enough (no blob: worker).
 */
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfPageSize {
  width: number;
  height: number;
}

export interface PdfRender {
  promise: Promise<void>;
  cancel: () => void;
}

export interface PdfDocument {
  pageCount: number;
  /** Size of a page at scale 1, in CSS pixels. */
  pageSize: (pageNumber: number) => Promise<PdfPageSize>;
  /** Draws a page onto the canvas at `scale` (the canvas backing store is sized by `pixelRatio`). */
  render: (
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: number,
    pixelRatio: number,
  ) => PdfRender;
  /** Frees the worker, the parsed document and the bytes. */
  destroy: () => Promise<void>;
}

/** Opens a document from bytes held in memory. The bytes are handed over (and detached). */
export async function openPdf(bytes: ArrayBuffer): Promise<PdfDocument> {
  const task = getDocument({
    data: new Uint8Array(bytes),
    // Nothing is fetched from elsewhere (no cMaps, fonts or wasm by URL); the CSP forbids eval.
    useSystemFonts: true,
    disableAutoFetch: true,
    disableStream: true,
  });
  const pdf = await task.promise;
  return {
    pageCount: pdf.numPages,
    async pageSize(pageNumber) {
      const page = await pdf.getPage(pageNumber);
      const { width, height } = page.getViewport({ scale: 1 });
      return { width, height };
    },
    render(pageNumber, canvas, scale, pixelRatio) {
      let cancelled = false;
      let cancel = () => {};
      const promise = (async () => {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: scale * pixelRatio });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / pixelRatio)}px`;
        canvas.style.height = `${Math.floor(viewport.height / pixelRatio)}px`;
        const renderTask = page.render({ canvas, viewport });
        cancel = () => renderTask.cancel();
        await renderTask.promise;
        page.cleanup();
      })();
      return {
        promise,
        cancel: () => {
          cancelled = true;
          cancel();
        },
      };
    },
    destroy: () => task.destroy(),
  };
}
