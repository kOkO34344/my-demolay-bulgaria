/**
 * Bulgarian to Latin transliteration by the Streamlined System (Act on the Transliteration, 2009),
 * and a best-effort way back. Used only to SUGGEST candidates in the report: a suggestion is never
 * merged (M2d.3 rule 2).
 *
 * The way back is lossy by nature (ъ and а both give "a", ь is lost) and exists to compare names.
 */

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
};

const WORD = /[\p{L}]+/gu;

function transliterateWord(word: string): string {
  const lower = word.toLowerCase();
  let out = '';
  for (let i = 0; i < lower.length; i += 1) {
    const ch = lower.charAt(i);
    // The ending "ия" is "ia" (София is Sofia).
    if (ch === 'и' && lower.slice(i) === 'ия') {
      out += 'ia';
      break;
    }
    // "ьо" is "yo".
    if (ch === 'ь' && lower.charAt(i + 1) === 'о') {
      out += 'yo';
      i += 1;
      continue;
    }
    out += CYRILLIC_TO_LATIN[ch] ?? ch;
  }
  return matchCase(word, out);
}

/** All capitals stay all capitals; an initial capital stays an initial capital. */
function matchCase(source: string, latin: string): string {
  if (source.length > 1 && source === source.toUpperCase() && source !== source.toLowerCase()) {
    return latin.toUpperCase();
  }
  const first = source.charAt(0);
  if (first !== first.toLowerCase()) return latin.charAt(0).toUpperCase() + latin.slice(1);
  return latin;
}

export function toLatin(text: string): string {
  return text.normalize('NFC').replace(WORD, transliterateWord);
}

const LATIN_TOKENS: [string, string][] = [
  ['sht', 'щ'],
  ['zh', 'ж'],
  ['ts', 'ц'],
  ['ch', 'ч'],
  ['sh', 'ш'],
  ['yu', 'ю'],
  ['ya', 'я'],
  ['yo', 'ьо'],
  ['a', 'а'],
  ['b', 'б'],
  ['v', 'в'],
  ['g', 'г'],
  ['d', 'д'],
  ['e', 'е'],
  ['z', 'з'],
  ['i', 'и'],
  ['y', 'й'],
  ['k', 'к'],
  ['l', 'л'],
  ['m', 'м'],
  ['n', 'н'],
  ['o', 'о'],
  ['p', 'п'],
  ['r', 'р'],
  ['s', 'с'],
  ['t', 'т'],
  ['u', 'у'],
  ['f', 'ф'],
  ['h', 'х'],
];

function cyrillicWord(word: string): string {
  const lower = word.toLowerCase();
  let out = '';
  let i = 0;
  while (i < lower.length) {
    if (lower.slice(i) === 'ia') {
      out += 'ия';
      break;
    }
    const token = LATIN_TOKENS.find(([latin]) => lower.startsWith(latin, i));
    if (token) {
      out += token[1];
      i += token[0].length;
    } else {
      out += lower.charAt(i);
      i += 1;
    }
  }
  return matchCase(word, out);
}

/** Latin to Cyrillic, the inverse of {@link toLatin} as far as it is invertible. */
export function toCyrillic(text: string): string {
  return text.normalize('NFC').replace(/[A-Za-z]+/g, cyrillicWord);
}

/** A comparison key: Latin, lower case, letters only, words sorted (the order of names differs). */
export function nameKey(text: string): string {
  return (
    toLatin(text)
      .toLowerCase()
      .match(/[a-z]+/g)
      ?.sort()
      .join(' ') ?? ''
  );
}
