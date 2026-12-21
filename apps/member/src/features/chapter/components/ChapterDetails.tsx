import { useTranslation } from 'react-i18next';

import { InfoNotice } from '@/components/common/InfoNotice';
import { KeyValueList } from '@/components/common/KeyValueList';
import { SectionCard } from '@/components/common/Section';
import { DateTime } from '@/components/common/DateDisplay';
import type { ChapterDetail, LocalizedText } from '@/domain';
import { TranslationFallbackNote } from '@/components/common/PlainTextBody';
import { isEmptyTranslation, useLocalized } from '@/i18n/public';

const other = (lang: 'en' | 'bg'): 'en' | 'bg' => (lang === 'en' ? 'bg' : 'en');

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
  const { lang } = useLocalized();
  // Null for readers without `chapter.read`: the meeting block is then replaced by a short note.
  const meeting = chapter.meeting;
  const fields = [
    chapter.description,
    chapter.city,
    meeting?.schedule,
    meeting?.venue,
    meeting?.address,
    meeting?.notes,
  ];
  // One note per section when any shown field is only available in the other language.
  const fallbackShown = fields.some(
    (value) => value && isEmptyTranslation(value[lang]) && !isEmptyTranslation(value[other(lang)]),
  );
  return (
    <SectionCard title={t('chapter.details.title')}>
      <div className="flex flex-col gap-4">
        {chapter.isFictional ? (
          <InfoNotice tone="demo">{t('chapter.details.fictional')}</InfoNotice>
        ) : null}
        {fallbackShown ? <TranslationFallbackNote shownLang={other(lang)} /> : null}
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
              value: <Localized value={meeting?.schedule} />,
              hidden: !meeting,
            },
            {
              id: 'venue',
              label: t('chapter.details.venue'),
              value: <Localized value={meeting?.venue} />,
              hidden: !meeting,
            },
            {
              id: 'address',
              label: t('chapter.details.address'),
              value: <Localized value={meeting?.address} />,
              hidden: !meeting,
            },
            {
              id: 'notes',
              label: t('chapter.details.notes'),
              value: meeting?.notes ? <Localized value={meeting.notes} /> : null,
              hidden: !meeting?.notes,
              wide: true,
            },
          ]}
        />
        {meeting ? null : (
          <p className="text-sm text-muted-foreground">{t('chapter.details.meetingHidden')}</p>
        )}
      </div>
    </SectionCard>
  );
}
