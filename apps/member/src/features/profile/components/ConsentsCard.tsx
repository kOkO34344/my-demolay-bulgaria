import { useTranslation } from 'react-i18next';

import { DateTime, SectionCard } from '@/components/common';
import { CONSENT_KINDS, type CurrentMember } from '@/domain';

/** Read-only: only the consents that exist are listed. Withdrawing goes through the chapter secretary. */
export function ConsentsCard({ member }: { member: CurrentMember }) {
  const { t } = useTranslation();
  const records = CONSENT_KINDS.flatMap((kind) =>
    member.private.consents.filter((c) => c.kind === kind),
  );
  return (
    <SectionCard
      id="consents"
      title={t('profile.consents.title')}
      description={t('profile.consents.description')}
      className="scroll-mt-24"
    >
      {records.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('profile.consents.empty')}</p>
      ) : (
        <ul aria-label={t('profile.consents.listLabel')} className="divide-y text-sm">
          {records.map((record) => (
            <li
              key={`${record.kind}-${record.version}`}
              className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0"
            >
              <span className="font-medium">{t(`profile.consents.kinds.${record.kind}`)}</span>
              <span className="text-muted-foreground">
                {t('profile.consents.version', { version: record.version })}
                {' · '}
                {t('profile.consents.acceptedOn')}{' '}
                <DateTime value={record.acceptedAt} format="date" />
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-sm text-muted-foreground">{t('profile.consents.withdraw')}</p>
    </SectionCard>
  );
}
