import { healthHandler } from './handler.ts';

Deno.serve(healthHandler(Deno.env.toObject()));
