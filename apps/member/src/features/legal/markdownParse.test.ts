import { describe, expect, it } from 'vitest';

import {
  parseInline,
  parseMarkdown,
  safeHref,
  slugify,
  type BlockNode,
  type InlineNode,
} from './markdownParse';

const first = (source: string): BlockNode => {
  const block = parseMarkdown(source).blocks[0];
  if (!block) throw new Error('no block');
  return block;
};

const textOf = (nodes: InlineNode[]): string =>
  nodes
    .map((node) => {
      if (node.type === 'text' || node.type === 'code') return node.value;
      if (node.type === 'br') return '\n';
      if (node.type === 'contact') return `<${node.which}>`;
      return textOf(node.children);
    })
    .join('');

describe('markdownParse: blocks', () => {
  it('reads headings 1 to 4 with slug ids and collects them', () => {
    const parsed = parseMarkdown('# One\n## Two words\n### Three\n#### Four\n##### Five');
    expect(parsed.blocks.map((b) => b.type)).toEqual([
      'heading',
      'heading',
      'heading',
      'heading',
      'paragraph',
    ]);
    expect(parsed.headings).toEqual([
      { level: 1, id: 'one', text: 'One' },
      { level: 2, id: 'two-words', text: 'Two words' },
      { level: 3, id: 'three', text: 'Three' },
      { level: 4, id: 'four', text: 'Four' },
    ]);
  });

  it('keeps Cyrillic in slugs and makes repeated headings unique', () => {
    expect(slugify('Какво пазим?')).toBe('какво-пазим');
    expect(slugify('???')).toBe('section');
    const ids = parseMarkdown('## Same\n## Same\n## Same').headings.map((h) => h.id);
    expect(ids).toEqual(['same', 'same-2', 'same-3']);
  });

  it('never lets a heading take an id the app uses', () => {
    expect(parseMarkdown('## Main content').headings[0]?.id).toBe('main-content-section');
  });

  it('joins the lines of a paragraph and splits paragraphs on blank lines', () => {
    const parsed = parseMarkdown('one\ntwo\n\nthree');
    expect(parsed.blocks).toHaveLength(2);
    expect(textOf((parsed.blocks[0] as { children: InlineNode[] }).children)).toBe('one two');
  });

  it('makes a hard break from two trailing spaces or a backslash', () => {
    const a = first('line one  \nline two') as { children: InlineNode[] };
    expect(a.children.map((n) => n.type)).toEqual(['text', 'br', 'text']);
    const b = first('line one\\\nline two') as { children: InlineNode[] };
    expect(b.children.map((n) => n.type)).toEqual(['text', 'br', 'text']);
  });

  it('reads unordered and ordered lists with a second level', () => {
    const list = first('- a\n- b\n  - b1\n  - b2\n- c') as Extract<BlockNode, { type: 'list' }>;
    expect(list.ordered).toBe(false);
    expect(list.items).toHaveLength(3);
    expect(list.items[1]?.sublist?.items).toHaveLength(2);
    const ordered = first('1. x\n2. y\n   1. y1') as Extract<BlockNode, { type: 'list' }>;
    expect(ordered.ordered).toBe(true);
    expect(ordered.items[1]?.sublist?.ordered).toBe(true);
  });

  it('folds a third level into the second and joins continuation lines', () => {
    const list = first('- a\n  - b\n    - c\n  more text') as Extract<BlockNode, { type: 'list' }>;
    expect(list.items[0]?.sublist?.items.map((i) => textOf(i.children))).toEqual([
      'b',
      'c more text',
    ]);
  });

  it('starts a new list when the kind changes and does not hang on an indented first item', () => {
    const blocks = parseMarkdown('- a\n1. b').blocks;
    expect(blocks.map((b) => b.type)).toEqual(['list', 'list']);
    expect(parseMarkdown('  - indented first').blocks[0]?.type).toBe('list');
  });

  it('reads blockquotes, nested and holding other blocks', () => {
    const quote = first('> one\n> > two\n>\n> - item') as Extract<
      BlockNode,
      { type: 'blockquote' }
    >;
    expect(quote.children.map((b) => b.type)).toEqual(['paragraph', 'blockquote', 'list']);
  });

  it('stops nesting quotes deeply and shows the rest as text', () => {
    const deep = parseMarkdown('> > > > > > > > text');
    expect(JSON.stringify(deep)).toContain('text');
  });

  it('reads horizontal rules', () => {
    expect(parseMarkdown('---\n***\n___').blocks.map((b) => b.type)).toEqual(['hr', 'hr', 'hr']);
  });

  it('reads pipe tables with alignment and short rows', () => {
    const table = first('| A | B | C |\n| :-- | :-: | --: |\n| 1 | 2 | 3 |\n| only |') as Extract<
      BlockNode,
      { type: 'table' }
    >;
    expect(table.align).toEqual(['left', 'center', 'right']);
    expect(table.head.map(textOf)).toEqual(['A', 'B', 'C']);
    expect(table.rows).toHaveLength(2);
    expect(table.rows[1]?.map(textOf)).toEqual(['only', '', '']);
  });

  it('reads an escaped pipe inside a cell', () => {
    const table = first('| A |\n| --- |\n| x \\| y |') as Extract<BlockNode, { type: 'table' }>;
    expect(textOf(table.rows[0]?.[0] ?? [])).toBe('x | y');
  });

  it('does not make a table from a line with a pipe and no separator', () => {
    expect(first('a | b\nc | d').type).toBe('paragraph');
  });
});

