/**
 * Writes the reader's name over every page of a ritual. The result is a new PDF; the stored file is
 * never changed.
 */
import fontkit from '@pdf-lib/fontkit';
import {
  degrees,
  PDFDict,
  PDFDocument,
  PDFName,
  ParseSpeeds,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';

import { LATO_REGULAR_TTF_BASE64 } from './fonts/latoRegular.ts';

const APP_NAME = 'My DeMolay Bulgaria';
/** `ink` of the design system (an Oxford Blue shade): faint, it reads as a light grey-blue. */
const INK = rgb(0x1b / 255, 0x36 / 255, 0x5f / 255);
const TILE_OPACITY = 0.09;
const FOOTER_OPACITY = 0.65;
/** Twelve tiles a page: three across, four down. */
const COLUMNS = 3;
const ROWS = 4;
const ANGLE = 45;

export interface Watermark {
  /** The reader's display name in the reader's language. */
  name: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** Ties a copy to one request. */
  code: string;
  readerId: string;
  requestedAt: string;
}

export class UnreadablePdfError extends Error {
  override name = 'UnreadablePdfError';
}

let fontBytes: Uint8Array | undefined;

function lato(): Uint8Array {
  fontBytes ??= Uint8Array.from(atob(LATO_REGULAR_TTF_BASE64), (c) => c.charCodeAt(0));
  return fontBytes;
}

function drawTiles(page: PDFPage, font: PDFFont, text: string) {
  const box = page.getCropBox();
  const cellWidth = box.width / COLUMNS;
  const cellHeight = box.height / ROWS;
  // At 45 degrees a line of length L needs about 0.7 L both ways; it may reach into the next cell.
  const room = Math.min(cellWidth, cellHeight) * 1.35;
  const size = Math.max(5, Math.min(18, (10 * room) / font.widthOfTextAtSize(text, 10)));
  const half = (font.widthOfTextAtSize(text, size) / 2) * Math.SQRT1_2;
  for (let row = 0; row < ROWS; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      page.drawText(text, {
        x: box.x + (column + 0.5) * cellWidth - half,
        y: box.y + (row + 0.5) * cellHeight - half,
        size,
        font,
        color: INK,
        opacity: TILE_OPACITY,
        rotate: degrees(ANGLE),
      });
    }
  }
}

/** A small line along the bottom edge as the reader sees it, whatever the page's rotation. */
function drawFooter(page: PDFPage, font: PDFFont, text: string) {
  const { x, y, width, height } = page.getCropBox();
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const across = turn === 90 || turn === 270 ? height : width;
  const size = Math.max(4, Math.min(7, (10 * (across - 24)) / font.widthOfTextAtSize(text, 10)));
  const inset = 10;
  const origin =
    turn === 90
      ? { x: x + width - inset, y: y + 12 }
      : turn === 180
        ? { x: x + width - 12, y: y + height - inset }
        : turn === 270
          ? { x: x + inset, y: y + height - 12 }
          : { x: x + 12, y: y + inset };
  page.drawText(text, {
    ...origin,
    size,
    font,
    color: INK,
    opacity: FOOTER_OPACITY,
    rotate: degrees(turn),
  });
}

async function stamp(source: Uint8Array, mark: Watermark): Promise<Uint8Array> {
  // An encrypted file throws here: we never write over content we cannot read.
  const document = await PDFDocument.load(source, {
    updateMetadata: false,
    parseSpeed: ParseSpeeds.Fastest,
  });
  const pages = document.getPages();
  if (pages.length === 0) throw new Error('no pages');
  document.registerFontkit(fontkit);
  // Embedded subset with a ToUnicode map, so Cyrillic stays readable as text.
  const font = await document.embedFont(lato(), { subset: true });
  const line = `${mark.name} · ${mark.date} · ${mark.code}`;
  const footer = `${APP_NAME} · ${line}`;
  for (const page of pages) {
    drawTiles(page, font, line);
    drawFooter(page, font, footer);
  }
  document.setSubject(APP_NAME);
  document.setKeywords([`reader:${mark.readerId};`, `requested:${mark.requestedAt}`]);
  document.setProducer(APP_NAME);
  document.setCreator(APP_NAME);
  // The original title and author stay, unless they are there and say nothing.
  const info = document.context.lookup(document.context.trailerInfo.Info, PDFDict);
  if (document.getTitle() === '') info.delete(PDFName.of('Title'));
  if (document.getAuthor() === '') info.delete(PDFName.of('Author'));
  return await document.save({ addDefaultPage: false, objectsPerTick: Infinity });
}

/** Any failure means no copy at all: the caller must never fall back to the plain file. */
export async function watermarkPdf(source: Uint8Array, mark: Watermark): Promise<Uint8Array> {
  try {
    return await stamp(source, mark);
  } catch {
    throw new UnreadablePdfError();
  }
}
