import { describe, expect, it } from 'vitest';

import {
  deriveMemberType,
  merge,
  parseOverrides,
  splitMulti,
  suggestCandidates,
  suggestedWave,
  toEntries,
} from './merge.ts';
import { ImportAbort, readCsv } from './readCsv.ts';
import { chapterCodes, columns, fixtureText, NOW, person, runMerge } from './testSupport.ts';

const HEADER =
  'DeMolay ID,Last Name,First Name,Listed Org No,Primary Chapter,Birth Date,Preferred Email\n';

function csvOf(rows: string[]) {
  return HEADER + rows.join('\n') + '\n';
}

describe('merge: the fixtures', () => {
  const { merged } = runMerge();

  it('counts people, exclusions and chapter sources', () => {
    expect(merged.people).toHaveLength(12);
    expect(merged.excludedIds).toEqual(['990011']);
    expect(merged.chapterSources).toEqual({ listedOrgNo: 10, primaryChapter: 1 });
    expect(merged.dualChapterCount).toBe(1);
  });

  it('gives everyone exactly one chapter: the primary wins and Dual Chapter stays text', () => {
    const p = person(merged, '990001');
    expect(p.core.chapter_code).toBe('066033');
    expect(p.extraColumns['Dual Chapter']).toBe('Fictional Chapter Two #066036');
    expect(JSON.stringify(p.core)).not.toContain('066036');
  });

  it('uses the #NNNNNN code of Primary Chapter when Listed Org No is empty', () => {
    expect(person(merged, '990002').core.chapter_code).toBe('066037');
  });

  it('keeps every header: mapped in a field, the rest whole in extraColumns', () => {
    const { csv } = runMerge();
    const p = person(merged, '990001');
    const extraHeaders = csv.headers.filter(
      (_, i) => (csv.columnOf[i]?.target ?? 'extra') === 'extra',
    );
    expect(Object.keys(p.extraColumns).sort()).toEqual([...extraHeaders].sort());
    expect(p.extraColumns['Extra Fictional A']).toBe('alpha');
    expect(p.extraColumns['Full Name']).toBe('Alex Testov');
    expect(csv.headers.length - extraHeaders.length).toBe(
      csv.columnOf.filter((c) => c && c.target !== 'extra').length,
    );
  });

  it('puts restricted fields in restricted and core fields in core', () => {
    const p = person(merged, '990001');
    expect(p.core.first_name_en).toBe('Alex');
    expect(p.core.email).toBe('alex.testov@example.test');
    expect(p.core.birth_date).toBe('2002-03-15');
    expect(p.core.majority_on).toBe('2020-03-15');
    expect(p.restricted.is_mason).toBe(true);
    expect(p.restricted.employer_name).toBe('Invented Works');
    expect(p.restricted.parent1_status).toBe('mason');
    expect(p.restricted.degree_dates).toEqual([
      { degree: 'initiatory', on: '2019-06-10' },
      { degree: 'demolay', on: '2019-09-14' },
      { degree: 'proficiency', on: '2020-02-01' },
    ]);
    expect(p.core).not.toHaveProperty('employer_name');
    expect(p.restricted).not.toHaveProperty('email');
  });

  it('splits multi-value cells and keeps the raw text', () => {
    const p = person(merged, '990001');
    expect(p.restricted.awards).toEqual([
      { name: 'Fictional Award', on: '2021-05-01', raw: 'Fictional Award (2021-05-01)' },
      { name: 'Second Award', raw: 'Second Award' },
    ]);
    expect(p.restricted.di_history).toEqual([
      { text: 'Fictional history one', raw: 'Fictional history one' },
      { text: 'Fictional history two', raw: 'Fictional history two' },
    ]);
    expect(p.restricted.children).toEqual([
      { name: 'Invented Child', birthYear: 2030, raw: 'Invented Child (2030)' },
    ]);
    expect(p.restricted.social_networks).toEqual([
      { network: 'Fictional', handle: '@alextestov', raw: 'Fictional: @alextestov' },
    ]);
  });

  it('keeps a cell the splitter cannot read whole as one raw entry', () => {
    expect(toEntries('restricted.social_networks', 'no separator here')).toEqual([
      { raw: 'no separator here' },
    ]);
    const many = Array.from({ length: 120 }, (_, i) => `h${i}`).join(';');
    const entries = toEntries('restricted.di_history', many);
    expect(entries).toHaveLength(100);
    expect(entries.at(-1)?.raw).toContain('h119');
    expect(
      toEntries('core.positions', Array.from({ length: 25 }, (_, i) => `p${i}`).join(';')),
    ).toHaveLength(20);
  });

  it('accepts ISO, DD.MM.YYYY and DD/MM/YYYY dates and reports unreadable ones by cell position', () => {
    expect(person(merged, '990002').core.birth_date).toBe('1985-11-20');
    expect(person(merged, '990003').core.birth_date).toBe('2011-06-01');
    expect(person(merged, '990012').core.birth_date).toBeNull();
    expect(merged.dateIssues).toEqual([
      { line: 16, column: 'Birth Date', problem: 'unreadable date' },
      { line: 16, column: 'Initiatory Degree', problem: 'unreadable date' },
    ]);
  });

  it('suggests the wave: advisor 1, a CSV Master Councilor 2, everyone else 3', () => {
    expect(person(merged, '990002').core.rollout_wave).toBe(1);
    expect(person(merged, '990001').core.rollout_wave).toBe(2);
    expect(person(merged, '990003').core.rollout_wave).toBe(3);
    expect(suggestedWave('active', [{ title: 'Master Councilor #066033' }])).toBe(2);
    expect(suggestedWave('active', [{ title: 'Scribe' }])).toBe(3);
    expect(suggestedWave('advisor', [])).toBe(1);
  });

  it('derives the member type', () => {
    expect(deriveMemberType('Active Advisor', null, null, NOW)).toBe('advisor');
    expect(deriveMemberType(null, 'Senior DeMolay', null, NOW)).toBe('senior');
    expect(deriveMemberType(null, 'Active', '2004-12-22', NOW)).toBe('senior');
    expect(deriveMemberType(null, 'Active', '2005-12-23', NOW)).toBe('active');
    expect(deriveMemberType(null, 'Active', null, NOW)).toBe('active');
  });

  it('lists distinct statuses', () => {
    expect(merged.statuses).toEqual(['Active', 'Senior', 'Senior DeMolay']);
  });
});

