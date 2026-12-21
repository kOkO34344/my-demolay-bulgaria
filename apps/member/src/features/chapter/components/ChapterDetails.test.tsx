import { describe, expect, it } from 'vitest';

import { repositories } from '@/data/registry';
import type { ChapterDetail } from '@/domain';
import { axeViolations, renderWithProviders, screen } from '@/test';

import { ChapterDetails } from './ChapterDetails';

async function chapterWithoutMeeting(lang: 'en' | 'bg'): Promise<ChapterDetail> {
  const probe = renderWithProviders(<div />, { persona: 'active_member', lang });
  const chapter = await repositories.chapters.get('ch-1');
  probe.unmount();
  return { ...chapter, meeting: null };
}

describe('ChapterDetails without meeting details', () => {
  it.each([
    ['en', 'Meeting details are shown to members of the chapter.'],
    ['bg', 'Данните за срещите се показват на членовете на обителта.'],
  ] as const)(
    'explains the missing meeting block (%s) and has no violations',
    async (lang, text) => {
      const chapter = await chapterWithoutMeeting(lang);
      const { container } = renderWithProviders(<ChapterDetails chapter={chapter} />, {
        persona: 'active_member',
        lang,
      });
      expect(screen.getByText(text)).toBeVisible();
      expect(screen.queryByText(/second and fourth Saturday/)).not.toBeInTheDocument();
      expect(await axeViolations(container)).toEqual([]);
    },
  );
});
