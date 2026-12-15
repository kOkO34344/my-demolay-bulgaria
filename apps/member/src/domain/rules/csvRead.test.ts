import { describe, expect, it } from 'vitest';

import { csvCell, detectDelimiter, parseCsv } from './csvRead';

const fields = (text: string, delimiter: ',' | ';' = ',') =>
  parseCsv(text, delimiter).map((r) => r.fields);

describe('parseCsv (RFC 4180)', () => {
  it('reads plain records with LF and CRLF line ends', () => {
    expect(fields('a,b\n1,2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(fields('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('reads quotes, doubled quotes, delimiters and newlines inside quotes', () => {
    expect(fields('"a,b","say ""hi""","line1\nline2"\n')).toEqual([
      ['a,b', 'say "hi"', 'line1\nline2'],
    ]);
  });

  it('keeps empty fields and a last record without a line end', () => {
    expect(fields('a,,c\n,,')).toEqual([
      ['a', '', 'c'],
      ['', '', ''],
    ]);
  });

  it('skips blank lines and tracks the physical line of each record', () => {
    const records = parseCsv('h1,h2\n\n"x\ny",z\nlast,row\n');
    expect(records.map((r) => r.line)).toEqual([1, 3, 5]);
  });

  it('reads semicolon-delimited text', () => {
    expect(fields('a;b,c\n1;2', ';')).toEqual([
      ['a', 'b,c'],
      ['1', '2'],
    ]);
  });

  it('never throws on an unterminated quote', () => {
    expect(fields('a,"open\nstill')).toEqual([['a', 'open\nstill']]);
  });
});

describe('detectDelimiter and csvCell', () => {
  it('prefers the semicolon when the header has more semicolons than commas', () => {
    expect(detectDelimiter('a;b;c\n1,2,3')).toBe(';');
    expect(detectDelimiter('a,b,c;d\n')).toBe(',');
    expect(detectDelimiter('"a;b;c",d\n')).toBe(',');
  });

  it('quotes only when needed', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "x"')).toBe('"say ""x"""');
    expect(parseCsv(csvCell('a,"b"\nc'))[0]?.fields[0]).toBe('a,"b"\nc');
  });
});
