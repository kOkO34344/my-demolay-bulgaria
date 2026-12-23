#!/usr/bin/env node
// Prints the newest messages the staging project did not really send, so a code can be read while no
// provider exists.
//   npm run staging:inbox -- <address or phone> [--limit <n>]
import {
  ROOT,
  StagingError,
  assertStagingProject,
  consoleIo,
  loadStagingEnv,
  need,
  runAsScript,
} from './lib/staging.mjs';

const USAGE = 'usage: npm run staging:inbox -- <address or phone> [--limit <n>]';

export async function main(argv, deps = {}) {
  const { root = ROOT, env = process.env, io = consoleIo } = deps;
  const args = [...argv];
  let limit = 5;
  const at = args.indexOf('--limit');
  if (at >= 0) {
    limit = Number(args[at + 1]);
    args.splice(at, 2);
  }
  if (args.length !== 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new StagingError(USAGE);
  }
  const values = loadStagingEnv({ root, env });
  const ref = assertStagingProject(values, { root, requireLink: false });
  need(values, 'SINK_VIEW_TOKEN');

  const url = new URL(`https://${ref}.supabase.co/functions/v1/dev-sink`);
  url.searchParams.set('to', args[0]);
  url.searchParams.set('limit', String(limit));
  const response = await (deps.fetch ?? fetch)(url, {
    headers: { 'x-dm-sink-token': values.SINK_VIEW_TOKEN },
  });
  if (!response.ok) {
    throw new StagingError(
      `The inbox answered HTTP ${response.status} (check SINK_VIEW_TOKEN and that the functions are deployed).`,
    );
  }
  const { items } = await response.json();
  if (items.length === 0) io.out('No messages for this recipient.');
  for (const item of items) {
    io.out(`--- ${item.createdAt} ${item.channel} to ${item.to}`);
    if (item.subject) io.out(item.subject);
    io.out(item.text);
  }
  return 0;
}

runAsScript(import.meta.url, main);
