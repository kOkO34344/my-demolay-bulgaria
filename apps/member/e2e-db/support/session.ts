import type { Page } from '@playwright/test';
import { AUTH_STORAGE_KEY } from '../../src/data/supabase/constants';
import { personaSession, personaClient } from '../../src/test/stack/client';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Signs the persona in by password in Node, then writes the supabase-js session into the page's storage under
 * AUTH_STORAGE_KEY before any script runs, so the spec starts signed in without the form.
 * `remember` (default true) picks localStorage; false picks sessionStorage.
 */
export async function signInAs(
  page: Page,
  key: string,
  { remember = true }: { remember?: boolean } = {},
): Promise<void> {
  const { client } = await personaSession(key);
  const { data } = await client.auth.getSession();
  if (!data.session) throw new Error(`no session for ${key}`);
  const payload = JSON.stringify(data.session);
  await page.addInitScript(
    ({ storageKey, value, area }) => {
      if (!/^https?:$/.test(window.location.protocol)) return;
      try {
        window[area].setItem(storageKey, value);
      } catch {
        /* storage unavailable on this origin */
      }
    },
    {
      storageKey: AUTH_STORAGE_KEY,
      value: payload,
      area: remember ? ('localStorage' as const) : ('sessionStorage' as const),
    },
  );
}

/** A supabase-js client signed in as the persona, for setup and assertions through the API. */
export function apiAs(key: string): Promise<SupabaseClient> {
  return personaClient(key);
}