describe('merge: the ledger enriches, field by field', () => {
  const { merged } = runMerge();

  it('keeps a non-empty CSV value and lists a different ledger value as a discrepancy', () => {
    const p = person(merged, '990010');
    expect(p.core.email).toBe('hristo@example.test');
    expect(merged.discrepancies).toContainEqual({
      demId: '990010',
      field: 'email',
      csvValue: 'hristo@example.test',
      ledgerValue: 'other.hristo@example.test',
    });
    expect(merged.discrepancies).toContainEqual({
      demId: '990010',
      field: 'chapter',
      csvValue: '066038',
      ledgerValue: 'Варна',
    });
    expect(p.core.chapter_code).toBe('066038');
  });

  it('fills an empty CSV field from the ledger: birth date (serial), phone, email, sponsor lodge', () => {
    const p = person(merged, '990004');
    expect(p.core.birth_date).toBe('2004-05-20');
    expect(p.core.phone).toBe('+359000000104');
    expect(p.core.email).toBe('dimo@example.test');
    expect(p.restricted.sponsor_lodge).toBe('Fictional Lodge No. 1');
    expect(p.restricted.sponsor_lodge_town).toBe('Пловдив');
    expect(p.core.ledger_matched).toBe(true);
  });

  it('does not list a difference that is only formatting (phone digits, case)', () => {
    expect(merged.discrepancies.filter((d) => d.demId === '990001' && d.field === 'phone')).toEqual(
      [],
    );
    expect(merged.discrepancies.filter((d) => d.demId === '990002')).toEqual([]);
  });

  it('does not list the same phone written two ways, and lists a real difference', () => {
    const text = fixtureText('people.csv').replace('+359 000 000 101', "'+359 000 000 101");
    const same = runMerge({ csv: text }).merged;
    expect(person(same, '990001').core.phone).toBe('+359000000101');
    expect(same.discrepancies.filter((d) => d.field === 'phone')).toEqual([]);
    const other = runMerge({
      csv: fixtureText('people.csv').replace('+359 000 000 101', '0 88 000 0999'),
    }).merged;
    const diff = other.discrepancies.filter((d) => d.field === 'phone');
    expect(diff).toHaveLength(1);
    expect(diff[0]).toMatchObject({ demId: '990001', csvValue: '+359880000999' });
  });

  it('normalises the extra phone columns and lists the unclear phones by key and header', () => {
    const text = fixtureText('people.csv')
      .replace('+359 000 000 101', '12-34')
      .replace('990001,Alex', '990001,Alex');
    const { merged } = runMerge({ csv: text });
    expect(person(merged, '990001').core.phone).toBe('1234');
    expect(merged.unclearPhones).toEqual([{ key: '990001', column: 'Preferred Phone' }]);
  });

  it('lists no difference between year blocks: the identity columns stand once', () => {
    expect(merged.discrepancies.map((d) => d.field)).toEqual(['email', 'chapter']);
  });

  it('stores the matched ledger row whole in ledger_import', () => {
    const p = person(merged, '990001');
    const li = p.restricted.ledger_import as { row: number; version: number; years: object };
    expect(li.row).toBe(3);
    expect(li.version).toBe(1);
    expect(Object.keys(li.years)).toEqual(['2022', '2023', '2024', '2025', '2026']);
  });

  it('never feeds the stale ledger office into positions, wave or any rule', () => {
    const p = person(merged, '990004');
    expect((p.restricted.ledger_import as { fields: { office: string } }).fields.office).toBe(
      'Master Councilor',
    );
    expect(p.core.positions).toEqual([]);
    expect(p.core.rollout_wave).toBe(3);
    expect(JSON.stringify(p.core)).not.toContain('Master Councilor');
  });

  it('never merges ambiguous or unmatched rows, and lists them', () => {
    expect(merged.ambiguous.map((r) => r.row)).toEqual([7, 8]);
    expect(merged.unmatched.map((r) => r.row)).toEqual([9]);
    for (const id of ['990008', '990009']) {
      expect(person(merged, id).core.ledger_matched).toBe(false);
      expect(person(merged, id).restricted.ledger_import).toBeUndefined();
    }
    expect(merged.people.find((p) => p.demId === '990500')).toBeUndefined();
  });

  it('merges a ledger row without a DeM ID only through the overrides match', () => {
    expect(person(merged, '990003').core.ledger_matched).toBe(true);
    expect(merged.noId.map((r) => r.row)).toEqual([10, 11, 12]);
    expect(merged.noIdUnresolved.map((r) => r.row)).toEqual([11]);
    const unmatchedWithoutMatch = runMerge({
      overrides: { exclude: ['990011'], create: ['ledger-row-12'] },
    });
    expect(unmatchedWithoutMatch.merged.noIdUnresolved.map((r) => r.row)).toEqual([10, 11]);
    expect(person(unmatchedWithoutMatch.merged, '990003').core.ledger_matched).toBe(false);
  });

  it('creates a ledger member who is not in eScribe without a DeM ID', () => {
    const p = person(merged, 'ledger-row-12');
    expect(p.demId).toBeNull();
    expect(p.core.dem_id).toBeNull();
    expect(p.core.source).toBe('ledger');
    expect(p.core.chapter_code).toBe('066037');
    expect(p.core.first_name_bg).toBe('Мария');
    expect(p.core.last_name_en).toBe('Testova');
    expect(p.core.middle_name_en).toBe('Georgieva');
    expect(p.core.birth_date).toBe('2000-01-01');
    expect(p.restricted.sponsor_lodge_town).toBe('Варна');
    expect(merged.createdFromLedger.map((r) => r.row)).toEqual([12]);
  });

  it('does not create a ledger row that is in neither match nor create', () => {
    expect(merged.people.some((p) => p.importKey === 'ledger-row-11')).toBe(false);
  });

  it('only suggests candidates by exact transliteration, never merges them', () => {
    const { ledger } = runMerge();
    const s = suggestCandidates(ledger?.rows ?? [], merged.people);
    expect(s).toContainEqual({ row: 11, demIds: ['990007'] });
    expect(s).toContainEqual({ row: 7, demIds: ['990008', '990009'] });
    expect(merged.people.find((p) => p.importKey === 'ledger-row-11')).toBeUndefined();
  });

  it('is deterministic: the same input gives the same hashes', () => {
    const again = runMerge().merged;
    expect(again.people.map((p) => p.payload.sourceHash)).toEqual(
      merged.people.map((p) => p.payload.sourceHash),
    );
    expect(new Set(merged.people.map((p) => p.payload.sourceHash)).size).toBe(merged.people.length);
  });
});

