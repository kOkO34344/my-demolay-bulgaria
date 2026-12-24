import '@testing-library/jest-dom/vitest';

import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

import { setMockConsentVersions } from '@/data/mock/services/consents';
import { db, setMockLatency } from '@/data/store';
import { i18n } from '@/i18n';
import { resetClock } from '@/lib/clock';

import { installPolyfills, mediaState } from './polyfills';

installPolyfills();

// The default wait of one second is too short on a slow CI runner (the same suite takes 190 to 310 s there).
// A test that passes is not slower; only a failing wait takes longer to report.
configure({ asyncUtilTimeout: 4000 });

beforeEach(() => {
  setMockLatency({ min: 0, max: 0 });
});

afterEach(async () => {
  cleanup();
  window.sessionStorage.clear();
  window.localStorage.clear();
  // Forget the in-memory database; the next access re-seeds (storage was cleared).
  db.unload();
  setMockConsentVersions(null);
  resetClock();
  mediaState.prefersDark = false;
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
  if (i18n.language !== 'en') await i18n.changeLanguage('en');
});
