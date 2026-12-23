import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { env } from '@/lib/env';

/** The part of Cloudflare's script this widget uses. */
interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      language: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptLoad: Promise<TurnstileApi> | null = null;

/** Loads Cloudflare's script once, on first use (the CSP allows challenges.cloudflare.com). */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptLoad ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile'));
    script.onerror = () => {
      scriptLoad = null;
      reject(new Error('turnstile'));
    };
    document.head.appendChild(script);
  });
  return scriptLoad;
}

interface HumanCheckProps {
  /** The token when the visitor passed, null while it is not valid (expired, failed, spent). */
  onToken: (token: string | null) => void;
  /** A token works once: raise this number after every use to get a new check. */
  resetSignal: number;
}

/**
 * The Cloudflare Turnstile widget of sign-up. Renders nothing without a site key (local stacks,
 * staging without keys). The server verifies the token; this only collects it.
 */
export function HumanCheck({ onToken, resetSignal }: HumanCheckProps) {
  const { t, i18n } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);
  const siteKey = env.turnstileSiteKey;
  const language = i18n.language.startsWith('bg') ? 'bg' : 'en';

  useEffect(() => {
    if (!siteKey || !container.current) return;
    let cancelled = false;
    const element = container.current;
    // A new widget starts without a token (an earlier one may be spent or expired).
    onTokenRef.current(null);
    loadTurnstile()
      .then((api) => {
        if (cancelled) return;
        widgetId.current = api.render(element, {
          sitekey: siteKey,
          language,
          callback: (token) => onTokenRef.current(token),
          'expired-callback': () => onTokenRef.current(null),
          'error-callback': () => onTokenRef.current(null),
        });
      })
      .catch(() => onTokenRef.current(null));
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [siteKey, language]);

  useEffect(() => {
    if (resetSignal === 0) return;
    onTokenRef.current(null);
    if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
  }, [resetSignal]);

  if (!siteKey) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">{t('signup.humanCheck.hint')}</p>
      <div ref={container} role="group" aria-label={t('signup.humanCheck.label')} />
    </div>
  );
}
