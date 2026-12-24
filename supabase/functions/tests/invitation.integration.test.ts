/**
 * `invitation-email` on a running full stack: the inviter's call mails the invitation's address a
 * link built from the configured origin; a foreign token, a link in the body or another person mails
 * nothing.
 */
import { randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import {
  appOrigins,
  applicant,
  CHAPTER_1,
  fn,
  resetLimits,
  rpc,
  running,
  sink,
  tokenOf,
} from '../../tools/functions-stack';

describe.skipIf(!running)('invitation-email on a full stack', () => {
  let officer: string;

  beforeAll(async () => {
    await resetLimits();
    officer = await tokenOf('u-officer');
  });

  async function invite() {
    const person = applicant('Invited');
    const created = await rpc<{ id: string; token: string }>(
      'invitation_create',
      {
        p: {
          email: person.email,
          firstName: person.firstName,
          lastName: person.lastName,
          memberType: 'active',
          chapterId: CHAPTER_1,
          demId: person.demId,
          childDemId: null,
        },
        p_request_id: randomUUID(),
      },
      officer,
    );
    return { person, created };
  }

  const send = (token: string | undefined, body: unknown) =>
    fn('invitation-email', { token, body });

  it('mails the invitation address a link built from the first origin', async () => {
    const { person, created } = await invite();
    const answer = await send(officer, { invitationId: created.id, token: created.token });
    expect(answer.body).toEqual({ queued: true });
    const [mail] = await sink(person.email);
    expect(mail?.text).toContain(`${appOrigins[0]}/invite/${created.token}`);

    // A replay answers the same and mails nothing more.
    const again = await send(officer, { invitationId: created.id, token: created.token });
    expect(again.body).toEqual({ queued: true });
    expect(await sink(person.email)).toHaveLength(1);
  });

  it('mails nothing for a foreign token, a link, a stranger or no session', async () => {
    const { person, created } = await invite();
    const body = { invitationId: created.id, token: created.token };
    const member = await tokenOf('u-member');
    expect((await send(officer, { ...body, token: 'f'.repeat(32) })).status).toBe(403);
    expect((await send(officer, { ...body, link: 'https://evil.example.org' })).status).toBe(422);
    expect((await send(member, body)).status).toBe(403);
    expect((await send(undefined, body)).status).toBe(401);
    expect(await sink(person.email)).toEqual([]);
  });
});
