/**
 * The video location scrubber (M2g.2): removes the place where an MP4 was filmed before it leaves
 * the phone. Like the image scrubber it is the first line of defence and is not trusted: the server
 * repeats the same check (M2g.7). It reads nothing but the given file and makes no network call.
 *
 * It works in place and keeps the size, with no transcoding:
 * - the box tree is read with `Blob.slice`, box headers only, plus the small non-media boxes
 *   (`moov` and its siblings); `mdat` is never read;
 * - every location box (`©xyz`, `loci`, anywhere in the tree) and every Apple location item of a
 *   `meta` box (keys `com.apple.quicktime.location.*`) is renamed to `free` and its payload zeroed;
 * - the result is a `Blob` of the unchanged slices plus the patched boxes, so no size or offset
 *   moves and the sample tables stay valid;
 * - the whole tree is then read again from the result and verified: no location box, no ISO 6709
 *   string (`+dd.dd-ddd.dd`), no XMP GPS field and no timed-metadata track (`mebx`, `gpmd`,
 *   `text`). Anything that cannot be proven clean is refused (`cannotVerify`), not stored.
 */

export type VideoScrubReason = 'unsupported' | 'cannotVerify' | 'tooLarge';

export type VideoScrubResult =
  { ok: true; blob: Blob; removed: number } | { ok: false; reason: VideoScrubReason };

/** The largest non-media box read into memory (`moov` of a long video is a few MiB at most). */
export const VIDEO_MAX_BOX_READ = 16 * 1024 * 1024;
const MAX_TOP_LEVEL_BOXES = 4096;
const MAX_DEPTH = 32;

const LOCATION_BOXES = new Set(['\u00a9xyz', 'loci']);
const TIMED_METADATA = new Set(['mebx', 'gpmd', 'text']);
const HEVC = new Set(['hvc1', 'hev1']);
/** Media payload, never read. */
const MEDIA = new Set(['mdat']);
const CONTAINERS = new Set([
  'moov',
  'trak',
  'mdia',
  'minf',
  'stbl',
  'udta',
  'edts',
  'dinf',
  'mvex',
  'moof',
  'traf',
]);
const ISO6709 = /[+-]\d{2}\.\d+[+-]\d{3}\.\d+/;
const XMP_GPS = /GPS(Latitude|Longitude|Coordinates)/;

/** The file is not a box tree this module can read. */
class Unsupported extends Error {}

interface Box {
  type: string;
  /** Offsets of the whole box (header included), relative to its buffer or file. */
  start: number;
  end: number;
  header: number;
}

function fourcc(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(
    bytes[at] ?? 0,
    bytes[at + 1] ?? 0,
    bytes[at + 2] ?? 0,
    bytes[at + 3] ?? 0,
  );
}

function u32(bytes: Uint8Array, at: number): number {
  return (
    (((bytes[at] ?? 0) << 24) |
      ((bytes[at + 1] ?? 0) << 16) |
      ((bytes[at + 2] ?? 0) << 8) |
      (bytes[at + 3] ?? 0)) >>>
    0
  );
}

function u64(bytes: Uint8Array, at: number): number {
  const high = u32(bytes, at);
  // Beyond 2^53 a number loses precision; no phone video is that large.
  if (high >= 0x200000) throw new Unsupported();
  return high * 0x1_0000_0000 + u32(bytes, at + 4);
}

function validType(type: string): boolean {
  for (let i = 0; i < 4; i += 1) {
    const code = type.charCodeAt(i);
    if (!((code >= 0x20 && code <= 0x7e) || code === 0xa9)) return false;
  }
  return true;
}

