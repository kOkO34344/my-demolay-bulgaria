import type { BrowserContext, Route } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

import { adminClient } from '../../../src/test/stack/client';
import { stackEnv } from '../../../src/test/stack/env';

/**
 * Test-side stand-in for the `resource-download` edge function (the local stack runs no edge
 * runtime; M4b replaces this with the real function, which also watermarks the bytes).
 *
 * It answers the contract of `supabase/contracts/functions.ts`: it reads the `Authorization` bearer of
 * the browser request, calls `request_resource_download` with that bearer and the anon key (so SQL
 * authorizes the reader, counts the download and logs a ritual read), signs a 60 second URL for the
 * returned object with the service client (Node only) and answers `watermarkedFor` with the reader's
 * display name when the file is a ritual.
 *
 * `mode: 'notDeployed'` answers 404 like a gateway without the function.
 */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers':
    'authorization, x-client-info, apikey, content-type, x-request-id, x-supabase-api-version',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-max-age': '600',
};

export interface ResourceDownloadFakeOptions {
  mode?: 'ok' | 'notDeployed';
}

interface DownloadRow {
  resourceId: string;
  bucket: string;
  path: string;
  fileName: string;
  contentType: string;
  fileSize: number;
  watermark: boolean;
  reader: { displayName: { en: string; bg: string } };
  requestedAt: string;
}

const STATUS_BY_CODE: Readonly<Record<string, number>> = {
  PT401: 401,
  PT403: 403,
  PT404: 404,
  PT409: 409,
  PT422: 422,
};

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Counts the calls the fake answered (for assertions that a missing function was never reached). */
export async function installResourceDownloadFake(
  context: BrowserContext,
  { mode = 'ok' }: ResourceDownloadFakeOptions = {},
): Promise<{ calls: () => number }> {
  let calls = 0;
  await context.route('**/functions/v1/resource-download', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS });
      return;
    }
    calls += 1;
    if (mode === 'notDeployed') {
      await json(route, 404, { message: 'Requested function was not found' });
      return;
    }
    const authorization = request.headers().authorization;
    const body = JSON.parse(request.postData() ?? 'null') as { resourceId?: string } | null;
    if (!authorization || !body?.resourceId) {
      await json(route, 401, { error: { status: 401, key: 'common.errors.sessionExpired' } });
      return;
    }
    const env = stackEnv();
    const caller = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const answer = await caller.rpc('request_resource_download', { p_id: body.resourceId });
    const error = answer.error;
    if (error) {
      const status = STATUS_BY_CODE[error.code] ?? 500;
      await json(route, status, { error: { status, key: error.message } });
      return;
    }
    const row = answer.data as DownloadRow;
    const signed = await adminClient()
      .storage.from(row.bucket)
      .createSignedUrl(row.path, 60, { download: row.fileName });
    if (signed.error || !signed.data.signedUrl) {
      await json(route, 500, { error: { status: 500, key: 'common.errors.generic' } });
      return;
    }
    await json(route, 200, {
      url: signed.data.signedUrl,
      fileName: row.fileName,
      contentType: row.contentType,
      fileSize: row.fileSize,
      requestedAt: row.requestedAt,
      watermarkedFor: row.watermark ? row.reader.displayName : null,
    });
  });
  return { calls: () => calls };
}
