import { ChevronRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { SectionCard } from '@/components/common';
import { useMyOnboarding } from '@/data/hooks';
import { ShowTourAgain } from '@/features/tours/components/ShowTourAgain';
import { paths } from '@/lib/routes';

/** Links to the notification preferences and, where it applies, to the onboarding answers. */
export function ProfileLinksCard() {
  const { t } = useTranslation();
  const onboarding = useMyOnboarding();
  const status = onboarding.data;
  const applies =
    !!status &&
    (status.questions.interests !== null ||
      status.questions.helpOffers.length > 0 ||
      !!status.questions.availability);
  const answerCount = status
    ? status.answers.interests.length +
      status.answers.availability.length +
      status.answers.helpOffers.length
    : 0;

  return (
    <SectionCard id="onboarding" title={t('profile.links.title')} className="scroll-mt-24">
      <ul className="flex flex-col gap-2">
        <li>
          <LinkRow
            to={`${paths.notifications()}?tab=preferences`}
            title={t('profile.links.notifications')}
            description={t('profile.links.notificationsDescription')}
          />
        </li>
        {applies ? (
          <li>
            <LinkRow
              to={paths.onboarding()}
              title={t('profile.links.onboarding')}
              description={`${t('profile.links.onboardingDescription')} ${
                answerCount > 0
                  ? t('profile.links.onboardingSummary', { count: answerCount })
                  : t('profile.links.onboardingNone')
              }`}
            />
          </li>
        ) : null}
        <ShowTourAgain listItem />
      </ul>
    </SectionCard>
  );
}

function LinkRow({ to, title, description }: { to: string; title: string; description: string }) {
  return (
    <Link
      to={to}
      className="flex min-h-11 items-center justify-between gap-3 rounded-md border p-3 focus-ring hover:bg-accent"
    >
      <span className="flex min-w-0 flex-col">
        <span className="font-medium">{title}</span>
        <span className="text-sm text-muted-foreground">{description}</span>
      </span>
      <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0" />
    </Link>
  );
}
