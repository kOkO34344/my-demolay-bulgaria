/**
 * Script-tolerant, typo-tolerant text matching for the global search. Pure TypeScript: no React, no
 * data access. Everything is compared as a loose Latin "skeleton", so a query typed in Latin letters
 * finds Cyrillic text and the other way round ("sabitiya" finds "Събития", "varna" finds "Варна").
 */

/** Bulgarian streamlined system (Cyrillic to Latin). */
const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'sht',
  ъ: 'a',
  ь: '',
  ю: 'yu',
  я: 'ya',
  // Russian letters sometimes typed by mistake.
  ы: 'i',
  э: 'e',
  ё: 'yo',
};

/** Latin digraphs first (longest match wins), then single letters. */
const LATIN_TO_CYRILLIC_DIGRAPHS: Array<[string, string]> = [
  ['sht', 'щ'],
  ['zh', 'ж'],
  ['ch', 'ч'],
  ['sh', 'ш'],
  ['ts', 'ц'],
  ['yu', 'ю'],
  ['ya', 'я'],
];
const LATIN_TO_CYRILLIC: Record<string, string> = {
  a: 'а',
  b: 'б',
  c: 'ц',
  d: 'д',
  e: 'е',
  f: 'ф',
  g: 'г',
  h: 'х',
  i: 'и',
  j: 'й',
  k: 'к',
  l: 'л',
  m: 'м',
  n: 'н',
  o: 'о',
  p: 'п',
  q: 'к',
  r: 'р',
  s: 'с',
  t: 'т',
  u: 'у',
  v: 'в',
  w: 'в',
  x: 'кс',
  y: 'й',
  z: 'з',
};

const CYRILLIC = /[\u0400-\u04ff]/;
const LATIN = /[a-z]/i;

/** True when the text holds at least one Cyrillic letter. */
export function hasCyrillic(text: string): boolean {
  return CYRILLIC.test(text);
}

/** Cyrillic to Latin (streamlined system), lower-cased. Other characters stay as they are. */
export function cyrillicToLatin(text: string): string {
  let out = '';
  for (const ch of text.toLocaleLowerCase('bg')) out += CYRILLIC_TO_LATIN[ch] ?? ch;
  return out;
}

/**
 * Latin to Cyrillic, best effort and lower-cased. It is ambiguous by nature (a is а or ъ, y is й or
 * the second half of ю and я), so it is used to *show* a spelling, never to decide a match.
 */
export function latinToCyrillic(text: string): string {
  const lower = text.toLocaleLowerCase('en');
  let out = '';
  for (let i = 0; i < lower.length;) {
    const digraph = LATIN_TO_CYRILLIC_DIGRAPHS.find(([latin]) => lower.startsWith(latin, i));
    if (digraph) {
      out += digraph[1];
      i += digraph[0].length;
      continue;
    }
    const ch = lower[i] ?? '';
    out += LATIN_TO_CYRILLIC[ch] ?? ch;
    i += 1;
  }
  return out;
}

/**
 * The comparison form: lower case, no accents, Cyrillic turned into Latin, then a few spellings that
 * people mix up folded together (y and i, c and ts, j and zh, w and v, runs of i). Punctuation
 * becomes a space.
 */
export function skeleton(text: string): string {
  const latin = cyrillicToLatin(text.normalize('NFD').replace(/\p{M}/gu, ''))
    .replace(/ß/g, 'ss')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return latin
    .replace(/zh/g, 'j')
    .replace(/ts/g, 'c')
    .replace(/[yj]/g, 'i')
    .replace(/w/g, 'v')
    .replace(/x/g, 'ks')
    .replace(/i+/g, 'i');
}

/**
 * The other-script spelling of a query, for the server-side search the owning screens run (they match
 * plain substrings). Latin becomes Cyrillic and Cyrillic becomes Latin; `null` when there is nothing
 * to convert or the result equals the input.
 */
