import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { toCsv } from '../../apps/member/src/domain/rules/csvWrite.ts';
import { ageOn, type MergeResult, type MergedPerson } from './merge.ts';
import type { ReadCsvResult } from './readCsv.ts';
import type { ReadLedgerResult } from './readLedger.ts';
import type { LegacyDuesEntry } from './legacy-dues.ts';

export interface ReportContext {
  csv: ReadCsvResult;
  ledger: ReadLedgerResult | null;
  merged: MergeResult;
  now: Date;
  legacyEntries: LegacyDuesEntry[];
  /** Counts that only an apply knows. */
  apply?: { created: number; updated: number; unchanged: number; skippedClaimed: number } | null;
}

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

function countBy<T>(items: T[], key: (item: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function isoDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function birthOf(p: MergedPerson): string | null {
  return typeof p.core.birth_date === 'string' ? p.core.birth_date : null;
}

export function buildSummary(ctx: ReportContext): Record<string, unknown> {
  const { merged, csv, ledger } = ctx;
  const people = merged.people;
  const noBirth = people.filter((p) => birthOf(p) === null);
  const minors = people.filter((p) => {
    const b = birthOf(p);
    return b !== null && ageOn(b, ctx.now) < 18;
  });
  const withLedger = people.filter((p) => p.ledger);
  return {
    asOf: isoDay(ctx.now),
    csv: {
      rows: csv.rows.length,
      headers: csv.headerCount,
      unmappedHeaders: csv.unmapped.length,
      missingHeaders: csv.missing.length,
      warnings: csv.warnings,
    },
    people: {
      total: people.length,
      fromCsv: people.filter((p) => p.origin === 'csv').length,
      createdFromLedger: merged.createdFromLedger.length,
      excluded: merged.excludedIds.length,
      excludedIds: merged.excludedIds,
      byMemberType: countBy(people, (p) => text(p.core.member_type)),
      byChapterCode: countBy(people, (p) => text(p.core.chapter_code)),
      suggestedWave: countBy(people, (p) => text(p.core.rollout_wave)),
      dualChapter: merged.dualChapterCount,
      noBirthDate: noBirth.length,
      activesWithoutBirthDate: noBirth.filter((p) => p.core.member_type === 'active').length,
      noEmail: people.filter((p) => !p.core.email).length,
      minors: minors.length,
      needsChapter: people.filter((p) => p.core.needs_chapter === true).length,
      needsBirthDateConfirm: people.filter((p) => p.core.needs_birth_date_confirm === true).length,
    },
    chapterSource: merged.chapterSources,
    ledger: ledger
      ? {
          years: ledger.years,
          rows: ledger.rows.length,
          matched: withLedger.length - merged.createdFromLedger.length,
          unmatched: merged.unmatched.length,
          ambiguous: merged.ambiguous.length,
          withoutDemId: merged.noId.length,
          withoutDemIdUnresolved: merged.noIdUnresolved.length,
          createdWithoutDemId: merged.createdFromLedger.length,
          unreadableAmounts: ledger.unreadableAmounts,
        }
      : null,
    discrepancies: {
      total: merged.discrepancies.length,
      byField: countBy(merged.discrepancies, (d) => d.field.replace(/ \(ledger.*$/, '')),
    },
    unreadableCells: [
      ...merged.dateIssues.map((i) => ({ source: 'csv', ...i })),
      ...(ledger?.issues ?? []).map((i) => ({ source: 'ledger', ...i })),
    ],
    unclearPhones: {
      csv: merged.unclearPhones.length,
      ledger: ledger?.unclearPhones.length ?? 0,
    },
    overridesSetUnused: merged.unusedSet.length,
    legacyDues: { ledgerRows: withLedger.length, entries: ctx.legacyEntries.length },
    apply: ctx.apply ?? null,
  };
}

/** The report files by name. Values are text; personal values only where the spec says so. */
export function buildReport(ctx: ReportContext): Record<string, string> {
  const { merged, csv } = ctx;
  const files: Record<string, string> = {};
  files['summary.json'] = `${JSON.stringify(buildSummary(ctx), null, 2)}\n`;
  files['discrepancies.csv'] = toCsv([
    ['DeM ID', 'field', 'CSV value', 'ledger value'],
    ...merged.discrepancies.map((d) => [d.demId, d.field, d.csvValue, d.ledgerValue]),
  ]);
  const ledgerRow = (r: {
    row: number;
    demId: string | null;
    ledger: { fields: { city: string } };
  }) => [String(r.row), r.demId ?? '', r.ledger.fields.city];
  files['unmatched-ledger.csv'] = toCsv([
    ['ledger row', 'DeM ID', 'city'],
    ...merged.unmatched.map(ledgerRow),
  ]);
  files['ambiguous-ledger.csv'] = toCsv([
    ['ledger row', 'DeM ID', 'city'],
    ...merged.ambiguous.map(ledgerRow),
  ]);
  files['ledger-no-id.csv'] = toCsv([
    ['ledger row', 'city', 'resolved by overrides'],
    ...merged.noId.map((r) => [
      String(r.row),
      r.ledger.fields.city,
      merged.noIdUnresolved.includes(r) ? 'no' : 'yes',
    ]),
  ]);
  files['awaiting-dem-id.csv'] = toCsv([
    ['import key', 'city'],
    ...merged.createdFromLedger.map((r) => [`ledger-row-${r.row}`, r.ledger.fields.city]),
  ]);
  files['unclear-phones.csv'] = toCsv([
    ['source', 'key', 'column'],
    ...merged.unclearPhones.map((u) => ['csv', u.key, u.column]),
    ...(ctx.ledger?.unclearPhones ?? []).map((u) => ['ledger', `ledger-row-${u.row}`, u.column]),
  ]);
  files['unmapped-headers.txt'] = `${[
    'Headers of the file with no mapped field (kept whole in extra_columns):',
    ...csv.unmapped,
    '',
    'Mapped headers that the file does not have:',
    ...csv.missing,
  ].join('\n')}\n`;
  files['statuses.txt'] = `${merged.statuses.join('\n')}\n`;
  const noBirth = merged.people.filter((p) => birthOf(p) === null);
  files['no-birth-date.csv'] = toCsv([
    ['DeM ID', 'member type', 'chapter code'],
    ...noBirth.map((p) => [p.importKey, text(p.core.member_type), text(p.core.chapter_code)]),
  ]);
  files['no-email.csv'] = toCsv([
    ['DeM ID', 'member type', 'chapter code', 'phone on file'],
    ...merged.people
      .filter((p) => !p.core.email)
      .map((p) => [
        p.importKey,
        text(p.core.member_type),
        text(p.core.chapter_code),
        p.core.phone ? 'yes' : 'no',
      ]),
  ]);
  files['minors.csv'] = toCsv([
    ['DeM ID', 'age', 'chapter code'],
    ...merged.people.flatMap((p) => {
      const b = birthOf(p);
      const age = b === null ? null : ageOn(b, ctx.now);
      return age !== null && age < 18
        ? [[p.importKey, String(age), text(p.core.chapter_code)]]
        : [];
    }),
  ]);
  const rows: string[][] = [
    ['DeM ID', 'year', 'sum of months (minor units)', 'paid', 'due', 'opening debt'],
  ];
  for (const p of merged.people) {
    const l = p.ledger;
    if (!l) continue;
    for (const [year, y] of Object.entries(l.years)) {
      const sum = Object.values(y.months).reduce<number>((a, b) => a + (b ?? 0), 0);
      rows.push([
        p.importKey,
        year,
        String(sum),
        text(y.paidMinor),
        text(y.dueMinor),
        text(l.oldDebtMinor),
      ]);
    }
  }
  files['legacy-dues-preview.csv'] = toCsv(rows);
  return files;
}

export function suggestionsCsv(suggestions: { row: number; demIds: string[] }[]): string {
  return toCsv([
    ['ledger row', 'candidate DeM IDs (suggestion only, never merged)'],
    ...suggestions.map((s) => [String(s.row), s.demIds.join(' ')]),
  ]);
}

/** Writes the files with mode 0600 into `dir` (created with mode 0700). */
export function writeReport(dir: string, files: Record<string, string>): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name);
    writeFileSync(target, content, { mode: 0o600 });
    chmodSync(target, 0o600);
  }
}
