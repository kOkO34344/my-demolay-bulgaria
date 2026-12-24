/**
 * A small, dependency-free parser for a RESTRICTED subset of Markdown (M2i.3, decision C1).
 *
 * It turns text into a plain data tree (no React, no HTML). Anything outside the subset stays
 * literal text, so raw HTML (`<script>`, `<img onerror=…>`, `<a href=…>`), entities, autolinks and
 * images can never become elements: the renderer (safeMarkdown.tsx) only ever builds elements from
 * the node types below, and React escapes every string.
 *
 * Supported: headings 1 to 4 (slug ids), paragraphs, **bold**, *italic*, `code`, ordered and
 * unordered lists (two levels), blockquotes, horizontal rules, pipe tables, links, hard line breaks
 * and the two contact tokens. Links: only `https:`, `mailto:` and relative `/legal/…` are links;
 * everything else (`javascript:`, `data:`, `vbscript:`, `//host`, `file:`, …) is written out as
 * the literal source text. Images are not rendered: the alt text is shown.
 *
 * Performance: block parsing is linear. Inline emphasis search is quadratic in the worst case, so a
 * single paragraph or table cell longer than `MAX_INLINE_LENGTH` characters is kept as plain text.
 */

export type ContactToken = 'privacy' | 'youth';

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; children: InlineNode[] }
  | { type: 'code'; value: string }
  | { type: 'link'; href: string; external: boolean; children: InlineNode[] }
  | { type: 'br' }
  | { type: 'contact'; which: ContactToken };

export interface ListItemNode {
  children: InlineNode[];
  /** A nested list (second level only). */
  sublist?: ListNode;
}

export interface ListNode {
  type: 'list';
  ordered: boolean;
  items: ListItemNode[];
}

export type TableAlign = 'left' | 'center' | 'right' | null;

export type BlockNode =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; id: string; children: InlineNode[] }
  | { type: 'paragraph'; children: InlineNode[] }
  | ListNode
  | { type: 'blockquote'; children: BlockNode[] }
  | { type: 'hr' }
  | {
      type: 'table';
      align: TableAlign[];
      head: InlineNode[][];
      rows: InlineNode[][][];
    };

export interface HeadingInfo {
  level: 1 | 2 | 3 | 4;
  id: string;
  text: string;
}

export interface ParsedMarkdown {
  blocks: BlockNode[];
  headings: HeadingInfo[];
}

export const MAX_INLINE_LENGTH = 5000;
const MAX_BLOCK_DEPTH = 4;
const MAX_INLINE_DEPTH = 4;

export const CONTACT_TOKEN_TEXT: Record<ContactToken, string> = {
  privacy: '{{privacy_contact}}',
  youth: '{{youth_contact}}',
};

const ESCAPABLE = /[\\`*_{}[\]()#+.!|>~<"'&:/@$%^=;,?-]/;

/** Link target rules. Returns the validated href, or null when the target is not a link. */
export function safeHref(raw: string): { href: string; external: boolean } | null {
  const href = raw.trim();
  if (href.length === 0 || href.length > 2000) return null;
  // Whitespace, control characters, angle brackets, quotes, backslashes and braces never appear in a
  // target we accept (this also rejects tab or newline tricks such as "java\tscript:").
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f<>"'`\\{}]/.test(href)) return null;
  if (/^https:\/\//i.test(href)) {
    try {
      const url = new URL(href);
      if (url.protocol !== 'https:' || url.hostname === '') return null;
      if (url.username !== '' || url.password !== '') return null;
    } catch {
      return null;
    }
    return { href, external: true };
  }
  if (/^mailto:[^@?#/]+@[^@?#/]+(\?[^#]*)?$/i.test(href)) return { href, external: true };
  if (/^\/legal(\/[A-Za-z0-9_-]*)?(\?[A-Za-z0-9=&_%-]*)?(#[\p{L}\p{N}_-]*)?$/u.test(href)) {
    return { href, external: false };
  }
  return null;
}

/** "Data protection (GDPR)" -> "data-protection-gdpr". Letters of any script are kept. */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug.slice(0, 80) : 'section';
}

const RESERVED_IDS = new Set(['main-content', 'root']);

// ---------------------------------------------------------------------------------------------
// Inline

function plainText(nodes: InlineNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'code':
          return node.value;
        case 'strong':
        case 'em':
        case 'link':
          return plainText(node.children);
        case 'br':
          return ' ';
        case 'contact':
          return CONTACT_TOKEN_TEXT[node.which];
      }
    })
    .join('');
}

