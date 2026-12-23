import { describe, expect, it } from 'vitest';

import { toRpcPerson } from './rpcPayload.ts';
import { person, runMerge } from './testSupport.ts';

describe('toRpcPerson', () => {
  it('sends the first level of core and restricted in camelCase, as the database reads it', () => {
    const { merged } = runMerge();
    const rpc = toRpcPerson(person(merged, '990001').payload);
    const core = rpc.core as Record<string, unknown>;
    expect(core.importKey).toBe('990001');
    expect(core.demId).toBe('990001');
    expect(core.firstNameEn).toBe('Alex');
    expect(core.memberType).toBeDefined();
    expect(core).not.toHaveProperty('import_key');
    expect(Object.keys(rpc.restricted as object)).toContain('degreeDates');
    expect(rpc.sourceHash).toBe(person(merged, '990001').payload.sourceHash);
  });

  it('carries the two first sign-in flags', () => {
    const { merged } = runMerge();
    const flagged = { ...person(merged, '990001').payload };
    flagged.core = { ...flagged.core, needs_chapter: true, needs_birth_date_confirm: true };
    const core = toRpcPerson(flagged).core as Record<string, unknown>;
    expect(core.needsChapter).toBe(true);
    expect(core.needsBirthDateConfirm).toBe(true);
  });
});
