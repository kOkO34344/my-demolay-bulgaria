import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ForbiddenError, NetworkError, NotFoundError } from '@/data/errors';

import { withRequestId } from '../requestId';
import { callRpc } from './rpc';
import { createFakeSupabase, fail } from './testing/fakeClient';

afterEach(() => vi.restoreAllMocks());

describe('callRpc', () => {
  it('passes the arguments through and returns the object, array or void result', async () => {
    const fake = createFakeSupabase({
      rpc: {
        object: { a: 1 },
        list: [{ id: 1 }, { id: 2 }],
        nothing: () => null,
      },
    });
    expect(await callRpc(fake.deps, 'object', { p_x: 'y' })).toEqual({ a: 1 });
    expect(await callRpc(fake.deps, 'list')).toEqual([{ id: 1 }, { id: 2 }]);
    expect(await callRpc(fake.deps, 'nothing')).toBeUndefined();
    expect(fake.rpcCalls('object')[0]?.args).toEqual({ p_x: 'y' });
  });

  it('adds p_request_id as the last argument of an audited call', async () => {
    const fake = createFakeSupabase({ rpc: { write: () => ({ ok: true }) } });
    await withRequestId('req-1', () =>
      callRpc(fake.deps, 'write', { p_a: 1, p_b: 2 }, { audited: true }),
    );
    const args = fake.rpcCalls('write')[0]?.args ?? {};
    expect(Object.keys(args)).toEqual(['p_a', 'p_b', 'p_request_id']);
    expect(args.p_request_id).toBe('req-1');
  });

  it('sends a null request id outside an idempotent wrapper, and none for plain reads', async () => {
    const fake = createFakeSupabase({ rpc: { write: () => null, read: () => ({}) } });
    await callRpc(fake.deps, 'write', {}, { audited: true });
    await callRpc(fake.deps, 'read', {});
    expect(fake.rpcCalls('write')[0]?.args).toEqual({ p_request_id: null });
    expect(fake.rpcCalls('read')[0]?.args).toEqual({});
  });

  it('retries an audited call once on a network failure, with the same id', async () => {
    let attempts = 0;
    const fake = createFakeSupabase({
      rpc: {
        write: () => {
          attempts += 1;
          if (attempts === 1) throw new TypeError('Failed to fetch');
          return { saved: true };
        },
      },
    });
    const result = await withRequestId('req-2', () =>
      callRpc(fake.deps, 'write', { p_a: 1 }, { audited: true }),
    );
    expect(result).toEqual({ saved: true });
    const calls = fake.rpcCalls('write');
    expect(calls).toHaveLength(2);
    expect(calls[0]?.args).toEqual(calls[1]?.args);
    expect(calls[1]?.args.p_request_id).toBe('req-2');
  });

  it('retries an audited call once after a deadlock or serialization failure, with the same id', async () => {
    for (const code of ['40P01', '40001']) {
      let attempts = 0;
      const fake = createFakeSupabase({
        rpc: {
          write: () => {
            attempts += 1;
            if (attempts === 1)
              return fail({ code, message: 'deadlock detected', details: null, hint: null });
            return { saved: true };
          },
        },
      });
      const result = await withRequestId('req-3', () =>
        callRpc(fake.deps, 'write', {}, { audited: true }),
      );
      expect(result, code).toEqual({ saved: true });
      const calls = fake.rpcCalls('write');
      expect(calls, code).toHaveLength(2);
      expect(calls[1]?.args.p_request_id).toBe('req-3');
    }
  });

  it('does not retry a read after a deadlock', async () => {
    const fake = createFakeSupabase({
      rpc: {
        read: () =>
          fail({ code: '40P01', message: 'deadlock detected', details: null, hint: null }),
      },
    });
    await expect(callRpc(fake.deps, 'read')).rejects.toBeDefined();
    expect(fake.rpcCalls('read')).toHaveLength(1);
  });

  it('gives up after one retry', async () => {
    const fake = createFakeSupabase({
      rpc: {
        write: () => {
          throw new TypeError('Failed to fetch');
        },
      },
    });
    await expect(callRpc(fake.deps, 'write', {}, { audited: true })).rejects.toBeInstanceOf(
      NetworkError,
    );
    expect(fake.rpcCalls('write')).toHaveLength(2);
  });

  it('does not retry reads, unaudited calls or database errors', async () => {
    const down = createFakeSupabase({
      rpc: {
        read: () => {
          throw new TypeError('Failed to fetch');
        },
        refused: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(callRpc(down.deps, 'read')).rejects.toBeInstanceOf(NetworkError);
    expect(down.rpcCalls('read')).toHaveLength(1);
    await expect(callRpc(down.deps, 'refused', {}, { audited: true })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(down.rpcCalls('refused')).toHaveLength(1);
  });

  it('maps database errors with the entity', async () => {
    const fake = createFakeSupabase({
      rpc: {
        get: () =>
          fail({ code: 'PT404', message: 'dbCore.errors.notFound', details: null, hint: null }),
      },
    });
    await expect(
      callRpc(fake.deps, 'get', {}, { entity: { type: 'chapter', id: 'c1' } }),
    ).rejects.toMatchObject({ entityType: 'chapter', entityId: 'c1' });
    await expect(callRpc(fake.deps, 'get')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('logs a contract mismatch but still returns the data', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakeSupabase({ rpc: { get_thing: () => ({ id: 1 }) } });
    const contract = z.strictObject({ id: z.string() });
    const result = await callRpc(fake.deps, 'get_thing', {}, { contract });
    expect(result).toEqual({ id: 1 });
    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0]?.[0]).toBe('contract: get_thing');
  });

  it('is quiet when the data matches, and skips the check when contractCheck is off', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const contract = z.strictObject({ id: z.string() });
    const good = createFakeSupabase({ rpc: { t: () => ({ id: 'a' }) } });
    await callRpc(good.deps, 't', {}, { contract });
    const off = createFakeSupabase({
      rpc: { t: () => ({ id: 1 }) },
      env: { contractCheck: false },
    });
    await callRpc(off.deps, 't', {}, { contract });
    expect(spy).not.toHaveBeenCalled();
  });

  it('treats an unknown function name as a programming error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakeSupabase();
    await expect(callRpc(fake.deps, 'does_not_exist')).rejects.toMatchObject({ code: 'unknown' });
    expect(spy).toHaveBeenCalled();
  });
});
