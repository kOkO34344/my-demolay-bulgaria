import { describe, expect, it } from 'vitest';

import { acceptNextTarget } from './acceptNext';
import { isConsentExempt } from './consentGate';

describe('acceptNextTarget', () => {
  it('follows an in-app path, with its query and hash', () => {
    expect(acceptNextTarget('/events')).toBe('/events');
    expect(acceptNextTarget('/events?when=past')).toBe('/events?when=past');
    expect(acceptNextTarget('/profile#consents')).toBe('/profile#consents');
  });

  it('rejects an absolute URL, a protocol-relative one, a script and a backslash trick', () => {
    for (const bad of [
      'https://elsewhere',
      'http://elsewhere/x',
      '//elsewhere',
      '//elsewhere/x',
      'javascript:alert(1)',
      '/\\elsewhere',
      '\\\\elsewhere',
      'events',
      '',
    ]) {
      expect(acceptNextTarget(bad), bad).toBe('/');
    }
    expect(acceptNextTarget(null)).toBe('/');
  });

  it('never points back at the accept page or at login', () => {
    expect(acceptNextTarget('/accept-terms')).toBe('/');
    expect(acceptNextTarget('/accept-terms?next=%2Fevents')).toBe('/');
    expect(acceptNextTarget('/login')).toBe('/');
  });
});

describe('isConsentExempt', () => {
  it('opens only the accept page, the legal pages and the helpdesk', () => {
    for (const open of ['/accept-terms', '/legal', '/legal/terms', '/helpdesk']) {
      expect(isConsentExempt(open), open).toBe(true);
    }
    for (const blocked of ['/', '/events', '/profile', '/helpdesk/queue', '/legalese', '/admin']) {
      expect(isConsentExempt(blocked), blocked).toBe(false);
    }
  });
});