describe('merge: overrides', () => {
  it('set overrides mapped fields after the merge', () => {
    const { merged } = runMerge({
      overrides: {
        exclude: ['990011'],
        set: {
          '990003': {
            chapter_code: '066033',
            member_type: 'senior',
            wave: 1,
            birth_date: '2005-01-31',
          },
        },
      },
    });
    const p = person(merged, '990003');
    expect(p.core).toMatchObject({
      chapter_code: '066033',
      member_type: 'senior',
      rollout_wave: 1,
      birth_date: '2005-01-31',
    });
  });

  it('exclude drops a CSV person and the report keeps the id', () => {
    const { merged } = runMerge({ overrides: { exclude: ['990001', '990011'] } });
    expect(merged.people.find((p) => p.importKey === '990001')).toBeUndefined();
    expect(merged.excludedIds).toEqual(['990001', '990011']);
  });

  it('rejects unknown keys, fields and values', () => {
    expect(() => parseOverrides({ nope: 1 })).toThrow(ImportAbort);
    expect(() => parseOverrides({ set: { x: { secret_field: 1 } } })).toThrow(ImportAbort);
    expect(() => parseOverrides({ exclude: 'x' })).toThrow(ImportAbort);
    expect(() => runMerge({ overrides: { set: { '990001': { wave: 9 } } } })).toThrow(ImportAbort);
    expect(() =>
      runMerge({ overrides: { set: { '990001': { chapter_code: '123456' } } } }),
    ).toThrow(ImportAbort);
    expect(() => runMerge({ overrides: { match: { 'ledger-row-10': '999999' } } })).toThrow(
      ImportAbort,
    );
  });

  it('counts a set override whose person is not in the run', () => {
    const { merged } = runMerge({
      overrides: { exclude: ['990011'], set: { '990777': { wave: 2 } } },
    });
    expect(merged.unusedSet).toEqual(['990777']);
  });

  it('refuses to create a ledger person without a name, unless the overrides give one', () => {
    const { csv, ledger } = runMerge();
    const rows = (ledger?.rows ?? []).map((r) => ({ ...r, name: null }));
    const input = {
      csv,
      ledgerRows: rows,
      config: columns,
      chapterCodes,
      now: NOW,
    };
    const create = { exclude: ['990011'], create: ['ledger-row-12'] };
    expect(() => merge({ ...input, overrides: parseOverrides(create) })).toThrow(ImportAbort);
    const named = merge({
      ...input,
      overrides: parseOverrides({
        ...create,
        set: { 'ledger-row-12': { first_name_en: 'Maria', last_name_en: 'Testova' } },
      }),
    });
    expect(named.people.find((p) => p.importKey === 'ledger-row-12')?.core.first_name_en).toBe(
      'Maria',
    );
  });

  it('accepts a key that starts with an underscore as a comment', () => {
    const o = parseOverrides({ _note: 'free text', _other: [1], exclude: ['990011'] });
    expect(o.exclude).toEqual(['990011']);
    expect(() => parseOverrides({ note: 'free text' })).toThrow(ImportAbort);
    expect(() => parseOverrides({ _note: 'x', nope: 1 })).toThrow(ImportAbort);
    const { merged } = runMerge({
      overrides: { _note: 'comment', exclude: ['990011'], create: ['ledger-row-12'] },
    });
    expect(merged.createdFromLedger.map((r) => r.row)).toEqual([12]);
  });

  it('feeds a create row from the ledger name column (the Активен член header)', () => {
    const { merged } = runMerge({
      overrides: { exclude: ['990011'], create: ['ledger-row-12'] },
    });
    const p = person(merged, 'ledger-row-12');
    expect(p.core.first_name_bg).toBe('Мария');
    expect(p.core.last_name_bg).toBe('Тестова');
    expect(p.core.first_name_en).toBe('Maria');
    expect(JSON.stringify(p.ledger?.fields)).not.toContain('"active"');
  });

  it('imports a create row whose town does not resolve with no chapter and a flag', () => {
    const ledger = fixtureText('ledger.csv').replace(
      'Пловдив,Мария Георгиева Тестова',
      'Несъществуващ,Мария Георгиева Тестова',
    );
    const create = { exclude: ['990011'], create: ['ledger-row-12'] };
    const { merged } = runMerge({ ledger, overrides: create });
    const flagged = person(merged, 'ledger-row-12');
    expect(flagged.core.chapter_code).toBeNull();
    expect(flagged.core.needs_chapter).toBe(true);
    expect(person(merged, '990001').core.needs_chapter).toBeUndefined();
    // set.<ledger-row>.chapter_code still fixes it, and then there is nothing to ask.
    const fixed = runMerge({
      ledger,
      overrides: { ...create, set: { 'ledger-row-12': { chapter_code: '066037' } } },
    });
    expect(person(fixed.merged, 'ledger-row-12').core.chapter_code).toBe('066037');
    expect(person(fixed.merged, 'ledger-row-12').core.needs_chapter).toBeUndefined();
  });

  it('flags a person whose birth date differs between eScribe and the ledger', () => {
    const ledger = fixtureText('ledger.csv').replace('15.03.2002', '16.03.2002');
    const { merged } = runMerge({ ledger });
    expect(person(merged, '990001').core.needs_birth_date_confirm).toBe(true);
    expect(person(merged, '990001').core.birth_date).toBe('2002-03-15');
    expect(person(merged, '990002').core.needs_birth_date_confirm).toBeUndefined();
    // the owner settling the date with set.birth_date answers the question
    const settled = runMerge({
      ledger,
      overrides: { set: { '990001': { birth_date: '2002-03-16' } } },
    });
    expect(person(settled.merged, '990001').core.needs_birth_date_confirm).toBeUndefined();
  });

  it('aborts when a member who is not an advisor would be at large, with keys only', () => {
    let details: string[] = [];
    try {
      runMerge({ overrides: { set: { '990001': { chapter_code: '066999' } } } });
    } catch (error) {
      details = (error as ImportAbort).details;
    }
    expect(details).toEqual([
      '990001: only advisors can be at large (overrides set.990001.chapter_code or member_type)',
    ]);
    // an advisor at large is allowed
    const ok = runMerge({
      overrides: { set: { '990002': { chapter_code: '066999' } } },
    });
    expect(person(ok.merged, '990002').core.member_type).toBe('advisor');
  });

  it('splitMulti splits on newline or semicolon', () => {
    expect(splitMulti('a; b\nc;;')).toEqual(['a', 'b', 'c']);
  });
});

