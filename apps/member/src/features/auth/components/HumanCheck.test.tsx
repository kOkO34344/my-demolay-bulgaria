import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { env } from '@/lib/env';
import { useState } from 'react';

import { renderWithProviders, screen, waitFor } from '@/test';

import { humanCheckEnabled } from '@/lib/humanCheck';

import { HumanCheck } from './HumanCheck';

interface Options {
  sitekey: string;
  language: string;
  callback: (token: string) => void;
  'expired-callback': () => void;
  'error-callback': () => void;
}

function stubTurnstile() {
  let options: Options | null = null;
  const api = {
    render: vi.fn((_el: HTMLElement, o: Options) => {
      options = o;
      return 'widget-1';
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
  window.turnstile = api;
  return { api, options: () => options! };
}

beforeEach(() => {
  env.turnstileSiteKey = 'site-key-for-tests';
});

afterEach(() => {
  env.turnstileSiteKey = null;
  delete window.turnstile;
});

describe('HumanCheck', () => {
  it('renders nothing and reports no check without a site key', () => {
    env.turnstileSiteKey = null;
    const { container } = renderWithProviders(<HumanCheck onToken={vi.fn()} resetSignal={0} />);
    expect(humanCheckEnabled()).toBe(false);
    expect(container.querySelector('[role="group"]')).toBeNull();
  });

  it('renders the widget with the site key and the page language, and passes the token on', async () => {
    const turnstile = stubTurnstile();
    const onToken = vi.fn();
    renderWithProviders(<HumanCheck onToken={onToken} resetSignal={0} />, { lang: 'bg' });
    expect(humanCheckEnabled()).toBe(true);
    expect(screen.getByRole('group', { name: 'Проверка за сигурност' })).toBeInTheDocument();
    await waitFor(() => expect(turnstile.api.render).toHaveBeenCalledTimes(1));
    expect(turnstile.options()).toMatchObject({ sitekey: 'site-key-for-tests', language: 'bg' });
    turnstile.options().callback('the-token');
    expect(onToken).toHaveBeenLastCalledWith('the-token');
    turnstile.options()['expired-callback']();
    expect(onToken).toHaveBeenLastCalledWith(null);
  });

  it('asks for a new check when the reset signal changes, and removes the widget on unmount', async () => {
    const turnstile = stubTurnstile();
    const onToken = vi.fn();
    function Harness() {
      const [signal, setSignal] = useState(0);
      return (
        <>
          <button type="button" onClick={() => setSignal((n) => n + 1)}>
            spend
          </button>
          <HumanCheck onToken={onToken} resetSignal={signal} />
        </>
      );
    }
    const { user, unmount } = renderWithProviders(<Harness />);
    await waitFor(() => expect(turnstile.api.render).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'spend' }));
    await waitFor(() => expect(turnstile.api.reset).toHaveBeenCalledWith('widget-1'));
    expect(onToken).toHaveBeenLastCalledWith(null);
    unmount();
    expect(turnstile.api.remove).toHaveBeenCalledWith('widget-1');
  });
});
