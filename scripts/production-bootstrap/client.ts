import { createClient } from '@supabase/supabase-js';

/**
 * An error that ends the script. `details` hold codes and names of fields, never a value from a file or the
 * database. `dbCode` is the database error code (for example `PT409`) when the database refused a call.
 */
export class BootstrapAbort extends Error {
  readonly details: string[];
  readonly dbCode: string | undefined;
  constructor(message: string, details: string[] = [], dbCode?: string) {
    super(message);
    this.name = 'BootstrapAbort';
    this.details = details;
    this.dbCode = dbCode;
  }
}

/** `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` come from the environment only and are never printed. */
export interface ServiceEnv {
  url: string;
  key: string;
}

export function readServiceEnv(env: Record<string, string | undefined>): ServiceEnv {
  const url = env.SUPABASE_URL?.trim() ?? '';
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const missing = [
    url === '' ? 'SUPABASE_URL' : '',
    key === '' ? 'SUPABASE_SERVICE_ROLE_KEY' : '',
  ].filter(Boolean);
  if (missing.length > 0) throw new BootstrapAbort('Environment variables are missing', missing);
  return { url, key };
}

/** The project reference: the first label of the host (`<ref>.supabase.co`). */
export function projectRef(url: string): string {
  try {
    return new URL(url).hostname.split('.')[0] ?? '';
  } catch {
    return '';
  }
}

/** `jane.doe@example.org` becomes `j***@e***.org`: enough to recognise an address, not to use it. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const tld = dot > 0 ? domain.slice(dot) : '';
  return `${email.slice(0, 1)}***@${domain.slice(0, 1)}***${tld}`;
}

export interface BootstrapClient {
  /** The auth user id for an email, or null when there is no such account. */
  findUserByEmail: (email: string) => Promise<string | null>;
  /**
   * Creates a confirmed auth user with NO password. The person chooses one through "Forgot password"
   * (a recovery email), so no secret ever passes through this script.
   */
  createUser: (email: string) => Promise<string>;
  rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>;
}

export function createBootstrapClient(env: ServiceEnv): BootstrapClient {
  const supabase = createClient(env.url, env.key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    async findUserByEmail(email) {
      const wanted = email.trim().toLowerCase();
      for (let page = 1; page <= 50; page += 1) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
        if (error) throw new BootstrapAbort('The account lookup failed', [error.name]);
        const hit = data.users.find((u) => u.email?.toLowerCase() === wanted);
        if (hit) return hit.id;
        if (data.users.length < 200) break;
      }
      return null;
    },
    async createUser(email) {
      const { data, error } = await supabase.auth.admin.createUser({
        email: email.trim().toLowerCase(),
        email_confirm: true,
      });
      if (error || !data.user) {
        throw new BootstrapAbort('The account could not be created', [error?.name ?? 'no user']);
      }
      return data.user.id;
    },
    async rpc(fn, args) {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) {
        // The code only: a database message can quote what was rejected.
        throw new BootstrapAbort(
          `The database refused ${fn}`,
          [error.code ?? 'no code'],
          error.code ?? undefined,
        );
      }
      return data;
    },
  };
}
