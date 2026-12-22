import { useForm } from 'react-hook-form';
import { describe, expect, it } from 'vitest';

import { Form } from '@/components/ui/form';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { ParentEmailField } from './ParentEmailField';

function Harness() {
  const form = useForm({ defaultValues: { parentEmail: '' } });
  return (
    <Form {...form}>
      <form>
        <ParentEmailField control={form.control} name="parentEmail" />
      </form>
    </Form>
  );
}

describe('ParentEmailField', () => {
  it('is an empty, required email field with a hint', async () => {
    const { user } = renderWithProviders(<Harness />, { persona: null });
    const input = screen.getByLabelText(/Parent's email address/);
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toBeRequired();
    expect(screen.getByText(/must differ from your own address/)).toBeInTheDocument();
    await user.type(input, 'parent@example.org');
    expect(input).toHaveValue('parent@example.org');
  });

  it('has no axe violations in either language', async () => {
    for (const lang of ['en', 'bg'] as const) {
      const { container, unmount } = renderWithProviders(<Harness />, { persona: null, lang });
      expect(summarizeViolations(await axeViolations(container))).toEqual([]);
      unmount();
    }
  });
});
