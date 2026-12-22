import { describe, expect, it } from 'vitest';

// The tests of the scripts under scripts/ live in this folder (decision 36); each item adds its own.
describe('script tests', () => {
  it('are collected by the supabase workspace', () => {
    expect(import.meta.dirname.endsWith('scripts-tests')).toBe(true);
  });
});
