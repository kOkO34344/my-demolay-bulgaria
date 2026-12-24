import { describe, expect, it } from 'vitest';

import { claimSendRequestSchema, claimSendResponseSchema } from './contracts/functions';

const REQUEST = '55555555-5555-4555-8555-555555555555';
const person = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;

/** M2d.9: the `claim-send` request and response (counts only, one to five named people). */
describe('claim-send contract', () => {
  it('accepts a wave, a wave with a filter, and named people without a wave', () => {
    expect(claimSendRequestSchema.safeParse({ wave: 1, requestId: REQUEST }).success).toBe(true);
    expect(
      claimSendRequestSchema.safeParse({
        wave: 2,
        reminder: true,
        chapterId: person(1),
        requestId: REQUEST,
      }).success,
    ).toBe(true);
    expect(
      claimSendRequestSchema.safeParse({ personIds: [person(1)], requestId: REQUEST }).success,
    ).toBe(true);
  });

  it('refuses six people, none, an unknown wave, no wave and no people, and any extra key', () => {
    const six = Array.from({ length: 6 }, (_, i) => person(i + 1));
    const refused = [
      { wave: 1, requestId: REQUEST, personIds: six },
      { wave: 1, requestId: REQUEST, personIds: [] },
      { wave: 0, requestId: REQUEST },
      { wave: 4, requestId: REQUEST },
      { requestId: REQUEST },
      { wave: 1 },
      { wave: 1, requestId: REQUEST, email: 'someone@example.org' },
      { wave: 1, requestId: REQUEST, link: 'https://example.org/x' },
    ];
    for (const body of refused) expect(claimSendRequestSchema.safeParse(body).success).toBe(false);
  });

  it('answers counts only', () => {
    const ok = { wave: 1, sent: 3, failed: 0, skipped: 1, delivery: 'email' };
    expect(claimSendResponseSchema.safeParse(ok).success).toBe(true);
    expect(claimSendResponseSchema.safeParse({ ...ok, links: ['x'] }).success).toBe(false);
    expect(claimSendResponseSchema.safeParse({ ...ok, token: 'x' }).success).toBe(false);
    expect(claimSendResponseSchema.safeParse({ ...ok, sent: -1 }).success).toBe(false);
  });
});
