import { describe, expect, it } from 'vitest';

import { BASELINE_SCHEMA_VERSION } from '@/test/baselines';

import { SCHEMA_VERSION } from './schema';

describe('SCHEMA_VERSION', () => {
  it('stays at least two above the M2b baseline (M2c.0 bumped it by two)', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(BASELINE_SCHEMA_VERSION + 2);
  });
});
