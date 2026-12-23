import { describe, expect, it } from 'vitest';

import { isOwnAvatarPath, safeFileName } from './paths.ts';

const UID = '11111111-1111-4111-8111-111111111111';
const FILE = '22222222-2222-4222-8222-222222222222';

describe('isOwnAvatarPath', () => {
  it.each(['jpg', 'jpeg', 'png', 'webp'])('accepts the caller’s own %s', (extension) => {
    expect(isOwnAvatarPath(UID, `${UID}/avatar/${FILE}.${extension}`)).toBe(true);
  });

  it.each([
    `${FILE}/avatar/${FILE}.png`,
    `${UID}/avatar/../${FILE}.png`,
    `${UID}/avatar/x/${FILE}.png`,
    `${UID}/avatar/${FILE}.svg`,
    `${UID}/avatar/${FILE}.png\n`,
    `${UID}/avatar/name.png`,
    `${UID}/other/${FILE}.png`,
    `x/${UID}/avatar/${FILE}.png`,
    '',
  ])('refuses %j', (path) => {
    expect(isOwnAvatarPath(UID, path)).toBe(false);
  });

  it('refuses a user id that is not a uuid', () => {
    expect(isOwnAvatarPath('.*', `.*/avatar/${FILE}.png`)).toBe(false);
  });
});

describe('safeFileName', () => {
  it('keeps letters of any alphabet', () => {
    expect(safeFileName('Ритуал на ордена.pdf')).toBe('Ритуал на ордена.pdf');
  });

  it('drops directories, line breaks and characters with a meaning in a URL or header', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd');
    expect(safeFileName('a\\b\\c.pdf')).toBe('c.pdf');
    expect(safeFileName('a\r\nSet-Cookie: x=1.pdf')).toBe('aSet-Cookie x1.pdf');
    expect(safeFileName('a"b&c#d?e%f\u202eg.pdf')).toBe('abcdefg.pdf');
  });

  it('never returns an empty name or a hidden file', () => {
    expect(safeFileName('..')).toBe('file');
    expect(safeFileName('dir/')).toBe('file');
    expect(safeFileName('.hidden')).toBe('hidden');
  });

  it('shortens a long name and keeps the extension', () => {
    const name = safeFileName(`${'я'.repeat(300)}.pdf`);
    expect(name).toHaveLength(120);
    expect(name.endsWith('.pdf')).toBe(true);
  });
});
