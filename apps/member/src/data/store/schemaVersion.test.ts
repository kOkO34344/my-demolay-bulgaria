import { describe, expect, it } from 'vitest';

import { BASELINE_SCHEMA_VERSION } from '@/test/baselines';

import { SCHEMA_VERSION } from './schema';

describe('SCHEMA_VERSION', () => {
  it('stays at least one above the M2f baseline (M2f.0 bumped it by one)', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(BASELINE_SCHEMA_VERSION + 1);
  });
});
