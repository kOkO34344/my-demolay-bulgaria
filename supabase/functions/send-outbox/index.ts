// M4B-STUB: work item M4b.3 replaces this file. The CLI needs an entry point for every function in config.jsonc.
import type { FunctionErrorBody } from '../../contracts/functions.ts';

const body: FunctionErrorBody = {
  error: { status: 503, key: 'edgeErrors.errors.notConfigured' },
};

Deno.serve(() => Response.json(body, { status: 503 }));
