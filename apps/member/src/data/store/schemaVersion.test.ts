import { describe, expect, it } from 'vitest';

import { BASELINE_SCHEMA_VERSION } from '@/test/baselines';

import { SCHEMA_VERSION } from './schema';

describe('SCHEMA_VERSION', () => {
  it('stays at least one above the M2i baseline (M2i.0 bumped it by one)', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(BASELINE_SCHEMA_VERSION + 1);
  });
});