/** One box header at `at`, within `[at, limit)`. `headBytes` must hold at least 16 bytes when available. */
function parseHeader(
  headBytes: Uint8Array,
  offsetInHead: number,
  at: number,
  limit: number,
  anyType = false,
): Box {
  const left = limit - at;
  if (left < 8) throw new Unsupported();
  let size = u32(headBytes, offsetInHead);
  const type = fourcc(headBytes, offsetInHead + 4);
  let header = 8;
  if (size === 1) {
    if (left < 16) throw new Unsupported();
    size = u64(headBytes, offsetInHead + 8);
    header = 16;
  } else if (size === 0) {
    size = left;
  }
  if ((!anyType && !validType(type)) || size < header || at + size > limit) throw new Unsupported();
  return { type, start: at, end: at + size, header };
}

async function read(blob: Blob, start: number, end: number): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

/** The top-level boxes, from their headers only. */
async function topLevel(blob: Blob): Promise<Box[]> {
  const boxes: Box[] = [];
  let offset = 0;
  while (offset < blob.size) {
    if (boxes.length >= MAX_TOP_LEVEL_BOXES) throw new Unsupported();
    const head = await read(blob, offset, Math.min(blob.size, offset + 16));
    const box = parseHeader(head, 0, offset, blob.size);
    boxes.push(box);
    offset = box.end;
  }
  if (boxes[0]?.type !== 'ftyp') throw new Unsupported();
  return boxes;
}

/** The child boxes of `[start, end)` in an in-memory buffer. */
/** `anyType` for `ilst`, whose item types are key indexes rather than four characters. */
function children(bytes: Uint8Array, start: number, end: number, anyType = false): Box[] {
  const out: Box[] = [];
  let offset = start;
  while (offset < end) {
    // QuickTime may end a list with a 32-bit zero.
    if (end - offset < 8 && bytes.subarray(offset, end).every((byte) => byte === 0)) break;
    const box = parseHeader(bytes, offset, offset, end, anyType);
    out.push(box);
    offset = box.end;
  }
  return out;
}

interface Findings {
  /** Location boxes and items to blank. */
  locations: Box[];
  sampleEntries: string[];
}

/** The keys of an Apple `keys` box, in order (item types in `ilst` are 1-based indexes into it). */
function readKeys(bytes: Uint8Array, box: Box): string[] {
  const keys: string[] = [];
  const count = u32(bytes, box.start + box.header + 4);
  let offset = box.start + box.header + 8;
  for (let i = 0; i < count; i += 1) {
    if (offset + 8 > box.end) throw new Unsupported();
    const size = u32(bytes, offset);
    if (size < 8 || offset + size > box.end) throw new Unsupported();
    keys.push(String.fromCharCode(...bytes.subarray(offset + 8, offset + size)));
    offset += size;
  }
  return keys;
}

function visitMeta(bytes: Uint8Array, box: Box, found: Findings, depth: number): void {
  // An ISO `meta` is a full box (four bytes of version and flags first); a QuickTime one is not.
  const quickTime = fourcc(bytes, box.start + box.header + 4) === 'hdlr';
  const inner = children(bytes, box.start + box.header + (quickTime ? 0 : 4), box.end);
  const keysBox = inner.find((child) => child.type === 'keys');
  const keys = keysBox ? readKeys(bytes, keysBox) : [];
  for (const child of inner) {
    if (child.type === 'ilst') {
      for (const item of children(bytes, child.start + child.header, child.end, true)) {
        const key = keys[u32(bytes, item.start + 4) - 1];
        if (LOCATION_BOXES.has(item.type) || (key !== undefined && /location/i.test(key))) {
          found.locations.push(item);
        }
      }
    } else {
      visit(bytes, child, found, depth + 1);
    }
  }
}

function visit(bytes: Uint8Array, box: Box, found: Findings, depth: number): void {
  if (depth > MAX_DEPTH) throw new Unsupported();
  if (LOCATION_BOXES.has(box.type)) {
    found.locations.push(box);
  } else if (box.type === 'stsd') {
    // A full box, then a 32-bit entry count, then one box per sample entry.
    for (const entry of children(bytes, box.start + box.header + 8, box.end)) {
      found.sampleEntries.push(entry.type);
    }
  } else if (box.type === 'meta') {
    visitMeta(bytes, box, found, depth);
  } else if (CONTAINERS.has(box.type)) {
    for (const child of children(bytes, box.start + box.header, box.end)) {
      visit(bytes, child, found, depth + 1);
    }
  }
}