describe('markdownParse: inline', () => {
  it('reads bold, italic, code and their nesting', () => {
    const nodes = parseInline('a **bold *and italic*** b `c*d` _e_');
    expect(nodes.map((n) => n.type)).toEqual(['text', 'strong', 'text', 'code', 'text', 'em']);
    const strong = nodes[1] as Extract<InlineNode, { type: 'strong' }>;
    expect(strong.children.map((n) => n.type)).toEqual(['text', 'em']);
  });

  it('leaves unmatched markers and snake_case as text', () => {
    expect(textOf(parseInline('2 * 3 and snake_case_word and **open'))).toBe(
      '2 * 3 and snake_case_word and **open',
    );
    expect(parseInline('snake_case_word')).toEqual([{ type: 'text', value: 'snake_case_word' }]);
  });

  it('honours backslash escapes', () => {
    expect(parseInline('\\*not italic\\* \\[x\\](https://a.example)')).toEqual([
      { type: 'text', value: '*not italic* [x](https://a.example)' },
    ]);
  });

  it('reads the two contact tokens as nodes, and no other braces', () => {
    const nodes = parseInline('Write to {{privacy_contact}} or {{youth_contact}} not {{other}}');
    expect(
      nodes.filter((n) => n.type === 'contact').map((n) => (n as { which: string }).which),
    ).toEqual(['privacy', 'youth']);
    expect(textOf(nodes)).toContain('{{other}}');
  });

  it('does not turn a token inside code into a contact', () => {
    expect(parseInline('`{{privacy_contact}}`')).toEqual([
      { type: 'code', value: '{{privacy_contact}}' },
    ]);
  });

  it('reads links and keeps the label formatting', () => {
    const [link] = parseInline('[**bold** label](https://example.invalid/a "title")');
    expect(link).toMatchObject({ type: 'link', href: 'https://example.invalid/a', external: true });
    const relative = parseInline('[t](/legal/terms#changes)')[0];
    expect(relative).toMatchObject({ type: 'link', href: '/legal/terms#changes', external: false });
  });

  it('shows the alt text of an image and never makes a link or an image of it', () => {
    expect(parseInline('![the alt](https://example.invalid/x.png)')).toEqual([
      { type: 'text', value: 'the alt' },
    ]);
  });

  it('keeps raw HTML as literal text', () => {
    const html =
      '<script>alert(1)</script> <img src=x onerror=alert(1)> <a href="https://x.example">y</a>';
    expect(parseInline(html)).toEqual([{ type: 'text', value: html }]);
  });
});

describe('markdownParse: link allowlist', () => {
  it.each([
    'https://example.invalid/path?x=1#h',
    'HTTPS://example.invalid',
    'mailto:someone@example.invalid',
    'mailto:someone@example.invalid?subject=Hello',
    '/legal',
    '/legal/privacy',
    '/legal/privacy?lang=bg#what-we-keep',
  ])('accepts %s', (href) => {
    expect(safeHref(href)).not.toBeNull();
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html;base64,PHNjcmlwdD4=',
    'vbscript:msgbox(1)',
    '//evil.example/x',
    'file:///etc/passwd',
    'http://example.invalid',
    'ftp://example.invalid',
    'https://user:pass@example.invalid',
    'https://',
    'https://exa mple.invalid',
    'https://example.invalid/"onmouseover="x',
    '/other/page',
    '/legalx',
    '/legal/../admin',
    '/legal/a b',
    'mailto:',
    'mailto:nobody',
    '#top',
    'relative/path',
    '',
    '\\\\host\\share',
  ])('rejects %j', (href) => {
    expect(safeHref(href)).toBeNull();
  });

  it('writes a rejected link out as literal source text', () => {
    expect(parseInline('[x](javascript:alert(1)) after')).toEqual([
      { type: 'text', value: '[x](javascript:alert(1)) after' },
    ]);
    expect(parseInline('[x](data:text/html,hi)')).toEqual([
      { type: 'text', value: '[x](data:text/html,hi)' },
    ]);
  });
});

describe('markdownParse: size and speed', () => {
  const block = [
    '## Heading **bold** and *italic*',
    '',
    'Paragraph with a [link](https://example.invalid/x), `code` and {{privacy_contact}}.',
    '',
    '- item one',
    '  - sub item',
    '- item two',
    '',
    '| A | B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '> quote',
    '',
  ].join('\n');

  it('parses a 1 MB document in under a second', () => {
    const source = block.repeat(Math.ceil((1024 * 1024) / block.length));
    expect(source.length).toBeGreaterThanOrEqual(1024 * 1024);
    const start = performance.now();
    const parsed = parseMarkdown(source);
    const elapsed = performance.now() - start;
    expect(parsed.blocks.length).toBeGreaterThan(10_000);
    expect(elapsed).toBeLessThan(1000);
  });

  it.each([
    ['one huge paragraph of unmatched emphasis', '**a '.repeat(300_000)],
    ['one huge paragraph of brackets', '['.repeat(1_000_000)],
    ['one huge line of backticks', '`'.repeat(1_000_000)],
    ['a huge list', '- x\n'.repeat(200_000)],
    ['deep quotes', '> '.repeat(200_000)],
    ['many short lines in a paragraph', 'word\n'.repeat(200_000)],
  ])('stays fast on %s', (_name, source) => {
    const start = performance.now();
    parseMarkdown(source);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
