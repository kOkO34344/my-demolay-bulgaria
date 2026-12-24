import { useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';

import { Form } from '@/components/ui/form';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { ConsentBoxes } from './ConsentBox';

interface Values {
  terms: boolean;
  privacy: boolean;
  photo: boolean;
}

function Harness({
  onCheckedChange,
  parentConfirms = false,
  withPhoto = true,
}: {
  onCheckedChange?: (kind: string, checked: boolean) => void;
  parentConfirms?: boolean;
  withPhoto?: boolean;
}) {
  const form = useForm<Values>({ defaultValues: { terms: false, privacy: false, photo: false } });
  return (
    <Form {...form}>
      <form>
        <ConsentBoxes
          control={form.control}
          names={{ terms: 'terms', privacy: 'privacy', ...(withPhoto ? { photo: 'photo' } : {}) }}
          versions={{ terms: '2027-01', privacy: '2027-02', photo: '2027-03' }}
          onCheckedChange={onCheckedChange}
          parentConfirms={parentConfirms}
        />
      </form>
    </Form>
  );
}

describe('ConsentBoxes', () => {
  it('shows three separate unchecked boxes, each with its own version', () => {
    renderWithProviders(<Harness />, { persona: null });
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    for (const box of boxes) expect(box).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /terms of use/ })).toHaveAttribute(
      'aria-required',
      'true',
    );
    expect(screen.getByRole('checkbox', { name: /privacy notice/ })).toHaveAttribute(
      'aria-required',
      'true',
    );
    expect(screen.getByRole('checkbox', { name: /Photos of me/ })).toHaveAttribute(
      'aria-required',
      'false',
    );
    expect(screen.getByText('Version 2027-01')).toBeInTheDocument();
    expect(screen.getByText(/Version 2027-02/)).toBeInTheDocument();
    expect(screen.getByText(/Version 2027-03/)).toBeInTheDocument();
  });

  it('links the documents of each box, the youth policy and the parent consent from the terms box', () => {
    renderWithProviders(<Harness />, { persona: null });
    const link = (name: RegExp) => screen.getByRole('link', { name });
    expect(link(/^terms of use/)).toHaveAttribute('href', '/legal/terms');
    expect(link(/youth protection policy/)).toHaveAttribute('href', '/legal/youth');
    expect(link(/parent consent/)).toHaveAttribute('href', '/legal/parent');
    expect(link(/privacy notice/)).toHaveAttribute('href', '/legal/privacy');
    expect(link(/photo and video consent/)).toHaveAttribute('href', '/legal/photo');
    for (const anchor of screen.getAllByRole('link')) {
      expect(anchor).toHaveAttribute('target', '_blank');
      expect(anchor).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });

  it('reports each box on its own and ticking one leaves the others alone', async () => {
    const onCheckedChange = vi.fn();
    const { user } = renderWithProviders(<Harness onCheckedChange={onCheckedChange} />, {
      persona: null,
    });
    await user.click(screen.getByRole('checkbox', { name: /privacy notice/ }));
    expect(onCheckedChange).toHaveBeenLastCalledWith('privacy', true);
    expect(screen.getByRole('checkbox', { name: /privacy notice/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /terms of use/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Photos of me/ })).not.toBeChecked();
  });

  it('leaves the photo box out when it is not asked for', () => {
    renderWithProviders(<Harness withPhoto={false} />, { persona: null });
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  });

  it('says a parent will confirm it for a person under 14', () => {
    renderWithProviders(<Harness parentConfirms />, { persona: null });
    expect(screen.getByText(/a parent will confirm this for you/)).toBeInTheDocument();
  });

  it('reads in Bulgarian, in the singular', () => {
    renderWithProviders(<Harness parentConfirms />, { persona: null, lang: 'bg' });
    expect(
      screen.getByRole('checkbox', { name: /Приемам условията за ползване/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Можеш да се присъединиш и без него/)).toBeInTheDocument();
    expect(screen.getByText(/родител ще потвърди това вместо теб/)).toBeInTheDocument();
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
