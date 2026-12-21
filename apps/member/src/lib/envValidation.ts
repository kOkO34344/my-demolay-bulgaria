/**
 * Build-time validation of VITE_* variables. Dependency-free on purpose: vite.config.ts imports it
 * in Node, where `import.meta.env` does not exist (so it cannot live next to the runtime parsing).
 */
export interface BuildEnvInput {
  VITE_DEMO_MODE?: string;
  VITE_DATA_SOURCE?: string;
  VITE_API_BASE_URL?: string;
  VITE_MOCK_LATENCY_MS?: string;
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  VITE_CONTRACT_CHECK?: string;
  VITE_FUNCTIONS_ENABLED?: string;
  /** Every other VITE_* variable, checked by name (see `forbiddenNames`). */
  [name: string]: string | undefined;
}

const DATA_SOURCES = ['mock', 'api', 'supabase'];
const FLAGS = ['VITE_DEMO_MODE', 'VITE_CONTRACT_CHECK', 'VITE_FUNCTIONS_ENABLED'] as const;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1']);

function isHttpUrl(value: string | undefined): boolean {
  try {
    const { protocol } = new URL(value ?? '');
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** `https`, or plain `http` for a local stack only (localhost and 127.0.0.1). */
function isSupabaseUrl(value: string | undefined): boolean {
  try {
    const url = new URL(value ?? '');
    return (
      url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
    );
  } catch {
    return false;
  }
}

/** True for a secret API key or a JWT whose payload says `role: service_role`. */
export function looksLikeServiceKey(value: string): boolean {
  if (value.startsWith('sb_secret_')) return true;
  const parts = value.split('.');
  if (parts.length !== 3 || !parts[0]?.startsWith('eyJ')) return false;
  try {
    const payload = (parts[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='))) as {
      role?: unknown;
    };
    return decoded.role === 'service_role';
  } catch {
    return false;
  }
}

/**
 * Names that must never reach the browser bundle: anything VITE_* that mentions SERVICE or SECRET
 * (for example VITE_SUPABASE_SERVICE_ROLE_KEY), whatever its value.
 */
function forbiddenNames(raw: BuildEnvInput): string[] {
  return Object.keys(raw)
    .filter((name) => name.startsWith('VITE_') && /SERVICE|SECRET/i.test(name))
    .sort();
}

/**
 * Strict validation for build time (vite.config.ts calls it with the loaded env). Runtime parsing
 * keeps its safe fallbacks; a production build must not silently fall back. Returns the problems.
 */
export function validateBuildEnv(raw: BuildEnvInput): string[] {
  const problems: string[] = [];
  const source = raw.VITE_DATA_SOURCE?.trim();
  if (source && !DATA_SOURCES.includes(source)) {
    problems.push(`VITE_DATA_SOURCE must be "mock", "api" or "supabase" (got "${source}")`);
  }
  for (const name of FLAGS) {
    const value = raw[name]?.trim();
    if (value && value !== 'true' && value !== 'false') {
      problems.push(`${name} must be "true" or "false" (got "${value}")`);
    }
  }
  const latency = raw.VITE_MOCK_LATENCY_MS?.trim();
  if (latency && !/^\d+(?:\s*-\s*\d+)?$/.test(latency)) {
    problems.push(
      `VITE_MOCK_LATENCY_MS must be a number or a range like "250-450" (got "${latency}")`,
    );
  }
  for (const name of forbiddenNames(raw)) {
    problems.push(
      `${name} must not exist: VITE_* variables ship to the browser (no service or secret keys)`,
    );
  }
  if (source === 'api' && !isHttpUrl(raw.VITE_API_BASE_URL?.trim())) {
    problems.push('VITE_DATA_SOURCE=api requires a valid http(s) VITE_API_BASE_URL');
  }
  if (source === 'supabase') {
    if (!isSupabaseUrl(raw.VITE_SUPABASE_URL?.trim())) {
      problems.push(
        'VITE_DATA_SOURCE=supabase requires an https VITE_SUPABASE_URL (http only for localhost or 127.0.0.1)',
      );
    }
    const key = raw.VITE_SUPABASE_ANON_KEY?.trim();
    if (!key) {
      problems.push(
        'VITE_DATA_SOURCE=supabase requires VITE_SUPABASE_ANON_KEY (the publishable key)',
      );
    } else if (looksLikeServiceKey(key)) {
      problems.push(
        'VITE_SUPABASE_ANON_KEY holds a secret or service-role key; use the publishable key',
      );
    }
    if (raw.VITE_DEMO_MODE?.trim() === 'true') {
      problems.push('VITE_DEMO_MODE=true is not allowed with VITE_DATA_SOURCE=supabase');
    }
  }
  return problems;
}
