import { describe, expect, it } from 'vitest';

import { renderWithProviders, screen, within } from '@/test';

import { StepProgress } from './StepProgress';

describe('StepProgress', () => {
  it('lists the steps and marks the current one', () => {
    renderWithProviders(
      <StepProgress steps={['confirm', 'photo', 'enrichment', 'questionnaire']} current="photo" />,
    );
    const list = screen.getByRole('list', { name: 'Setup steps' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(within(list).getByText('Photo').closest('li')).toHaveAttribute('aria-current', 'step');
  });
});
