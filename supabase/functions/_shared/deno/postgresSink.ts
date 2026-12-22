/**
 * The sink table `tests.sink_messages`, over a direct Postgres connection (no API role may read it).
 * It exists only where seeds run, so in production every call throws.
 */
import postgres from 'postgres';

import type { SinkEntry, SinkItem, SinkQuery, SinkStore } from '../core/providers/types.ts';

/** The part of a `postgres` connection this file uses. */
export interface SqlClient {
  unsafe(query: string, params?: unknown[]): PromiseLike<Record<string, unknown>[]>;
  end(): Promise<void>;
}

export type Connect = (url: string) => SqlClient;

const connectPostgres: Connect = (url) =>
  // One short-lived connection per call; `prepare: false` also works through a pooler.
  postgres(url, { prepare: false, max: 1, idle_timeout: 5 }) as unknown as SqlClient;

export function postgresSink(
  url: string | undefined = Deno.env.get('SUPABASE_DB_URL'),
  connect: Connect = connectPostgres,
): SinkStore {
  async function run(query: string, params: unknown[]): Promise<Record<string, unknown>[]> {
    if (!url) throw new Error('SUPABASE_DB_URL is not set');
    const sql = connect(url);
    try {
      const [table] = await sql.unsafe(
        `select to_regclass('tests.sink_messages') is not null as present`,
      );
      if (table?.present !== true) throw new Error('tests.sink_messages does not exist');
      return await sql.unsafe(query, params);
    } finally {
      await sql.end();
    }
  }

  return {
    async put(entry: SinkEntry) {
      const [row] = await run(
        `insert into tests.sink_messages (channel, recipient, subject, body, meta)
         values ($1, $2, $3, $4, $5::text::jsonb) returning id`,
        [entry.channel, entry.to, entry.subject, entry.text, JSON.stringify(entry.meta)],
      );
      return { id: Number(row?.id) };
    },

    async list(query: SinkQuery): Promise<SinkItem[]> {
      const rows = await run(
        `select id, created_at, channel, recipient, subject, body, meta
           from tests.sink_messages
          where ($1::text is null or recipient = $1)
            and ($2::text is null or created_at >= $2::timestamptz)
          order by id desc
          limit $3`,
        [query.to ?? null, query.since ?? null, query.limit],
      );
      return rows.map((row) => ({
        id: Number(row.id),
        createdAt: new Date(row.created_at as string | Date).toISOString(),
        channel: row.channel as SinkItem['channel'],
        to: String(row.recipient),
        subject: (row.subject as string | null) ?? null,
        text: String(row.body),
        meta: (row.meta as Record<string, unknown>) ?? {},
      }));
    },
  };
}
