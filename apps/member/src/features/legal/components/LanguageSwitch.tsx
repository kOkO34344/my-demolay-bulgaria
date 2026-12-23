import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import type { Locale } from '@/i18n/config';

import { LEGAL_LANGS } from '../legalContent';

export interface LanguageSwitchProps {
  lang: Locale;
  onChange: (lang: Locale) => void;
  className?: string;
}

/** A real control: two toggle buttons, each named in its own language. */
export function LanguageSwitch({ lang, onChange, className }: LanguageSwitchProps) {
  const { t } = useTranslation();
  return (
    <div
      role="group"
      aria-label={t('legal.language.label')}
      className={cn('flex gap-2', className)}
    >
      {LEGAL_LANGS.map((code) => (
        <button
          key={code}
          type="button"
          lang={code}
          aria-pressed={lang === code}
          onClick={() => {
            if (code !== lang) onChange(code);
          }}
          className={cn(
            'inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-4 text-sm font-medium',
            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            lang === code ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-muted',
          )}
        >
          {t(`legal.language.${code}`, { lng: code })}
        </button>
      ))}
    </div>
  );
}
