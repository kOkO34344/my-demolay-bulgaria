import { afterEach, describe, expect, it, vi } from 'vitest';

import { downloadBlob } from './download';

afterEach(() => vi.restoreAllMocks());

describe('downloadBlob', () => {
  it('creates an object URL, clicks a link with the file name and revokes the URL', () => {
    const create = vi.fn(() => 'blob:test-url');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const clicked: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({ href: this.href, download: this.download });
    });
    const blob = new Blob(['x'], { type: 'text/csv' });

    downloadBlob(blob, 'audit-2026-12-14.csv');

    expect(create).toHaveBeenCalledWith(blob);
    expect(clicked).toEqual([{ href: 'blob:test-url', download: 'audit-2026-12-14.csv' }]);
    expect(revoke).toHaveBeenCalledWith('blob:test-url');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});
