import { afterEach, describe, expect, it, vi } from 'vitest';

import { repositories } from '@/data/registry';
import { axeViolations, renderWithProviders, screen, summarizeViolations, waitFor } from '@/test';

import { PdfReaderDialog } from './PdfReaderDialog';

const engine = vi.hoisted(() => ({
  destroy: vi.fn(() => Promise.resolve()),
  render: vi.fn(),
  cancel: vi.fn(),
  failOpen: false,
}));

// jsdom has no canvas: the engine is replaced by a fake document of three pages.
vi.mock('./pdfEngine', () => ({
  openPdf: vi.fn(() => {
    if (engine.failOpen) return Promise.reject(new Error('bad pdf'));
    return Promise.resolve({
      pageCount: 3,
      pageSize: () => Promise.resolve({ width: 400, height: 600 }),
      render: (page: number) => {
        engine.render(page);
        return { promise: Promise.resolve(), cancel: engine.cancel };
      },
      destroy: engine.destroy,
    });
  }),
}));

afterEach(() => {
  engine.failOpen = false;
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

function renderReader(props: Partial<Parameters<typeof PdfReaderDialog>[0]> = {}) {
  const onClose = vi.fn();
  const onDownload = vi.fn();
  const view = renderWithProviders(
    <PdfReaderDialog
      resourceId="res-welcome-guide"
      title="Welcome guide"
      canDownload
      onDownload={onDownload}
      onClose={onClose}
      {...props}
    />,
    { route: '/resources', path: '/resources', persona: 'active_member', lang: 'en' },
  );
  return { ...view, onClose, onDownload };
}

describe('PdfReaderDialog', () => {
  it('opens a named dialog, pages forward and back, and zooms', async () => {
    const { user } = renderReader();
    expect(
      await screen.findByRole('dialog', { name: 'Reading Welcome guide' }),
    ).toBeInTheDocument();
    const pageImage = await screen.findByRole('img', { name: 'Page 1 of 3 of Welcome guide' });
    expect(pageImage).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByRole('img', { name: 'Page 2 of 3 of Welcome guide' })).toBeVisible();
    await waitFor(() => expect(engine.render).toHaveBeenLastCalledWith(2));

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();

    const jump = screen.getByRole('textbox', { name: 'Page' });
    await user.clear(jump);
    await user.type(jump, '1{Enter}');
    expect(await screen.findByRole('img', { name: 'Page 1 of 3 of Welcome guide' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('Zoom 125%')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByText('Zoom 100%')).toBeInTheDocument();
  });

  it('closes with Escape and with the close button, and destroys the document', async () => {
    const first = renderReader();
    await screen.findByRole('img', { name: /^Page 1 of 3/ });
    await first.user.keyboard('{Escape}');
    expect(first.onClose).toHaveBeenCalledTimes(1);
    first.unmount();
    await waitFor(() => expect(engine.destroy).toHaveBeenCalledTimes(1));

    const second = renderReader();
    await screen.findByRole('img', { name: /^Page 1 of 3/ });
    await second.user.click(screen.getByRole('button', { name: 'Close' }));
    expect(second.onClose).toHaveBeenCalledTimes(1);
  });

  it('reads through the same authorised path as a download and makes no blob URL', async () => {
    const readFile = vi.spyOn(repositories.resources, 'readFile');
    const create = vi.spyOn(URL, 'createObjectURL');
    renderReader();
    await screen.findByRole('img', { name: /^Page 1 of 3/ });
    expect(readFile).toHaveBeenCalledWith('res-welcome-guide');
    expect(create).not.toHaveBeenCalled();
  });

  it('offers Download only where downloading is allowed', async () => {
    const allowed = renderReader();
    await screen.findByRole('img', { name: /^Page 1 of 3/ });
    await allowed.user.click(screen.getByRole('button', { name: 'Download' }));
    expect(allowed.onDownload).toHaveBeenCalledTimes(1);
    allowed.unmount();

    renderReader({ canDownload: false });
    await screen.findByRole('img', { name: /^Page 1 of 3/ });
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
  });

  it('says so when the document cannot be opened, and offers another try and the download', async () => {
    engine.failOpen = true;
    const { user, onDownload } = renderReader();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The document could not be opened here.',
    );
    engine.failOpen = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('img', { name: /^Page 1 of 3/ })).toBeInTheDocument();
    expect(onDownload).not.toHaveBeenCalled();
  });

  it('has no axe violations', async () => {
    renderReader();
    await screen.findByRole('img', { name: /^Page 1 of 3/ });
    expect(summarizeViolations(await axeViolations(screen.getByRole('dialog')))).toEqual([]);
  });

  it('speaks Bulgarian in the singular', async () => {
    renderWithProviders(
      <PdfReaderDialog
        resourceId="res-welcome-guide"
        title="Добре дошъл"
        canDownload
        onDownload={vi.fn()}
        onClose={vi.fn()}
      />,
      { route: '/resources', path: '/resources', persona: 'active_member', lang: 'bg' },
    );
    expect(await screen.findByRole('dialog', { name: 'Четеш Добре дошъл' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Следваща страница' })).toBeInTheDocument();
  });
});
