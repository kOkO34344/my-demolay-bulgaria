import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { useChapters } from '@/data/hooks';
import type { ID } from '@/domain';
import { useLocalized } from '@/i18n/public';

import { SELECT_CLASS } from '../lib/fieldProps';
import { Field } from './Field';

/** The chapter filter of national readers (a chapter reader has no filter: the repository limits the scope). */
export function ChapterFilter({
  value,
  onChange,
}: {
  value: ID | null;
  onChange: (chapter: ID | null) => void;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const id = useId();
  const chapters = useChapters();
  const options = (chapters.data ?? []).filter((c) => c.kind === 'chapter');
  return (
    <Field id={id} label={t('treasury.overview.chapter')}>
      <select
        id={id}
        className={SELECT_CLASS}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">{t('treasury.overview.allChapters')}</option>
        {options.map((c) => (
          <option key={c.id} value={c.id}>
            {text(c.name)}
          </option>
        ))}
      </select>
    </Field>
  );
}
