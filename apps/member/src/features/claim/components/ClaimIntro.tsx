import { useTranslation } from 'react-i18next';

import { KeyValueList } from '@/components/common/KeyValueList';
import type { InvitationPreview } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';

/**
 * What the claim link shows before anything is typed: the first name, the chapter and the member
 * type, then in plain words what is still missing and, for a minor, what happens next. It never
 * shows a birth date, a phone number or an address (the preview does not carry them).
 */
export function ClaimIntro({
  preview,
  minor,
}: {
  preview: InvitationPreview;
  /** The person is under 18 (by the record, or by the birth date typed so far). */
  minor: boolean;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const missing = [
    preview.needsBirthDate ? t('claim.intro.missingBirthDate') : null,
    preview.requiresParentEmail && !preview.needsBirthDate
      ? t('claim.intro.missingParentEmail')
      : null,
  ].filter((line): line is string => line !== null);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-lg">
        {preview.firstName
          ? t('claim.intro.greeting', { name: preview.firstName })
          : t('claim.intro.greetingNoName')}
      </p>
      <KeyValueList
        layout="rows"
        className="rounded-lg border bg-card p-4"
        items={[
          {
            id: 'chapter',
            label: t('signup.fields.chapter'),
            value: text(preview.chapterName),
          },
          {
            id: 'type',
            label: t('signup.fields.memberType'),
            value: t(labelKeys.memberType(preview.memberType)),
          },
        ]}
      />
      <p className="text-sm text-muted-foreground">{t('claim.intro.alreadyOnFile')}</p>
      {missing.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">{t('claim.intro.missingTitle')}</p>
          <ul className="list-disc pl-5 text-sm text-muted-foreground">
            {missing.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {minor ? (
        <p className="rounded-lg border-l-4 border-l-primary bg-card p-3 text-sm">
          {t('claim.intro.minorExplanation')}
        </p>
      ) : null}
    </div>
  );
}
