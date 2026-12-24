import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { InfoNotice } from '@/components/common/InfoNotice';
import { Button } from '@/components/ui/button';
import type { WaveSendResult } from '@/domain/types/people';

export interface SendResultProps {
  result: WaveSendResult;
  onDismiss: () => void;
}

/**
 * What a send did: counts, and why people were skipped. The simulated links appear only in demo
 * mode (`delivery: 'simulated'`); the real adapter's result has no link or token at all.
 */
export function SendResult({ result, onDismiss }: SendResultProps) {
  const { t } = useTranslation();
  const links = result.delivery === 'simulated' ? (result.links ?? []) : [];

  return (
    <section
      aria-labelledby="wave-result-heading"
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
      data-wave-result={result.wave}
    >
      <h3 id="wave-result-heading" className="text-base font-semibold">
        {t('adminWaves.result.heading', { wave: result.wave })}
      </h3>
      <div role="status" className="flex flex-col gap-1 text-sm">
        <p data-count="sent">{t('adminWaves.result.sent', { count: result.sent })}</p>
        <p data-count="skipped">{t('adminWaves.result.skipped', { count: result.skipped })}</p>
        {result.skipped > 0 ? (
          <p className="text-muted-foreground">{t('adminWaves.result.why')}</p>
        ) : null}
      </div>
      {links.length > 0 ? (
        <InfoNotice tone="demo" title={t('adminWaves.result.demoHeading')}>
          <p>{t('adminWaves.result.demoHelp')}</p>
          <ul className="mt-2 flex flex-col gap-1">
            {links.map((link, index) => (
              <li key={link.invitationId}>
                <Link
                  to={link.link}
                  className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                >
                  {t('adminWaves.result.demoLink', { number: index + 1 })}
                </Link>
              </li>
            ))}
          </ul>
        </InfoNotice>
      ) : null}
      <div>
        <Button type="button" variant="outline" className="min-h-11" onClick={onDismiss}>
          {t('adminWaves.result.dismiss')}
        </Button>
      </div>
    </section>
  );
}
