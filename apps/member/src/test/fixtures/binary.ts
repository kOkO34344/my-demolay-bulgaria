/**
 * Small byte helpers for the synthetic image and video fixtures (M2g.2). Every fixture is built at
 * run time from these pieces; no real photo or video is committed to the repository.
 *
 * The metadata they carry is fictional on purpose: the position is 0.00, 0.00 (a point in the
 * ocean used as a placeholder in documentation), and the camera is "Fictional Camera Co." model
 * "Imaginary One".
 */

/** Bytes backed by a plain ArrayBuffer (what `Blob` and `File` accept). */
export type Bytes = Uint8Array<ArrayBuffer>;

export const FICTIONAL_CAMERA_MAKE = 'Fictional Camera Co.';
export const FICTIONAL_CAMERA_MODEL = 'Imaginary One';
/** ISO 6709 form of the fictional position (0.00, 0.00). */
export const FICTIONAL_ISO6709 = '+00.0000+000.0000/';

export function ascii(text: string): Bytes {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function u16be(value: number): Bytes {
  return new Uint8Array([(value >>> 8) & 0xff, value & 0xff]);
}

export function u32be(value: number): Bytes {
  return new Uint8Array([
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

export function u16le(value: number): Bytes {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff]);
}

export function u24le(value: number): Bytes {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff]);
}

export function u32le(value: number): Bytes {
  return new Uint8Array([
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ]);
}

/** True when `needle` appears anywhere in `bytes` (used to prove a camera name or position is gone). */
export function includesText(bytes: Uint8Array, needle: string): boolean {
  const pattern = ascii(needle);
  outer: for (let i = 0; i + pattern.length <= bytes.length; i += 1) {
    for (let j = 0; j < pattern.length; j += 1) if (bytes[i + j] !== pattern[j]) continue outer;
    return true;
  }
  return false;
}

/** The bytes of a `data:` URL (base64). */
export function dataUrlBytes(url: string): Bytes {
  const comma = url.indexOf(',');
  const binary = atob(url.slice(comma + 1));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** A `data:` URL (base64) holding `bytes`. */
export function toDataUrl(type: string, bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:${type};base64,${btoa(binary)}`;
}

export async function blobBytes(blob: Blob): Promise<Bytes> {
  return new Uint8Array(await blob.arrayBuffer());
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 as PNG uses it. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

interface IfdEntry {
  tag: number;
  /** TIFF field type: 1 BYTE, 2 ASCII, 3 SHORT, 4 LONG, 5 RATIONAL. */
  type: 1 | 2 | 3 | 4 | 5;
  count: number;
  /** Little-endian value bytes (4 bytes or fewer are stored inline). */
  value: Uint8Array;
}

function asciiEntry(tag: number, text: string): IfdEntry {
  const value = concat(ascii(text), new Uint8Array([0]));
  return { tag, type: 2, count: value.length, value };
}

function rationals(...pairs: Array<[number, number]>): Bytes {
  return concat(...pairs.flatMap(([n, d]) => [u32le(n), u32le(d)]));
}

function ifdSize(entries: IfdEntry[]): number {
  const data = entries.reduce((sum, e) => sum + (e.value.length > 4 ? e.value.length : 0), 0);
  return 2 + entries.length * 12 + 4 + data;
}

/** One IFD at `offset` (from the TIFF header), its out-of-line values directly after it. */
function writeIfd(entries: IfdEntry[], offset: number): Bytes {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  let dataOffset = offset + 2 + sorted.length * 12 + 4;
  const head: Uint8Array[] = [u16le(sorted.length)];
  const data: Uint8Array[] = [];
  for (const entry of sorted) {
    head.push(u16le(entry.tag), u16le(entry.type), u32le(entry.count));
    if (entry.value.length <= 4) {
      const inline = new Uint8Array(4);
      inline.set(entry.value);
      head.push(inline);
    } else {
      head.push(u32le(dataOffset));
      data.push(entry.value);
      dataOffset += entry.value.length;
    }
  }
  head.push(u32le(0));
  return concat(...head, ...data);
}

export interface ExifOptions {
  /** Add a GPS IFD with the fictional position 0.00 N, 0.00 E (default true). */
  gps?: boolean;
  /** Add the fictional camera make and model (default true). */
  camera?: boolean;
  /** EXIF orientation tag (1 to 8); left out when undefined. */
  orientation?: number;
}

/** A little-endian TIFF structure (the payload of an EXIF block) with fictional values. */
export function exifTiff({ gps = true, camera = true, orientation }: ExifOptions = {}): Bytes {
  const ifd0: IfdEntry[] = [];
  if (camera) {
    ifd0.push(
      asciiEntry(0x010f, FICTIONAL_CAMERA_MAKE),
      asciiEntry(0x0110, FICTIONAL_CAMERA_MODEL),
    );
  }
  if (orientation !== undefined) {
    ifd0.push({ tag: 0x0112, type: 3, count: 1, value: u16le(orientation) });
  }
  const gpsEntries: IfdEntry[] = [
    { tag: 0x0000, type: 1, count: 4, value: new Uint8Array([2, 3, 0, 0]) },
    asciiEntry(0x0001, 'N'),
    { tag: 0x0002, type: 5, count: 3, value: rationals([0, 1], [0, 1], [0, 1]) },
    asciiEntry(0x0003, 'E'),
    { tag: 0x0004, type: 5, count: 3, value: rationals([0, 1], [0, 1], [0, 1]) },
  ];
  // The GPS pointer is a LONG whose value is the GPS IFD's offset, known once IFD0's size is.
  const pointer: IfdEntry = { tag: 0x8825, type: 4, count: 1, value: u32le(0) };
  if (gps) ifd0.push(pointer);
  const gpsOffset = 8 + ifdSize(ifd0);
  pointer.value = u32le(gpsOffset);
  const header = concat(ascii('II'), u16le(42), u32le(8));
  return gps
    ? concat(header, writeIfd(ifd0, 8), writeIfd(gpsEntries, gpsOffset))
    : concat(header, writeIfd(ifd0, 8));
}

/** An XMP packet with the fictional position and camera. */
export function xmpPacket(): Bytes {
  return ascii(
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:tiff="http://ns.adobe.com/tiff/1.0/"' +
      ` exif:GPSLatitude="0,0.0N" exif:GPSLongitude="0,0.0E" tiff:Make="${FICTIONAL_CAMERA_MAKE}" tiff:Model="${FICTIONAL_CAMERA_MODEL}"/>` +
      '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>',
  );
}
