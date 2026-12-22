/**
 * The frame of every function: request id, CORS, method and body checks, JSON parsing with zod, the
 * error envelope and one redacted log line per request.
 */
import { corsHeaders, isAllowedOrigin, preflightResponse } from '../core/cors.ts';
import { EdgeError, errorResponse, toEdgeError } from '../core/errors.ts';
import { createLogger, requestId, type Logger } from '../core/log.ts';

export const BODY_LIMIT = 64 * 1024;

/** What `serve` needs of a zod schema. */
export interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export interface HandleOptions<T> {
  /** The function's name, for the log line. */
  name: string;
  methods: ('GET' | 'POST')[];
  origins: readonly string[];
  /** Parses a JSON body. Without it the handler gets the raw text in `rawBody` (webhooks). */
  schema?: Schema<T>;
  bodyLimit?: number;
  write?: (line: string) => void;
}

export interface Context<T> {
  req: Request;
  requestId: string;
  log: Logger;
  rawBody: string;
  /** Set when `schema` is given. */
  body: T;
}

/** A plain value is answered as JSON with status 200; a `Response` is passed through. */
export type Handler<T> = (context: Context<T>) => Promise<unknown>;

async function readBody(req: Request, limit: number): Promise<string> {
  const tooLarge = new EdgeError('edgeErrors.errors.payloadTooLarge', 413);
  if (Number(req.headers.get('content-length') ?? 0) > limit) throw tooLarge;
  if (!req.body) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw tooLarge;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

function parseJson<T>(raw: string, schema: Schema<T>): T {
  const invalid = new EdgeError('edgeErrors.errors.invalidRequest', 422);
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw invalid;
  }
  const result = schema.safeParse(json);
  if (!result.success) throw invalid;
  return result.data;
}

export function handle<T = undefined>(
  options: HandleOptions<T>,
  fn: Handler<T>,
): (req: Request) => Promise<Response> {
  return async (req) => {
    const id = requestId();
    const log = createLogger({ fn: options.name, requestId: id }, options.write);
    const origin = req.headers.get('origin');
    const headers = { ...corsHeaders(origin, options.origins), 'x-request-id': id };
    let response: Response;
    try {
      // A request without an Origin is not from a browser page (hooks, the scheduler, curl).
      if (origin !== null && !isAllowedOrigin(origin, options.origins)) {
        throw new EdgeError('edgeErrors.errors.originNotAllowed', 403);
      }
      if (req.method === 'OPTIONS') {
        response = preflightResponse(origin, options.origins);
        response.headers.set('x-request-id', id);
      } else {
        if (!(options.methods as string[]).includes(req.method)) {
          throw new EdgeError('edgeErrors.errors.invalidRequest', 422);
        }
        const rawBody =
          req.method === 'POST' ? await readBody(req, options.bodyLimit ?? BODY_LIMIT) : '';
        const body = (
          options.schema && req.method === 'POST' ? parseJson(rawBody, options.schema) : undefined
        ) as T;
        const result = await fn({ req, requestId: id, log, rawBody, body });
        response =
          result instanceof Response ? new Response(result.body, result) : Response.json(result);
        for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
      }
    } catch (error) {
      const edge = toEdgeError(error);
      if (edge.status >= 500) {
        log.error('failed', { error: error instanceof Error ? error.name : 'unknown' });
      }
      response = errorResponse(edge, headers);
    }
    log.info('request', { method: req.method, status: response.status });
    return response;
  };
}