/** Walks one top-level box held in `bytes` (offset 0). */
function analyse(bytes: Uint8Array, top: Box): Findings {
  const found: Findings = { locations: [], sampleEntries: [] };
  visit(bytes, { type: top.type, start: 0, end: bytes.length, header: top.header }, found, 0);
  return found;
}

function latin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return out;
}

/** Reads the result again from scratch and proves it clean. */
async function verify(blob: Blob): Promise<boolean> {
  for (const box of await topLevel(blob)) {
    if (MEDIA.has(box.type)) continue;
    if (box.end - box.start > VIDEO_MAX_BOX_READ) return false;
    const bytes = await read(blob, box.start, box.end);
    const found = analyse(bytes, box);
    if (found.locations.length > 0) return false;
    if (found.sampleEntries.some((entry) => TIMED_METADATA.has(entry))) return false;
    const text = latin1(bytes);
    if (ISO6709.test(text) || XMP_GPS.test(text)) return false;
  }
  return true;
}

/**
 * Removes the filming location from an MP4 (or QuickTime) file without changing its size, then
 * verifies the result. Refuses what it cannot read (`unsupported`: not a box tree, truncated, a
 * QuickTime file with HEVC), what it cannot prove clean (`cannotVerify`: a timed-metadata track, a
 * position left anywhere outside the media data) and a non-media box too large to read (`tooLarge`).
 */
export async function scrubVideoLocation(file: Blob): Promise<VideoScrubResult> {
  try {
    const boxes = await topLevel(file);
    if (boxes.filter((box) => box.type === 'moov').length !== 1)
      return { ok: false, reason: 'unsupported' };
    const ftyp = boxes[0];
    if (!ftyp || ftyp.end - ftyp.start > 4096) return { ok: false, reason: 'unsupported' };
    const ftypBytes = await read(file, ftyp.start, ftyp.end);
    const quickTime = fourcc(ftypBytes, ftyp.header) === 'qt  ';

    const patches: Array<{ start: number; bytes: Uint8Array<ArrayBuffer> }> = [];
    const sampleEntries: string[] = [];
    let removed = 0;
    for (const box of boxes) {
      if (MEDIA.has(box.type)) continue;
      if (box.end - box.start > VIDEO_MAX_BOX_READ) return { ok: false, reason: 'tooLarge' };
      const bytes = box === ftyp ? ftypBytes : await read(file, box.start, box.end);
      const found = analyse(bytes, box);
      sampleEntries.push(...found.sampleEntries);
      if (found.locations.length === 0) continue;
      for (const location of found.locations) {
        bytes.set([0x66, 0x72, 0x65, 0x65], location.start + 4); // 'free'
        bytes.fill(0, location.start + location.header, location.end);
      }
      removed += found.locations.length;
      patches.push({ start: box.start, bytes });
    }

    if (quickTime && sampleEntries.some((entry) => HEVC.has(entry))) {
      return { ok: false, reason: 'unsupported' };
    }
    if (sampleEntries.some((entry) => TIMED_METADATA.has(entry))) {
      return { ok: false, reason: 'cannotVerify' };
    }

    const parts: BlobPart[] = [];
    let cursor = 0;
    for (const patch of patches) {
      parts.push(file.slice(cursor, patch.start), patch.bytes);
      cursor = patch.start + patch.bytes.length;
    }
    parts.push(file.slice(cursor));
    const blob = new Blob(parts, { type: file.type });

    if (blob.size !== file.size || !(await verify(blob)))
      return { ok: false, reason: 'cannotVerify' };
    return { ok: true, blob, removed };
  } catch (error) {
    return { ok: false, reason: error instanceof Unsupported ? 'unsupported' : 'cannotVerify' };
  }
}
