import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { useReadResourceFile } from '@/data/hooks';
import { errorMessageKey } from '@/data/errors';
import type { ID } from '@/domain';

import type { PdfDocument } from './pdfEngine';

export interface PdfReaderDialogProps {
  resourceId: ID;
  title: string;
  /** Language of `title`, when it is not the reader's own. */
  titleLang?: string;
  /** Offered only where the Download action is offered on the card. */
  canDownload: boolean;
  onDownload: () => void;
  onClose: () => void;
  /** Where focus goes back to on close (the Read button that opened the reader). */
  returnFocusTo?: HTMLElement | null;
}

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.25;
/** The largest canvas (in device pixels) drawn; iPhone Safari refuses canvases much above 16M. */
const MAX_CANVAS_PIXELS = 8_000_000;
const PAGE_PADDING = 16;

/**
 * Reads a PDF inside the app, one page at a time on a canvas (pdf.js, loaded only now). The bytes
 * come from `useReadResourceFile`, the same authorised path as a download (watermarked for rituals),
 * and live in memory only: no blob URL is made, and closing destroys the document.
 */
export function PdfReaderDialog({
  resourceId,
  title,
  titleLang,
  canDownload,
  onDownload,
  onClose,
  returnFocusTo,
}: PdfReaderDialogProps) {
  const { t } = useTranslation();
  const read = useReadResourceFile();
  const readMutate = read.mutateAsync;
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(1);
  const [pageDraft, setPageDraft] = useState('1');
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const viewerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Authorised bytes → pdf.js document. Cleanup destroys the document (frees the bytes and worker).
  useEffect(() => {
    let cancelled = false;
    let opened: PdfDocument | null = null;
    void (async () => {
      try {
        const file = await readMutate(resourceId);
        const engine = await import('./pdfEngine');
        const next = await engine.openPdf(file.bytes);
        if (cancelled) {
          await next.destroy();
          return;
        }
        opened = next;
        setDoc(next);
        setPage(1);
        setPageDraft('1');
      } catch (caught) {
        if (!cancelled) setFailure(caught);
      }
    })();
    return () => {
      cancelled = true;
      setDoc(null);
      void opened?.destroy();
    };
  }, [readMutate, resourceId, attempt]);

  // The viewer's width drives "fit to width" (zoom 1).
  useEffect(() => {
    const element = viewerRef.current;
    if (!element || !doc) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [doc]);

  // Draw the current page; a newer page or zoom cancels the draw in progress.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!doc || !canvas) return;
    let render: ReturnType<PdfDocument['render']> | null = null;
    let cancelled = false;
    void (async () => {
      try {
        const size = await doc.pageSize(page);
        if (cancelled) return;
        const scale =
          (Math.max((width > 0 ? width : 360) - PAGE_PADDING * 2, 120) / size.width) * zoom;
        let ratio = Math.min(window.devicePixelRatio || 1, 2);
        const pixels = size.width * size.height * scale * scale;
        while (ratio > 1 && pixels * ratio * ratio > MAX_CANVAS_PIXELS) ratio -= 0.25;
        render = doc.render(page, canvas, scale, Math.max(ratio, 1));
        await render.promise;
      } catch (caught) {
        // A cancelled draw is expected; anything else shows as a failure.
        if (!cancelled) setFailure(caught);
      }
    })();
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [doc, page, zoom, width]);

  const count = doc?.pageCount ?? 0;
  const goTo = useCallback(
    (next: number) => {
      const clamped = Math.min(Math.max(Math.round(next), 1), Math.max(count, 1));
      setPage(clamped);
      setPageDraft(String(clamped));
      viewerRef.current?.scrollTo?.({ top: 0, left: 0 });
    },
    [count],
  );
  const changeZoom = (delta: number) =>
    setZoom((current) =>
      Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((current + delta) * 100) / 100)),
    );

  const failed = failure !== null;
  const message = failed ? errorMessageKey(failure) : null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby="pdf-reader-description"
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.isConnected) return;
          event.preventDefault();
          returnFocusTo.focus();
        }}
        className="inset-0 top-0 grid h-dvh max-h-none grid-rows-[auto_auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-none border-0 p-0 pb-0 sm:inset-6 sm:h-auto sm:max-h-none sm:max-w-none sm:translate-x-0 sm:translate-y-0 sm:rounded-xl sm:border sm:p-0 sm:pb-0"
      >
        <DialogHeader className="border-b px-4 py-3 pr-14">
          <DialogTitle className="text-lg break-words" lang={titleLang}>
            {t('resources.reader.dialogTitle', { title })}
          </DialogTitle>
          <DialogDescription id="pdf-reader-description" className="sr-only">
            {doc
              ? t('resources.reader.dialogDescription', { page, count })
              : t('resources.reader.loadingDescription')}
          </DialogDescription>
        </DialogHeader>

        <div
          role="toolbar"
          aria-label={t('resources.reader.toolbar')}
          className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2"
        >
          <Button
            variant="outline"
            size="icon"
            disabled={!doc || page <= 1}
            onClick={() => goTo(page - 1)}
            aria-label={t('resources.reader.previous')}
          >
            <ChevronLeftIcon aria-hidden="true" />
          </Button>
          <label className="flex items-center gap-1.5 text-sm">
            <span className="sr-only sm:not-sr-only">{t('resources.reader.pageField')}</span>
            <input
              inputMode="numeric"
              pattern="[0-9]*"
              disabled={!doc}
              value={pageDraft}
              onChange={(event) => setPageDraft(event.target.value.replace(/\D/g, ''))}
              onBlur={() => goTo(Number(pageDraft) || page)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') goTo(Number(pageDraft) || page);
              }}
              aria-label={t('resources.reader.pageField')}
              className="h-9 w-14 rounded-md border bg-background px-2 text-center"
            />
            <span aria-hidden={!doc}>{doc ? t('resources.reader.pageOf', { count }) : ''}</span>
          </label>
          <Button
            variant="outline"
            size="icon"
            disabled={!doc || page >= count}
            onClick={() => goTo(page + 1)}
            aria-label={t('resources.reader.next')}
          >
            <ChevronRightIcon aria-hidden="true" />
          </Button>
          <span className="mx-1 hidden h-6 w-px bg-border sm:block" aria-hidden="true" />
          <Button
            variant="outline"
            size="icon"
            disabled={!doc || zoom <= ZOOM_MIN}
            onClick={() => changeZoom(-ZOOM_STEP)}
            aria-label={t('resources.reader.zoomOut')}
          >
            <ZoomOutIcon aria-hidden="true" />
          </Button>
          <span className="min-w-12 text-center text-sm tabular-nums" role="status">
            {t('resources.reader.zoomLevel', { percent: Math.round(zoom * 100) })}
          </span>
          <Button
            variant="outline"
            size="icon"
            disabled={!doc || zoom >= ZOOM_MAX}
            onClick={() => changeZoom(ZOOM_STEP)}
            aria-label={t('resources.reader.zoomIn')}
          >
            <ZoomInIcon aria-hidden="true" />
          </Button>
          {canDownload ? (
            <Button variant="outline" className="ml-auto" onClick={onDownload}>
              <DownloadIcon aria-hidden="true" />
              {t('resources.reader.download')}
            </Button>
          ) : null}
        </div>

        <div
          ref={viewerRef}
          role="region"
          aria-label={t('resources.reader.viewer')}
          // A scrollable region must take focus so a keyboard can scroll a zoomed page (axe).
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className="min-h-0 overflow-auto bg-muted p-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {failed ? (
            <div
              role="alert"
              className="mx-auto flex max-w-sm flex-col items-center gap-3 py-10 text-center"
            >
              <p className="font-medium">{t('resources.reader.failed')}</p>
              {message ? (
                <p className="text-sm text-muted-foreground">{t(message.key, message.params)}</p>
              ) : null}
              <p className="text-sm text-muted-foreground">{t('resources.reader.failedHint')}</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setFailure(null);
                    setAttempt((value) => value + 1);
                  }}
                >
                  {t('common.actions.retry')}
                </Button>
                {canDownload ? (
                  <Button variant="outline" onClick={onDownload}>
                    <DownloadIcon aria-hidden="true" />
                    {t('resources.reader.download')}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : !doc ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Spinner />
              <span>{t('resources.reader.loading')}</span>
            </div>
          ) : (
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={t('resources.reader.pageImage', { page, count, title })}
              className="mx-auto block bg-white shadow-md"
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default PdfReaderDialog;