export function counterpartQuery(query: string): string | null {
  const other = hasCyrillic(query)
    ? cyrillicToLatin(query)
    : LATIN.test(query)
      ? latinToCyrillic(query)
      : null;
  return other && other !== query.toLocaleLowerCase() ? other : null;
}

/** Splits a skeleton into words. */
function words(text: string): string[] {
  return text.split(' ').filter(Boolean);
}

/**
 * Whether every word of the query is found in the text, in either script. A query word matches the
 * start or the inside of a word of the text (`obit` finds `обител`).
 */
export function matchesText(query: string, ...texts: Array<string | null | undefined>): boolean {
  const needles = words(skeleton(query));
  if (needles.length === 0) return false;
  const haystack = skeleton(texts.filter(Boolean).join(' '));
  return needles.every((needle) => haystack.includes(needle));
}

/** Like {@link matchesText}, but a query word must be the start of a word (for short names and keywords). */
export function matchesWordStart(
  query: string,
  ...texts: Array<string | null | undefined>
): boolean {
  const needles = words(skeleton(query));
  if (needles.length === 0) return false;
  const haystack = words(skeleton(texts.filter(Boolean).join(' ')));
  return needles.every((needle) => haystack.some((word) => word.startsWith(needle)));
}

/** Edit distance (insert, delete, substitute, swap of neighbours), capped for speed. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 3) return Math.abs(a.length - b.length);
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    const row: number[] = [];
    for (let j = 0; j <= b.length; j++) row.push(i === 0 ? j : j === 0 ? i : 0);
    rows.push(row);
  }
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        (rows[i - 1]?.[j] ?? 0) + 1,
        (rows[i]?.[j - 1] ?? 0) + 1,
        (rows[i - 1]?.[j - 1] ?? 0) + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, (rows[i - 2]?.[j - 2] ?? 0) + 1);
      }
      (rows[i] as number[])[j] = best;
    }
  }
  return rows[a.length]?.[b.length] ?? 0;
}

/** How many mistakes a word of this length may have and still count as a typo of another word. */
function allowedMistakes(length: number): number {
  if (length < 4) return 0;
  if (length < 8) return 1;
  return 2;
}

/** Distance of the query to the closest word (or the whole text) of a candidate; `null` when too far. */
function closeness(needle: string, candidate: string): number | null {
  if (!needle) return null;
  const limit = allowedMistakes(needle.length);
  let best: number | null = null;
  const consider = (value: string) => {
    const distance = editDistance(needle, value);
    if (distance <= limit && (best === null || distance < best)) best = distance;
  };
  consider(candidate);
  for (const word of words(candidate)) consider(word);
  return best;
}

export interface SuggestionCandidate<T> {
  /** What is shown and searched for if the reader accepts the suggestion. */
  label: string;
  /** Extra spellings (the other language) compared as well. */
  alternates?: string[];
  value: T;
}

/**
 * The candidate whose name is closest to a mistyped query, or `null`. A suggestion needs a real typo:
 * a candidate that already contains the query is not a suggestion (the search finds it by itself).
 */
export function closestMatch<T>(
  query: string,
  candidates: ReadonlyArray<SuggestionCandidate<T>>,
): SuggestionCandidate<T> | null {
  const needle = skeleton(query);
  if (needle.length < 3) return null;
  const multi = words(needle);
  let best: { candidate: SuggestionCandidate<T>; distance: number } | null = null;
  for (const candidate of candidates) {
    const forms = [candidate.label, ...(candidate.alternates ?? [])].map(skeleton);
    let distance: number | null = null;
    for (const form of forms) {
      // Every query word must be close to some word of the candidate (typos in a phrase).
      const parts = multi.map((word) => closeness(word, form));
      if (parts.some((part) => part === null)) continue;
      const total = parts.reduce<number>((sum, part) => sum + (part ?? 0), 0);
      if (distance === null || total < distance) distance = total;
    }
    if (distance === null) continue;
    if (!best || distance < best.distance) best = { candidate, distance };
  }
  return best?.candidate ?? null;
}
