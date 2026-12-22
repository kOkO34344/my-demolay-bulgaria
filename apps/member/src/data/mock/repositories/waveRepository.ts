import { ConflictError, NotFoundError, ValidationError } from '@/data/errors';
import type { WaveRepository } from '@/data/repositories';
import { appendAudit, db, mockCall, requireSubject, type RolloutWaveRow } from '@/data/store';
import { previewWave } from '@/domain/rules/waves';
import { waveFilterSchema, waveNumberSchema } from '@/domain/schemas/people';
import type { RolloutWave, WaveFilter, WaveNumber, WavePreview } from '@/domain/types/people';
import { clock } from '@/lib/clock';

import { validateInput } from '../helpers';
import { assertNational, auditText } from '../services/people';
import { candidateOf, peopleOfWave, sendClaimBatch } from '../services/waves';

/**
 * Rollout waves — emulated `waves_list`, `wave_preview`, `service_wave_claim_batch` (called by the
 * M2d.9 function in production) and `wave_close`. Everyone of these needs `wave.manage` (the system
 * administrator only). A preview returns counts, never a name.
 */

function wave(value: unknown): WaveNumber {
  return validateInput(waveNumberSchema, value) as WaveNumber;
}

function rowOrThrow(number: WaveNumber): RolloutWaveRow {
  const row = db.get('rolloutWaves', String(number));
  if (!row) throw new NotFoundError('wave', String(number));
  return row;
}

function toWave(row: RolloutWaveRow): RolloutWave {
  const { id: _id, ...rest } = row;
  return { ...rest, people: db.count('personRecords', (p) => p.rolloutWave === row.wave) };
}

function filterOf(filter: WaveFilter | undefined): WaveFilter | undefined {
  return filter ? validateInput(waveFilterSchema, filter) : undefined;
}

/** `open` and `remind` are typed `confirm: true`; anything else is refused before any write. */
function requireConfirm(input: { confirm: true }): void {
  if ((input as { confirm?: unknown }).confirm !== true) {
    throw new ValidationError({ confirm: 'validation.required' });
  }
}

export function createMockWaveRepository(): WaveRepository {
  return {
    list: () =>
      mockCall((): RolloutWave[] => {
        assertNational(requireSubject(), 'wave.manage');
        return db
          .list('rolloutWaves')
          .sort((a, b) => a.wave - b.wave)
          .map(toWave);
      }),

    preview: (number, filter) =>
      mockCall((): WavePreview => {
        assertNational(requireSubject(), 'wave.manage');
        const target = wave(number);
        const now = clock.now();
        return previewWave(
          target,
          peopleOfWave(target, filterOf(filter)).map((p) => candidateOf(p, now)),
          now,
        );
      }),

    open: (number, input) =>
      mockCall(() => {
        const subject = requireSubject();
        assertNational(subject, 'wave.manage');
        const target = wave(number);
        requireConfirm(input);
        const filter = filterOf(input.filter);
        const row = rowOrThrow(target);
        if (row.status === 'closed') throw new ConflictError('peopleDb.errors.waveClosed');
        const result = sendClaimBatch(subject, { wave: target, filter, reminder: false });
        if (row.status === 'planned') {
          db.upsert('rolloutWaves', {
            ...row,
            status: 'open',
            openedAt: clock.nowIso(),
            opensOn: row.opensOn,
          });
        }
        return result;
      }),

    remind: (number, input) =>
      mockCall(() => {
        const subject = requireSubject();
        assertNational(subject, 'wave.manage');
        const target = wave(number);
        requireConfirm(input);
        const filter = filterOf(input.filter);
        const row = rowOrThrow(target);
        if (row.status !== 'open') throw new ConflictError('peopleDb.errors.waveNotOpen');
        const named = filter?.personIds && filter.personIds.length > 0;
        const result = sendClaimBatch(subject, { wave: target, filter, reminder: true });
        if (named && result.sent === 0) {
          // A named person who may not be reminded now (three sent, or under seven days).
          throw new ConflictError('peopleDb.errors.reminderNotAllowed');
        }
        return result;
      }),

    close: (number) =>
      mockCall((): RolloutWave => {
        const subject = requireSubject();
        assertNational(subject, 'wave.manage');
        const target = wave(number);
        const row = rowOrThrow(target);
        if (row.status === 'closed') return toWave(row);
        const closed: RolloutWaveRow = { ...row, status: 'closed' };
        db.transaction(() => {
          db.upsert('rolloutWaves', closed);
          appendAudit(subject, {
            action: 'wave.closed',
            entityType: 'wave',
            entityId: String(target),
            chapterId: null,
            summary: auditText('Closed a rollout wave', 'Затворена вълна на пускане'),
            metadata: { wave: target },
          });
        });
        return toWave(closed);
      }),

    sendOne: (personId) =>
      mockCall(() => {
        const subject = requireSubject();
        assertNational(subject, 'wave.manage');
        const person = db.get('personRecords', personId);
        if (!person) throw new NotFoundError('person', personId);
        if (person.rolloutWave === null) throw new ConflictError('peopleDb.errors.noWave');
        if (rowOrThrow(person.rolloutWave).status !== 'open') {
          throw new ConflictError('peopleDb.errors.waveNotOpen');
        }
        const result = sendClaimBatch(subject, {
          wave: person.rolloutWave,
          filter: { personIds: [personId] },
          reminder: false,
          single: true,
        });
        if (result.sent === 0) throw new ConflictError('peopleDb.errors.notEligible');
        return result;
      }),
  };
}
