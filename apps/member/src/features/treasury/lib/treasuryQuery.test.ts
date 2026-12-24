import { describe, expect, it } from 'vitest';

import { parseTreasuryQuery, referenceToPerson, serializeTreasuryQuery } from './treasuryQuery';

describe('treasury URL state', () => {
  it('reads and writes the tab, filters and the open person', () => {
    const state = parseTreasuryQuery(
      new URLSearchParams(
        'tab=members&chapter=ch-1&state=arrears&q=990&person=p1&page=2&from=2027-01-01',
      ),
    );
    expect(state).toMatchObject({
      tab: 'members',
      chapter: 'ch-1',
      state: 'arrears',
      q: '990',
      person: 'p1',
      page: 2,
    });
    expect(serializeTreasuryQuery(state).toString()).toBe(
      'tab=members&chapter=ch-1&state=arrears&q=990&from=2027-01-01&person=p1&page=2',
    );
  });

  it('reads and writes the filters of the payments journal', () => {
    const state = parseTreasuryQuery(
      new URLSearchParams('tab=payments&method=cash&payment=void&ledger=legacy&to=2027-01-31'),
    );
    expect(state).toMatchObject({ method: 'cash', payment: 'void', ledger: 'legacy' });
    expect(serializeTreasuryQuery(state).toString()).toBe(
      'tab=payments&to=2027-01-31&method=cash&payment=void&ledger=legacy',
    );
    expect(
      parseTreasuryQuery(new URLSearchParams('method=card&payment=x&ledger=both')),
    ).toMatchObject({ method: null, payment: null, ledger: null });
  });

  it('drops what is malformed', () => {
    expect(parseTreasuryQuery(new URLSearchParams('tab=x&state=y&page=-1&to=soon'))).toMatchObject({
      tab: 'overview',
      state: null,
      page: 1,
      to: null,
    });
  });
});

describe('referenceToPerson', () => {
  it('reads the references the app makes', () => {
    expect(referenceToPerson('dm-990101-2027-01')).toEqual({ demId: '990101', old: false });
    expect(referenceToPerson('DM-990107-OLD')).toEqual({ demId: '990107', old: true });
  });

  it('reads a reference whose DeM ID is not only digits by its shape', () => {
    expect(referenceToPerson('DM-DEM-BG-10421-2027-01')).toEqual({
      demId: 'DEM-BG-10421',
      old: false,
    });
    expect(referenceToPerson('DM-DEM-BG-10421-OLD')).toEqual({ demId: 'DEM-BG-10421', old: true });
  });

  it('returns null for anything else', () => {
    expect(referenceToPerson('rent for March')).toBeNull();
    expect(referenceToPerson('DM-990101-2027-13')).toBeNull();
  });
});
