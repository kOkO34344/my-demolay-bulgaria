// M4B-STUB: work item M4b.2 replaces this file. db-slot.sh waits for a 200 from this function.
import { FUNCTION_CONTRACTS, healthResponseSchema } from '../../contracts/functions.ts';

const functions = Object.keys(FUNCTION_CONTRACTS).length;

Deno.serve(() => Response.json(healthResponseSchema.parse({ ok: functions > 0 })));
