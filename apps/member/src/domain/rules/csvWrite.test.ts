import { describe, expect, it } from 'vitest';

import { csvSafeCell, toCsv } from './csvWrite';

describe('csvSafeCell', () => {
  it.each(['=1+1', '+1', '-1', '@sum', '\tx', '\rx'])('prefixes %j', (value) => {
    expect(csvSafeCell(value)).toBe(`'${value}`);
  });

  it('leaves ordinary text and an already quoted cell alone', () => {
    expect(csvSafeCell('hello')).toBe('hello');
    expect(csvSafeCell("'=a")).toBe("'=a");
    expect(csvSafeCell('')).toBe('');
  });
});

describe('toCsv', () => {
  it('joins with commas and CRLF and no trailing line break', () => {
    expect(toCsv([['a', 'b'], ['c']])).toBe('a,b\r\nc');
  });

  it('quotes commas, quotes and line breaks', () => {
    expect(toCsv([['a,b', 'say "hi"', 'one\ntwo']])).toBe('"a,b","say ""hi""","one\ntwo"');
  });

  it('prefixes formula cells before quoting', () => {
    expect(toCsv([['=1+1', '@x,y']])).toBe('\'=1+1,"\'@x,y"');
  });
});
