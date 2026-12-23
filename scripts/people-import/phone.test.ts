import { describe, expect, it } from 'vitest';

import { comparablePhone, normalizePhone, stripLeadingApostrophe } from './phone.ts';

describe('normalizePhone', () => {
  it.each([
    ["'+359880000001", '+359880000001'],
    ["'+359 880000001", '+359880000001'],
    ["'+359 0880000001", '+359880000001'],
    ['+359 (88) 000-0001', '+359880000001'],
    ['+359.88.000.0001', '+359880000001'],
    ['00359880000001', '+359880000001'],
    ['0880000001', '+359880000001'],
    ['088 000 0001', '+359880000001'],
    ['880000001', '+359880000001'],
    ['980000001', '+359980000001'],
    ['359880000001', '+359880000001'],
    ['+44 7700 900001', '+447700900001'],
    ["'+4477009000001", '+4477009000001'],
    ['0044 7700 900001', '+447700900001'],
    ['+359 000 000 101', '+359000000101'],
    ['', ''],
  ])('%j becomes %j', (input, expected) => {
    expect(normalizePhone(input)).toEqual({ value: expected, clear: true });
  });

  it.each([
    ['12345', '12345'],
    ['00000000001', '00000000001'],
    ['2880000001', '2880000001'],
    ['780000001', '780000001'],
    ['+359 88 000', '+35988000'],
    ['+359 8800000010', '+3598800000010'],
    ['+0 880000001', '+0880000001'],
    ['call me', 'callme'],
    ['+359 88x000001', '+35988x000001'],
  ])('%j is unclear and stays as cleaned text %j', (input, cleaned) => {
    expect(normalizePhone(input)).toEqual({ value: cleaned, clear: false });
  });

  it('compares the same number written two ways as equal', () => {
    expect(comparablePhone("'+359 88 000 0001")).toBe(comparablePhone('880000001'));
    expect(comparablePhone('0880000001')).toBe(comparablePhone('+359880000001'));
    expect(comparablePhone('+359880000001')).not.toBe(comparablePhone('+359880000002'));
  });

  it('strips one leading apostrophe only', () => {
    expect(stripLeadingApostrophe("'x")).toBe('x');
    expect(stripLeadingApostrophe("''x")).toBe("'x");
    expect(stripLeadingApostrophe('x')).toBe('x');
  });
});
