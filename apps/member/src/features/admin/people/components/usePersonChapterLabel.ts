import { useTranslation } from 'react-i18next';

import { useChapterName } from '@/components/common';
import type { PersonSummary } from '@/domain/types/people';

/** "National" for the hidden national placeholders, else the chapter's name. */
export function usePersonChapterLabel(): (
  person: Pick<PersonSummary, 'chapterId' | 'chapterKind'>,
) => string {
  const { t } = useTranslation();
  const chapterName = useChapterName();
  return (person) =>
    person.chapterKind !== 'chapter'
      ? t('adminPeople.national')
      : (chapterName(person.chapterId) ?? person.chapterId);
}