describe('merge: aborts before any write', () => {
  const abortDetails = (csv: string): string[] => {
    try {
      merge({
        csv: readCsv(csv, columns),
        ledgerRows: [],
        overrides: parseOverrides(null),
        config: columns,
        chapterCodes,
        now: NOW,
      });
    } catch (error) {
      return (error as ImportAbort).details;
    }
    return [];
  };

  it('aborts on a row with neither Listed Org No nor a Primary Chapter code', () => {
    expect(abortDetails(csvOf(['990001,Testov,Alex,,,2000-01-01,a@example.test']))).toEqual([
      'rows with no chapter code: line 2',
    ]);
  });

  it('aborts on a code that does not resolve, listing codes only', () => {
    const details = abortDetails(csvOf(['990001,Testov,Alex,123456,,2000-01-01,a@example.test']));
    expect(details).toEqual(['chapter codes that do not resolve: 1 (123…(6))']);
    expect(details.join()).not.toContain('Testov');
  });

  it('aborts on a repeated DeM ID, naming lines only', () => {
    const details = abortDetails(
      csvOf(['990001,Testov,Alex,066033,,,', '990001,Other,Alex,066033,,,']),
    );
    expect(details).toEqual(['a DeMolay ID appears twice: lines 2 and 3']);
  });

  it('aborts on a row without a DeM ID', () => {
    expect(abortDetails(csvOf([',Testov,Alex,066033,,,']))).toEqual([
      'rows without a DeMolay ID: line 2',
    ]);
  });

  it('falls back to the Primary Chapter code when Listed Org No is unknown', () => {
    expect(abortDetails(csvOf(['990001,Testov,Alex,999999,Some #066036,,']))).toEqual([]);
  });
});
