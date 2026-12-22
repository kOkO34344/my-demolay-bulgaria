import { useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';

import { Form } from '@/components/ui/form';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import { ConsentBox } from './ConsentBox';

interface Values {
  box: boolean;
}

function Harness({
  onCheckedChange = () => undefined,
  parentConfirms = false,
}: {
  onCheckedChange?: (checked: boolean) => void;
  parentConfirms?: boolean;
}) {
  const form = useForm<Values>({ defaultValues: { box: false } });
  return (
    <Form {...form}>
      <form>
        <ConsentBox
          control={form.control}
          name="box"
          versions={{ terms: '2026-09', privacy: '2026-10', photo: '2026-11' }}
          onCheckedChange={onCheckedChange}
          parentConfirms={parentConfirms}
        />
      </form>
    </Form>
  );
}

describe('ConsentBox', () => {
  it('is one unchecked checkbox named by all four phrases', () => {
    renderWithProviders(<Harness />, { persona: null });
    const box = screen.getByRole('checkbox', {
      name: /^I accept the terms of use\s*, the privacy notice\s*, the data-protection information\s*and the use of my photographs in the member area$/,
    });
    expect(box).not.toBeChecked();
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  });

  it('reports the new state', async () => {
    const onCheckedChange = vi.fn();
    const { user } = renderWithProviders(<Harness onCheckedChange={onCheckedChange} />, {
      persona: null,
    });
    await user.click(screen.getByRole('checkbox'));
    expect(onCheckedChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('checkbox')).toBeChecked();
    await user.click(screen.getByRole('checkbox'));
    expect(onCheckedChange).toHaveBeenLastCalledWith(false);
  });

  it('opens each phrase as a document dialog with the right version, without ticking the box', async () => {
    const { user } = renderWithProviders(<Harness />, { persona: null });
    const expected: Array<[string, string]> = [
      ['terms of use', 'Version 2026-09.'],
      ['privacy notice', 'Version 2026-10.'],
      ['data-protection information', 'Version 2026-10.'],
      ['use of my photographs in the member area', 'Version 2026-11.'],
    ];
    for (const [name, version] of expected) {
      await user.click(screen.getByRole('button', { name }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(version)).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name })).toHaveFocus();
    }
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it('says a parent will confirm it for a person under 14', () => {
    renderWithProviders(<Harness parentConfirms />, { persona: null });
    expect(screen.getByText(/a parent will confirm this for you/)).toBeInTheDocument();
  });

  it('reads in Bulgarian', () => {
    renderWithProviders(<Harness />, { persona: null, lang: 'bg' });
    expect(
      screen.getByRole('checkbox', { name: /Приемам условията за ползване\s*, известието/ }),
    ).toBeInTheDocument();
  });

  it('has no axe violations in either language', async () => {
    for (const lang of ['en', 'bg'] as const) {
      const { container, unmount } = renderWithProviders(<Harness parentConfirms />, {
        persona: null,
        lang,
      });
      expect(summarizeViolations(await axeViolations(container))).toEqual([]);
      unmount();
    }
  });
});