function pushText(out: InlineNode[], value: string): void {
  if (value === '') return;
  const last = out[out.length - 1];
  if (last?.type === 'text') last.value += value;
  else out.push({ type: 'text', value });
}

/** Splits plain text on the two contact tokens. */
function pushTextWithTokens(out: InlineNode[], value: string): void {
  const re = /\{\{(privacy|youth)_contact\}\}/g;
  let last = 0;
  for (const match of value.matchAll(re)) {
    pushText(out, value.slice(last, match.index));
    out.push({ type: 'contact', which: match[1] as ContactToken });
    last = match.index + match[0].length;
  }
  pushText(out, value.slice(last));
}

/** Index of the `]` that closes the `[` at `open`, or -1. Nested brackets balance. */
function findBracketEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') i += 1;
    else if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** `(target "title")` starting at `open`; returns the target and the index after `)`. */
function readParenTarget(text: string, open: number): { target: string; end: number } | null {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\n') return null;
    if (ch === '\\') i += 1;
    else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        let target = text.slice(open + 1, i).trim();
        // An optional title after the target is ignored: `[a](https://x.example "title")`.
        target = target.replace(/\s+"[^"]*"$/, '');
        return { target, end: i + 1 };
      }
    }
  }
  return null;
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

export function parseInline(text: string, depth = 0): InlineNode[] {
  const out: InlineNode[] = [];
  if (text.length > MAX_INLINE_LENGTH || depth > MAX_INLINE_DEPTH) {
    pushTextWithTokens(out, text);
    return out;
  }
  let buffer = '';
  const flush = () => {
    pushTextWithTokens(out, buffer);
    buffer = '';
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;

    if (ch === '\\') {
      const next = text[i + 1];
      if (next === '\n') {
        flush();
        out.push({ type: 'br' });
        i += 2;
        continue;
      }
      if (next !== undefined && ESCAPABLE.test(next)) {
        buffer += next;
        i += 2;
        continue;
      }
      buffer += ch;
      i += 1;
      continue;
    }

    if (ch === '\n') {
      // Two or more trailing spaces make a hard break; otherwise a line break is a space.
      const trailing = / {2,}$/.exec(buffer);
      if (trailing) {
        buffer = buffer.slice(0, trailing.index);
        flush();
        out.push({ type: 'br' });
      } else {
        buffer += ' ';
      }
      i += 1;
      continue;
    }

    if (ch === '`') {
      let run = 1;
      while (text[i + run] === '`') run += 1;
      const fence = '`'.repeat(run);
      const close = text.indexOf(fence, i + run);
      if (close !== -1) {
        flush();
        out.push({ type: 'code', value: text.slice(i + run, close).trim() });
        i = close + run;
        continue;
      }
      buffer += fence;
      i += run;
      continue;
    }

    if (ch === '!' && text[i + 1] === '[') {
      // Images are never rendered: show the alt text.
      const end = findBracketEnd(text, i + 1);
      if (end !== -1 && text[end + 1] === '(') {
        const target = readParenTarget(text, end + 1);
        if (target) {
          buffer += text.slice(i + 2, end);
          i = target.end;
          continue;
        }
      }
      buffer += ch;
      i += 1;
      continue;
    }

    if (ch === '[') {
      const end = findBracketEnd(text, i);
      if (end !== -1 && text[end + 1] === '(') {
        const target = readParenTarget(text, end + 1);
        if (target) {
          const safe = safeHref(target.target);
          if (safe) {
            flush();
            out.push({
              type: 'link',
              href: safe.href,
              external: safe.external,
              children: parseInline(text.slice(i + 1, end), depth + 1),
            });
          } else {
            // Not an allowed link: keep the source as literal text.
            buffer += text.slice(i, target.end);
          }
          i = target.end;
          continue;
        }
      }
      buffer += ch;
      i += 1;
      continue;
    }

    if (ch === '*' || ch === '_') {
      const double = text[i + 1] === ch;
      const delimiter = double ? ch + ch : ch;
      const afterOpen = text[i + delimiter.length];
      const canOpen =
        afterOpen !== undefined &&
        !/\s/.test(afterOpen) &&
        !(ch === '_' && isWordChar(text[i - 1])) &&
        afterOpen !== ch;
      if (canOpen) {
        let from = i + delimiter.length;
        let found = -1;
        while (from < text.length) {
          const at = text.indexOf(delimiter, from);
          if (at === -1) break;
          const before = text[at - 1];
          const after = text[at + delimiter.length];
          const closes =
            before !== undefined &&
            !/\s/.test(before) &&
            before !== '\\' &&
            !(ch === '_' && isWordChar(after)) &&
            (double || after !== ch);
          if (closes && at > i + delimiter.length) {
            found = at;
            // "***" ends "**" and leaves the last "*" to the inner emphasis.
            while (double && text[found + 2] === ch) found += 1;
            break;
          }
          from = at + 1;
        }
        if (found !== -1) {
          flush();
          const children = parseInline(text.slice(i + delimiter.length, found), depth + 1);
          out.push({ type: double ? 'strong' : 'em', children });
          i = found + delimiter.length;
          continue;
        }
      }
      buffer += delimiter;
      i += delimiter.length;
      continue;
    }

    buffer += ch;
    i += 1;
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------------------------
// Blocks

const HEADING = /^ {0,3}(#{1,4})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const TABLE_SEPARATOR = /^ *\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *$/;
const BLOCKQUOTE = /^ {0,3}>[ ]?(.*)$/;

function isBlank(line: string): boolean {
  return line.trim() === '';
}

/** Splits a table row on `|` that are not escaped. */
function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < row.length; i += 1) {
    const ch = row[i] as string;
    if (ch === '\\' && row[i + 1] === '|') {
      cell += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += ch;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function startsBlock(line: string): boolean {
  return HEADING.test(line) || HR.test(line) || BLOCKQUOTE.test(line) || LIST_ITEM.test(line);
}

function startsTable(lines: string[], at: number): boolean {
  const next = lines[at + 1];
  return (
    (lines[at] as string).includes('|') &&
    next !== undefined &&
    next.includes('|') &&
    TABLE_SEPARATOR.test(next)
  );
}

function parseList(lines: string[], start: number): { node: ListNode; next: number } {
  const first = LIST_ITEM.exec(lines[start] as string) as RegExpExecArray;
  const node: ListNode = { type: 'list', ordered: /\d/.test(first[2] as string), items: [] };
  let current: ListItemNode | null = null;
  let currentText = '';
  let subText: string[] = [];
  let subOrdered = false;

  const closeItem = () => {
    if (!current) return;
    current.children = parseInline(currentText);
    if (subText.length > 0) {
      current.sublist = {
        type: 'list',
        ordered: subOrdered,
        items: subText.map((text) => ({ children: parseInline(text) })),
      };
    }
    node.items.push(current);
    current = null;
    currentText = '';
    subText = [];
  };

  let i = start;
  for (; i < lines.length; i += 1) {
    const line = lines[i] as string;
    if (isBlank(line)) {
      // A blank line ends the list unless another list item follows.
      const next = lines[i + 1];
      if (next !== undefined && LIST_ITEM.test(next) && !HR.test(next)) continue;
      break;
    }
    if (HR.test(line)) break;
    const item = LIST_ITEM.exec(line);
    if (item) {
      const indent = (item[1] as string).replace(/\t/g, '    ').length;
      const ordered = /\d/.test(item[2] as string);
      if (indent >= 2 && current) {
        // Second level; deeper levels are folded into the second.
        if (subText.length === 0) subOrdered = ordered;
        subText.push(item[3] as string);
        continue;
      }
      if (ordered !== node.ordered) break;
      closeItem();
      current = { children: [] };
      currentText = item[3] as string;
      continue;
    }
    if (/^ {2,}\S/.test(line) && current) {
      // A continuation line belongs to the latest item (or its latest sub-item).
      if (subText.length > 0) subText[subText.length - 1] += ` ${line.trim()}`;
      else currentText += `\n${line.trim()}`;
      continue;
    }
    break;
  }
  closeItem();
  return { node, next: i };
}

function parseBlocks(
  lines: string[],
  depth: number,
  ids: Map<string, number>,
  headings: HeadingInfo[],
): BlockNode[] {
  const blocks: BlockNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;
    if (isBlank(line)) {
      i += 1;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const level = (heading[1] as string).length as 1 | 2 | 3 | 4;
      const children = parseInline(heading[2] as string);
      const text = plainText(children);
      const base = slugify(text);
      const seen = ids.get(base) ?? 0;
      ids.set(base, seen + 1);
      let id = seen === 0 ? base : `${base}-${seen + 1}`;
      if (RESERVED_IDS.has(id)) id = `${id}-section`;
      blocks.push({ type: 'heading', level, id, children });
      headings.push({ level, id, text });
      i += 1;
      continue;
    }

    if (HR.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    if (BLOCKQUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length) {
        const match = BLOCKQUOTE.exec(lines[i] as string);
        if (!match) break;
        inner.push(match[1] as string);
        i += 1;
      }
      if (depth >= MAX_BLOCK_DEPTH) {
        blocks.push({
          type: 'paragraph',
          children: [{ type: 'text', value: inner.join(' ').trim() }],
        });
      } else {
        blocks.push({ type: 'blockquote', children: parseBlocks(inner, depth + 1, ids, headings) });
      }
      continue;
    }

    if (startsTable(lines, i)) {
      const head = splitRow(line);
      const alignRow = splitRow(lines[i + 1] as string);
      if (head.length === alignRow.length) {
        const align = alignRow.map((cell): TableAlign => {
          const left = cell.startsWith(':');
          const right = cell.endsWith(':');
          return left && right ? 'center' : right ? 'right' : left ? 'left' : null;
        });
        const rows: InlineNode[][][] = [];
        i += 2;
        while (
          i < lines.length &&
          !isBlank(lines[i] as string) &&
          (lines[i] as string).includes('|')
        ) {
          const cells = splitRow(lines[i] as string);
          rows.push(head.map((_, index) => parseInline(cells[index] ?? '')));
          i += 1;
        }
        blocks.push({ type: 'table', align, head: head.map((cell) => parseInline(cell)), rows });
        continue;
      }
    }

    if (LIST_ITEM.test(line)) {
      const { node, next } = parseList(lines, i);
      blocks.push(node);
      i = next;
      continue;
    }

    // Paragraph: consecutive lines up to a blank line or the start of another block.
    const paragraph: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] as string;
      if (isBlank(next) || startsBlock(next) || startsTable(lines, i)) break;
      paragraph.push(next);
      i += 1;
    }
    const joined = paragraph
      .map((text, index) => (index === paragraph.length - 1 ? text.trim() : text.trimStart()))
      .join('\n');
    blocks.push({ type: 'paragraph', children: parseInline(joined) });
  }
  return blocks;
}

export function parseMarkdown(source: string): ParsedMarkdown {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const headings: HeadingInfo[] = [];
  const blocks = parseBlocks(lines, 0, new Map(), headings);
  return { blocks, headings };
}
