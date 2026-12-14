/**
 * Minimal RFC 4180 CSV reader (no dependency, decision 5). Pure TypeScript.
 *  - fields may be quoted; a doubled quote inside a quoted field is one quote;
 *  - quoted fields may contain the delimiter, CR and LF;
 *  - records end at CRLF, LF or a lone CR outside quotes;
 *  - a blank record (no characters at all) is skipped.
 * The reader never throws: an unterminated quote ends at the end of the text.
 */

export type CsvDelimiter = ',' | ';';

export interface CsvRecord {
  /** 1-based line number of the first physical line of the record. */
  line: number;
  fields: string[];
}

export function parseCsv(text: string, delimiter: CsvDelimiter = ','): CsvRecord[] {
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;
  let recordHasContent = false;

  const endField = () => {
    fields.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    if (recordHasContent) records.push({ line: recordLine, fields });
    fields = [];
    recordHasContent = false;
  };

  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (inQuotes) {
      if (char === '"') {
        if (text.charAt(i + 1) === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === '\n') line += 1;
        field += char;
      }
      continue;
    }
    if (char === '"' && field === '') {
      inQuotes = true;
      recordHasContent = true;
    } else if (char === delimiter) {
      recordHasContent = true;
      endField();
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text.charAt(i + 1) === '\n') i += 1;
      endRecord();
      line += 1;
      recordLine = line;
    } else {
      field += char;
      recordHasContent = true;
    }
  }
  if (recordHasContent || field !== '' || fields.length > 0) endRecord();
  return records;
}

/** Picks `;` over `,` when the header line has more semicolons than commas (outside quotes). */
export function detectDelimiter(text: string): CsvDelimiter {
  const firstLine = text.split(/\r\n|\n|\r/, 1)[0] ?? '';
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;
  for (const char of firstLine) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes && char === ',') commas += 1;
    else if (!inQuotes && char === ';') semicolons += 1;
  }
  return semicolons > commas ? ';' : ',';
}

/** Quotes a field when it holds the delimiter, a quote or a line break. */
export function csvCell(value: string, delimiter: CsvDelimiter = ','): string {
  return /["\r\n]/.test(value) || value.includes(delimiter)
    ? `"${value.replace(/"/g, '""')}"`
    : value;
}
