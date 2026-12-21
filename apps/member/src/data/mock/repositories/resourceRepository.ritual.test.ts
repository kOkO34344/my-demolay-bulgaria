import { describe, expect, it } from 'vitest';

import golden from '@db/fixtures/ritual-rule.golden.json';

import { ForbiddenError } from '@/data/errors';
import { db } from '@/data/store';
import type { ResourceCategory, ResourceInput, Subject } from '@/domain';

import { SEED_IDS } from '../seed';
import { signInAsCustom, signInAsUser } from '../testing';
import { createMockResourceRepository } from './resourceRepository';

/**
 * The golden table of the ritual upload rule (supabase/fixtures/ritual-rule.golden.json, written by
 * M4a.2) run against the mock: the same rows the database tests assert, so the two cannot drift.
 */

const resources = createMockResourceRepository();
const CHAPTER = 'ch-1';

/** Signs in the persona of a golden row. The mock user ids of the demo accounts equal the keys. */
function signInPersona(key: string): Subject {
  if (key === 'x-multi-uploader') {
    return signInAsCustom({
      roles: [
        { role: 'ch_sec', scope: { level: 'chapter', chapterIds: ['ch-1'] } },
        { role: 'ch_sec', scope: { level: 'chapter', chapterIds: ['ch-2'] } },
      ],
    }).subject;
  }
  if (key === 'x-nat-officer') {
    return signInAsCustom({ roles: [{ role: 'nat_sec', scope: { level: 'national' } }] }).subject;
  }
  return signInAsUser(key).subject;
}

function input(category: ResourceCategory, chapterId: string | null): ResourceInput {
  return {
    translations: {
      en: { title: 'Golden table file', description: 'Checked against the ritual rule.' },
      bg: { title: 'Файл от таблицата', description: 'Проверен спрямо правилото за ритуалите.' },
    },
    category,
    language: 'both',
    fileType: 'pdf',
    fileName: 'golden.pdf',
    fileSize: 1024,
    version: '1.0',
    chapterId,
    visibility: 'all_members',
  };
}

describe('ritual upload rule (golden table)', () => {
  it('has rows to run', () => {
    expect(golden.rows.length).toBeGreaterThan(0);
  });

  for (const row of golden.rows) {
    it(`${row.persona} / ${row.case}: ${row.expected}`, async () => {
      const subject = signInPersona(row.persona);
      const level = golden.personas[row.persona as keyof typeof golden.personas].level;
      const chapterId = level === 'national' ? null : CHAPTER;

      // The existing resource of the "move" and "edit" cases, owned by the persona.
      const existing = (category: ResourceCategory) => {
        const base = db.require('resources', SEED_IDS.resources.chapterSpecific);
        db.upsert('resources', {
          ...base,
          id: 'res-golden',
          category,
          chapterId,
          status: 'active',
          visibility: 'all_members',
          uploadedBy: subject.userId,
        });
        return 'res-golden';
      };

      let attempt: Promise<unknown>;
      switch (row.case) {
        case 'createRituals':
          attempt = resources.create(input('rituals', chapterId));
          break;
        case 'createMeetings':
          attempt = resources.create(input('meetings', chapterId));
          break;
        case 'moveIntoRituals':
          attempt = resources.update(existing('forms'), input('rituals', chapterId));
          break;
        case 'moveToAnotherCategory':
          attempt = resources.update(existing('rituals'), input('forms', chapterId));
          break;
        case 'editKeepingRituals':
          attempt = resources.update(existing('rituals'), input('rituals', chapterId));
          break;
        default:
          throw new Error(`unknown golden case ${row.case}`);
      }

      if (row.expected === 'refused') {
        await expect(attempt).rejects.toSatisfy(
          (error: unknown) =>
            error instanceof ForbiddenError &&
            error.reason === golden.refusal.reason &&
            error.permission === golden.refusal.permission,
        );
      } else {
        await expect(attempt).resolves.toBeDefined();
      }
    });
  }
});
