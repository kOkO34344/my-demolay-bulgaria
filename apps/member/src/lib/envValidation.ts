/**
 * Build-time validation of VITE_* variables. Dependency-free on purpose: vite.config.ts imports it
 * in Node, where `import.meta.env` does not exist (so it cannot live next to the runtime parsing).
 */
export interface BuildEnvInput {
  VITE_DEMO_MODE?: string;
  VITE_DATA_SOURCE?: string;
  VITE_API_BASE_URL?: string;
  VITE_MOCK_LATENCY_MS?: string;
}

/**
 * Strict validation for build time (vite.config.ts calls it with the loaded env). Runtime parsing
 * above keeps its safe fallbacks; a production build must not silently fall back. Returns the problems.
 */
export function validateBuildEnv(raw: BuildEnvInput): string[] {
  const problems: string[] = [];
  const source = raw.VITE_DATA_SOURCE?.trim();
  if (source && source !== 'mock' && source !== 'api') {
    problems.push(`VITE_DATA_SOURCE must be "mock" or "api" (got "${source}")`);
  }
  const demo = raw.VITE_DEMO_MODE?.trim();
  if (demo && demo !== 'true' && demo !== 'false') {
    problems.push(`VITE_DEMO_MODE must be "true" or "false" (got "${demo}")`);
  }
  const latency = raw.VITE_MOCK_LATENCY_MS?.trim();
  if (latency && !/^\d+(?:\s*-\s*\d+)?$/.test(latency)) {
    problems.push(
      `VITE_MOCK_LATENCY_MS must be a number or a range like "250-450" (got "${latency}")`,
    );
  }
  if (source === 'api') {
    const base = raw.VITE_API_BASE_URL?.trim();
    const isHttpUrl = (value: string | undefined): boolean => {
      try {
        const { protocol } = new URL(value ?? '');
        return protocol === 'https:' || protocol === 'http:';
      } catch {
        return false;
      }
    };
    if (!isHttpUrl(base))
      problems.push('VITE_DATA_SOURCE=api requires a valid http(s) VITE_API_BASE_URL');
  }
  return problems;
}
