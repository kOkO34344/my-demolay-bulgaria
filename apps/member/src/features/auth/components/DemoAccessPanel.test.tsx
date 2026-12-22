import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, screen } from '@/test';

import { DemoAccessPanel } from './DemoAccessPanel';

describe('DemoAccessPanel', () => {
  it('renders nothing when demo mode is off (supabase builds)', () => {
    const { container } = renderWithProviders(
      <DemoAccessPanel enabled={false} onSelect={vi.fn()} />,
      {
        persona: null,
      },
    );
    expect(container.querySelector('#demo-panel, [aria-expanded]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Demo access' })).not.toBeInTheDocument();
  });

  it('offers the demo accounts when demo mode is on', () => {
    renderWithProviders(<DemoAccessPanel enabled onSelect={vi.fn()} />, { persona: null });
    expect(screen.getByRole('button', { name: 'Demo access' })).toBeInTheDocument();
  });
});
