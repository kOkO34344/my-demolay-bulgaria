import { useTranslation } from 'react-i18next';

import { InfoNotice } from '@/components/common/InfoNotice';
import { KeyValueList } from '@/components/common/KeyValueList';
import { SectionCard } from '@/components/common/Section';
import { DateTime } from '@/components/common/DateDisplay';
import type { ChapterDetail, LocalizedText } from '@/domain';
import { isEmptyTranslation, useLocalized } from '@/i18n/public';

/** Text in the active language, or the other one with a `lang` attribute (language of parts). */
function Localized({ value }: { value: LocalizedText | null | undefined }) {
  const { text, lang } = useLocalized();
  if (!value) return null;
  const fallback = isEmptyTranslation(value[lang]);
  return <span lang={fallback ? (lang === 'en' ? 'bg' : 'en') : undefined}>{text(value)}</span>;
}

export interface ChapterDetailsProps {
  chapter: ChapterDetail;
}

export function ChapterDetails({ chapter }: ChapterDetailsProps) {
  const { t } = useTranslation();
  return (
    <SectionCard title={t('chapter.details.title')}>
      <div className="flex flex-col gap-4">
        {chapter.isFictional ? (
          <InfoNotice tone="demo">{t('chapter.details.fictional')}</InfoNotice>
        ) : null}
        <p className="max-w-prose text-sm">
          <Localized value={chapter.description} />
        </p>
        <KeyValueList
          layout="grid"
          items={[
            {
              id: 'city',
              label: t('chapter.details.city'),
              value: <Localized value={chapter.city} />,
            },
            {
              id: 'founded',
              label: t('chapter.details.founded'),
              value: chapter.foundedAt ? (
                <DateTime value={chapter.foundedAt} format="dateLong" />
              ) : null,
            },
            {
              id: 'schedule',
              label: t('chapter.details.schedule'),
              value: <Localized value={chapter.meeting.schedule} />,
            },
            {
              id: 'venue',
              label: t('chapter.details.venue'),
              value: <Localized value={chapter.meeting.venue} />,
            },
            {
              id: 'address',
              label: t('chapter.details.address'),
              value: <Localized value={chapter.meeting.address} />,
            },
            {
              id: 'notes',
              label: t('chapter.details.notes'),
              value: chapter.meeting.notes ? <Localized value={chapter.meeting.notes} /> : null,
              hidden: !chapter.meeting.notes,
              wide: true,
            },
          ]}
        />
      </div>
    </SectionCard>
  );
}
