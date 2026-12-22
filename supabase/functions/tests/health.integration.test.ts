/** `health` and `dev-sink` on a running full stack: who learns what, and the client address tag. */
import { describe, expect, it } from 'vitest';

import { fn, local, running } from '../../tools/functions-stack';

const cron = { 'x-dm-cron-key': local.CRON_SECRET ?? '' };

describe.skipIf(!running)('health and the sink viewer', () => {
  it('answers only ok without the cron key, and the scheduler key is not the cron key', async () => {
    for (const headers of [undefined, { 'x-dm-cron-key': local.SCHEDULER_KEY ?? '' }]) {
      const answer = await fn('health', { headers });
      expect(answer.status).toBe(200);
      expect(answer.body).toEqual({ ok: true });
    }
  });

  it('tells the cron key the environment, the providers and a client tag no header changes', async () => {
    const first = await fn('health', { headers: cron });
    expect(first.body).toMatchObject({
      ok: true,
      env: 'local',
      providers: { email: 'sink', sms: 'sink' },
    });
    expect(first.body.clientIpTag).toEqual(expect.any(String));
    const forged = await fn('health', {
      headers: { ...cron, 'x-forwarded-for': '198.51.100.7', 'x-real-ip': '198.51.100.8' },
    });
    expect(forged.body.clientIpTag).toBe(first.body.clientIpTag);
  });

  it('shows the sink only with the sink token', async () => {
    for (const headers of [undefined, cron, { 'x-dm-sink-token': 'wrong' }]) {
      expect((await fn('dev-sink?limit=1', { headers })).status).toBe(401);
    }
    const answer = await fn('dev-sink?limit=1', {
      headers: { 'x-dm-sink-token': local.SINK_VIEW_TOKEN ?? '' },
    });
    expect(answer.status).toBe(200);
  });
});
