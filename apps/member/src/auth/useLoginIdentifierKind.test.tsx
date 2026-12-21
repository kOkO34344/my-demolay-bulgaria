import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const source = vi.hoisted(() => ({ value: 'mock' as 'mock' | 'supabase' }));
vi.mock('@/lib/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/env')>();
  return {
    ...actual,
    env: {
      ...actual.env,
      get dataSource() {
        return source.value;
      },
    },
  };
});

import { useLoginIdentifierKind } from './useLoginIdentifierKind';

describe('useLoginIdentifierKind', () => {
  it('is a username against the mock and an email against Supabase', () => {
    expect(renderHook(() => useLoginIdentifierKind()).result.current).toBe('username');
    source.value = 'supabase';
    expect(renderHook(() => useLoginIdentifierKind()).result.current).toBe('email');
  });
});
