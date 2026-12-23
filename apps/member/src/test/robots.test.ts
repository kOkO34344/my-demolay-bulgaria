import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

describe('the app is never indexed', () => {
  it('robots.txt disallows everything', () => {
    const rules = read('public/robots.txt')
      .split('\n')
      .filter((line) => line.trim() !== '' && !line.startsWith('#'));
    expect(rules).toEqual(['User-agent: *', 'Disallow: /']);
  });

  it('vercel.json still sends X-Robots-Tag on every path', () => {
    const config = JSON.parse(read('vercel.json')) as {
      headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    };
    const global = config.headers.find((rule) => rule.source === '/(.*)');
    expect(global?.headers).toContainEqual({ key: 'X-Robots-Tag', value: 'noindex, nofollow' });
  });

  it('index.html still has the robots meta', () => {
    expect(read('index.html')).toContain('<meta name="robots" content="noindex, nofollow" />');
  });
});
