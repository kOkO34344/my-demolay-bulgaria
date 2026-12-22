/**
 * The outbox on a running full stack: two real connections never claim the same row, `send-outbox`
 * sends in the member's language, and a digest member gets one message.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  fn,
  local,
  newestId,
  persona,
  query,
  resetLimits,
  running,
  sink,
  withDatabase,
} from '../../tools/functions-stack';

const mark = `outbox-${Date.now().toString(36)}`;
const params = (title: string) =>
  JSON.stringify({ title: { en: `${title} en`, bg: `${title} bg` } });

async function queue(user: string, title: string, mode: 'immediate' | 'digest' = 'immediate') {
  const rows = await query<{ id: string }>(
    `insert into public.email_outbox (user_id, category, key, params, mode)
     values ($1, 'announcements', 'messages.notifications.postPublished', $2::jsonb, $3) returning id`,
    [user, params(title), mode],
  );
  return rows[0]?.id ?? '';
}

const send = (body: Record<string, unknown>, key = local.CRON_SECRET ?? '') =>
  fn('send-outbox', { headers: { 'x-dm-cron-key': key }, body });

const stateOf = async (ids: string[]) =>
  (
    await query<{ state: string }>('select state from public.email_outbox where id = any($1)', [
      ids,
    ])
  ).map((row) => row.state);

/** Runs the worker until none of the rows is pending (other rows of the seed go first). */
async function drain(ids: string[]) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await resetLimits();
    expect((await send({ mode: 'immediate' })).status).toBe(200);
    if (!(await stateOf(ids)).includes('pending')) return;
  }
}

describe.skipIf(!running)('the outbox', () => {
  const made: string[] = [];

  beforeAll(async () => {
    await resetLimits();
    // The app's specs leave hundreds of rows behind that no worker has sent; this file's own rows
    // must not wait behind them and the day's cap.
    await query("delete from public.email_outbox where state = 'pending'");
  });
  afterAll(async () => {
    await query('delete from public.email_outbox where id = any($1)', [made]);
    await query('delete from public.notification_prefs where user_id = $1', [persona('u-s02').id]);
  });

  it('gives two concurrent claims disjoint rows (for update skip locked)', async () => {
    const mine: string[] = [];
    for (let i = 0; i < 10; i += 1)
      mine.push(await queue(persona('u-member').id, `${mark} lease ${i}`));
    made.push(...mine);
    await withDatabase(async (first) => {
      await withDatabase(async (second) => {
        const claim = 'select id from public.outbox_claim(5, $1)';
        await first.query('begin');
        await second.query('begin');
        try {
          const a = await first.query<{ id: string }>(claim, ['a']);
          // The first transaction still holds its row locks: the second must not wait or repeat.
          await second.query("set local statement_timeout = '5s'");
          const b = await second.query<{ id: string }>(claim, ['b']);
          const ids = a.rows.map((row) => row.id);
          expect(ids.length).toBe(5);
          expect(b.rows.length).toBeGreaterThan(0);
          expect(b.rows.filter((row) => ids.includes(row.id))).toEqual([]);
        } finally {
          await first.query('rollback');
          await second.query('rollback');
        }
      });
    });
    await query('delete from public.email_outbox where id = any($1)', [mine]);
  });

  it("sends each member's message in their language, with either key", async () => {
    const member = persona('u-member').email;
    const parent = persona('u-parent').email;
    const before = { member: await newestId(member), parent: await newestId(parent) };
    const ids = [
      await queue(persona('u-member').id, `${mark} bg`),
      await queue(persona('u-parent').id, `${mark} en`),
    ];
    made.push(...ids);
    expect((await send({ mode: 'immediate', limit: 1 }, local.SCHEDULER_KEY)).status).toBe(200);
    await drain(ids);
    expect(await stateOf(ids)).toEqual(['sent', 'sent']);
    const toMember = (await sink(member)).filter((m) => m.id > before.member);
    const toParent = (await sink(parent)).filter((m) => m.id > before.parent);
    expect(toMember.some((m) => m.text.includes(`${mark} bg bg`))).toBe(true);
    expect(toMember.some((m) => m.text.includes(`${mark} bg en`))).toBe(false);
    expect(toParent.some((m) => m.text.includes(`${mark} en en`))).toBe(true);
  });

  it('sends a digest member one message for several notifications', async () => {
    const user = persona('u-s02');
    await query(
      `insert into public.notification_prefs (user_id, digest) values ($1, 'daily')
       on conflict (user_id) do update set digest = 'daily'`,
      [user.id],
    );
    const before = await newestId(user.email);
    const ids = [
      await queue(user.id, `${mark} digest one`, 'digest'),
      await queue(user.id, `${mark} digest two`, 'digest'),
    ];
    made.push(...ids);
    await resetLimits();
    const answer = await send({ mode: 'digest', period: 'daily' });
    expect(answer.status).toBe(200);
    expect(await stateOf(ids)).toEqual(['sent', 'sent']);
    const messages = (await sink(user.email)).filter((m) => m.id > before);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.text).toContain(`${mark} digest one`);
    expect(messages[0]?.text).toContain(`${mark} digest two`);
  });
});
