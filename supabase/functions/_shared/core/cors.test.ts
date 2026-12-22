import { describe, expect, it } from 'vitest';

import { corsHeaders, preflightResponse } from './cors.ts';

const allowed = ['https://app.example.org'];

describe('cors', () => {
  it('echoes a listed origin with every header', () => {
    expect(corsHeaders(allowed[0]!, allowed)).toEqual({
      Vary: 'Origin',
      'Access-Control-Allow-Origin': 'https://app.example.org',
      'Access-Control-Allow-Headers':
        'authorization, apikey, content-type, x-client-info, x-request-id',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Max-Age': '600',
      'Access-Control-Expose-Headers': 'x-request-id, retry-after',
    });
  });

  it('echoes nothing for another or no origin', () => {
    for (const origin of [null, 'https://evil.example', 'https://app.example.org.evil.example']) {
      expect(corsHeaders(origin, allowed)).toEqual({ Vary: 'Origin' });
    }
  });

  it('answers a preflight with 204', () => {
    const response = preflightResponse(allowed[0]!, allowed);
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe(allowed[0]);
  });
});
