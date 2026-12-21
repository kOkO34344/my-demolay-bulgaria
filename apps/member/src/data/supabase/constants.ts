/**
 * Constants of the Supabase adapter that the app and the Node e2e harness share
 * (apps/member/e2e-db/support imports this file, so it must stay free of browser-only imports).
 */

/** The storage key under which supabase-js keeps the session (localStorage or sessionStorage). */
export const AUTH_STORAGE_KEY = 'mdb-auth';
