import { ExternalLinkIcon, MailIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { PageHeader } from '@/components/common/PageHeader';
import { PageStack, Section } from '@/components/common/Section';
import { Button } from '@/components/ui/button';
import { useEuropeCoordinatorEmail } from '@/data/hooks';
import { useFormatters } from '@/i18n/hooks';

import { EuropeMap } from '../components/EuropeMap';
import { GroupPatterns, GroupSwatch } from '../components/GroupPatterns';
import { FIND_A_JURISDICTION_URL, JURISDICTIONS, JURISDICTIONS_CHECKED_ON } from '../jurisdictions';

const PATTERNS = 'abroad-pattern';

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-1.5 font-medium text-primary underline underline-offset-4 focus-ring"
    >
      {children}
      <ExternalLinkIcon aria-hidden="true" className="size-4 shrink-0" />
      <span className="sr-only"> {t('common.a11y.opensInNewTab')}</span>
    </a>
  );
}

/**
 * "DeMolay around the world" (M2g.6): the jurisdictions in Europe as a map and a list, links to
 * DeMolay International's directory, and a contact button for the DeMolay Europe coordinator
 * (hidden while the setting is empty). Static links only; nothing is stored.
 */
export default function AbroadPage() {
  const { t } = useTranslation();
  const { date } = useFormatters();
  const coordinator = useEuropeCoordinatorEmail();
  const email = coordinator.data ?? null;

  return (
    <>
      <PageHeader title={t('abroad.title')} description={t('abroad.description')} />
      <PageStack>
        <GroupPatterns prefix={PATTERNS} />
        <p className="max-w-prose">{t('abroad.intro')}</p>

        <Section title={t('abroad.map.title')}>
          <EuropeMap patternPrefix={PATTERNS} />
        </Section>

        <Section title={t('abroad.list.title')}>
          <ul className="divide-y overflow-hidden rounded-lg border bg-card">
            {JURISDICTIONS.map((jurisdiction) => (
              <li
                key={jurisdiction.code}
                className="flex flex-col gap-1 px-4 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <ExternalLink href={jurisdiction.url}>
                  <span lang="en">{jurisdiction.name}</span>
                </ExternalLink>
                <span className="flex items-center gap-2 text-sm text-muted-foreground">
                  <GroupSwatch prefix={PATTERNS} group={jurisdiction.group} />
                  {t(`abroad.groups.${jurisdiction.group}`)}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-col gap-1 sm:flex-row sm:gap-6">
            <ExternalLink href={FIND_A_JURISDICTION_URL}>{t('abroad.list.seeMap')}</ExternalLink>
            <ExternalLink href={FIND_A_JURISDICTION_URL}>
              {t('abroad.list.allJurisdictions')}
            </ExternalLink>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {t('abroad.list.checked', { date: date(JURISDICTIONS_CHECKED_ON, 'long') })}
          </p>
        </Section>

        {email ? (
          <Section title={t('abroad.contact.title')} description={t('abroad.contact.description')}>
            <Button
              asChild
              size="lg"
              className="h-auto min-h-11 w-full py-2 whitespace-normal sm:w-auto sm:self-start"
            >
              <a href={`mailto:${email}`}>
                <MailIcon aria-hidden="true" />
                {t('abroad.contact.button')}
              </a>
            </Button>
          </Section>
        ) : null}
      </PageStack>
    </>
  );
}
