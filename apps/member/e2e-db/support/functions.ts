import type { BrowserContext, Route } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient } from '../../src/test/stack/client';

export interface FunctionFakeResult {
  status?: number;
  body: unknown;
}

export type FunctionFakeHandler = (body: unknown, admin: SupabaseClient) => unknown;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers':
    'authorization, x-client-info, apikey, content-type, x-request-id, x-supabase-api-version',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-max-age': '600',
};

function parseBody(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function isResult(value: unknown): value is FunctionFakeResult {
  return typeof value === 'object' && value !== null && 'body' in value;
}

/**
 * Stands in for an edge function (the local stack runs no edge runtime): routes `**\/functions/v1/<name>`, answers the
 * CORS preflight, parses the JSON body and calls the handler with the service-role admin client (Node only).
 */
export async function installFunctionFake(
  context: BrowserContext,
  name: string,
  handler: FunctionFakeHandler,
): Promise<void> {
  await context.route(`**/functions/v1/${name}`, async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS });
      return;
    }
    const result = await handler(parseBody(request.postData()), adminClient());
    const { status, body } = isResult(result) ? result : { status: 200, body: result };
    await route.fulfill({
      status: status ?? 200,
      headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify(body ?? null),
    });
  });
}
