/** Fakes for the Deno tests of the jobs: the database, Storage, GoTrue admin and the email provider. */
import { createLogger } from '../../_shared/core/log.ts';
import type { EmailMessage, EmailResult } from '../../_shared/core/providers/types.ts';
import type { PostgrestLike } from '../../_shared/core/errors.ts';
import type { JobConfig, JobContext } from './types.ts';

export const NOW = Date.parse('2026-12-22T02:30:00Z');

type Answer = (args: Record<string, unknown>) => unknown;

export interface FakeOptions {
  /** By RPC name. A function that throws becomes a database error. */
  rpc?: Record<string, Answer>;
  /** True: this removal fails. */
  removeFails?: (bucket: string, paths: string[]) => boolean;
  deleteUser?: (id: string) => { status?: number } | null;
  send?: (message: EmailMessage) => EmailResult;
  config?: Partial<JobConfig>;
}

export function fakes(options: FakeOptions = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const removed: { bucket: string; paths: string[] }[] = [];
  const deleted: string[] = [];
  const sent: EmailMessage[] = [];
  const lines: string[] = [];
  const hits = new Map<string, number>();

  const counter: Answer = ({ p_kind, p_subject, p_max }) => {
    const key = `${p_kind}:${p_subject}`;
    const current = hits.get(key) ?? 0;
    const allowed = current < (p_max as number);
    if (allowed) hits.set(key, current + 1);
    return { allowed, hits: current, max: p_max, resetsAt: '2026-12-23T00:00:00.000Z' };
  };
  const answers: Record<string, Answer> = {
    service_counter_take: counter,
    job_run_record: () => null,
    audit_checkpoint_mark: () => null,
    ...options.rpc,
  };

  const context: JobContext = {
    database: {
      rpc(name, args) {
        calls.push({ name, args });
        const answer = answers[name];
        if (!answer) throw new Error(`unexpected rpc ${name}`);
        try {
          return Promise.resolve({ data: answer(args), error: null });
        } catch {
          const error: PostgrestLike = { code: 'XX000', message: 'boom' };
          return Promise.resolve({ data: null, error });
        }
      },
      storage: {
        from: (bucket) => ({
          remove(paths) {
            if (options.removeFails?.(bucket, paths)) {
              return Promise.resolve({ error: { message: 'storage down' } });
            }
            removed.push({ bucket, paths });
            return Promise.resolve({ error: null });
          },
        }),
      },
      auth: {
        admin: {
          deleteUser(id) {
            const error = options.deleteUser?.(id) ?? null;
            if (!error) deleted.push(id);
            return Promise.resolve({ error });
          },
        },
      },
    },
    emailProvider: {
      send(message) {
        const result = options.send?.(message) ?? { ok: true as const };
        if (result.ok) sent.push(message);
        return Promise.resolve(result);
      },
    },
    config: {
      ALERT_EMAIL_TO: ['alerts@example.org'],
      AUDIT_CHECKPOINT_EMAIL_TO: ['checkpoint@example.org'],
      EMAIL_DAILY_MAX: 90,
      CODE_HMAC_PEPPER: 'test-pepper',
      ...options.config,
    },
    log: createLogger({ fn: 'scheduled' }, (line) => lines.push(line)),
    now: () => NOW,
  };
  const called = (name: string) => calls.filter((call) => call.name === name);
  return { context, calls, called, removed, deleted, sent, lines };
}

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Counts and flags only: no address and no phone number. */
export function hasNoPersonalData(summary: unknown): boolean {
  return !/@|\+359/.test(JSON.stringify(summary));
}
