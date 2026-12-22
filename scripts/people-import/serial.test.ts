import { describe, expect, it } from 'vitest';

import { looksLikeSerial, serialToIso } from './serial.ts';

describe('serialToIso', () => {
  it('reads day 1 as 1900-01-01', () => {
    expect(serialToIso(1)).toBe('1900-01-01');
    expect(serialToIso(59)).toBe('1900-02-28');
  });

  it('handles the 1900 leap-day error: 61 is 1900-03-01 and 60 does not exist', () => {
    expect(serialToIso(61)).toBe('1900-03-01');
    expect(serialToIso(60)).toBeNull();
  });

  it('reads known modern serials', () => {
    expect(serialToIso(36526)).toBe('2000-01-01');
    expect(serialToIso(38127)).toBe('2004-05-20');
    expect(serialToIso(46013)).toBe('2025-12-22');
  });

  it('drops the time of day', () => {
    expect(serialToIso(36526.75)).toBe('2000-01-01');
  });

  it('refuses a value outside 1 to 80000', () => {
    expect(serialToIso(0)).toBeNull();
    expect(serialToIso(-5)).toBeNull();
    expect(serialToIso(80001)).toBeNull();
    expect(serialToIso(Number.NaN)).toBeNull();
    expect(serialToIso(80000)).not.toBeNull();
  });

  it('recognises serial-looking text', () => {
    expect(looksLikeSerial('38127')).toBe(true);
    expect(looksLikeSerial('38127.5')).toBe(true);
    expect(looksLikeSerial('15.03.2002')).toBe(false);
    expect(looksLikeSerial('2002-03-15')).toBe(false);
  });
});
