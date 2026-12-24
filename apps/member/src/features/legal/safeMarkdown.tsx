import { Fragment, useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';

import { cn } from '@/lib/utils';

import type { LegalContacts } from './legalContact';
import {
  parseMarkdown,
  type BlockNode,
  type InlineNode,
  type ListNode,
  type ParsedMarkdown,
  type TableAlign,
} from './markdownParse';

/**
 * Renders the restricted Markdown subset (see markdownParse.ts) as React elements.
 *
 * Elements are created only from the node types of the parser; every string reaches the DOM as a
 * text node. There is no raw-HTML path anywhere in this feature (a test greps the sources for the
 * React and DOM APIs that would give one).
 */

export interface SafeMarkdownProps {
  source: string;
  /** Values for {{privacy_contact}} and {{youth_contact}}. */
  contacts: LegalContacts;
  /** Shown instead of a contact token when its address is unset or malformed. */
  contactFallback: string;
  /** Document headings 1 to 4 render as h(level + offset), at most h6. Default 2: the page owns h2. */
  headingOffset?: number;
  /** Accessible name of a scrollable table. */
  tableLabel?: string;
  /** An already parsed document (the page parses once for its table of contents). */
  parsed?: ParsedMarkdown;
  /** The language of the text, set as `lang` on the wrapper. */
  lang?: string;
  className?: string;
}

interface Context {
  contacts: LegalContacts;
  contactFallback: string;
  offset: number;
  tableLabel: string | undefined;
}

const ALIGN_CLASS: Record<Exclude<TableAlign, null>, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

const HEADING_CLASS: Record<number, string> = {
  1: 'mt-8 text-xl font-semibold',
  2: 'mt-6 text-lg font-semibold',
  3: 'mt-5 text-base font-semibold',
  4: 'mt-4 text-base font-medium',
};

function renderInline(nodes: InlineNode[], ctx: Context): ReactNode {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return <Fragment key={index}>{node.value}</Fragment>;
      case 'strong':
        return <strong key={index}>{renderInline(node.children, ctx)}</strong>;
      case 'em':
        return <em key={index}>{renderInline(node.children, ctx)}</em>;
      case 'code':
        return (
          <code key={index} className="rounded bg-muted px-1 py-0.5 text-[0.9em]">
            {node.value}
          </code>
        );
      case 'br':
        return <br key={index} />;
      case 'link':
        return node.external ? (
          <a
            key={index}
            href={node.href}
            target={node.href.startsWith('mailto:') ? undefined : '_blank'}
            rel="noopener noreferrer"
            className="underline underline-offset-2"
          >
            {renderInline(node.children, ctx)}
          </a>
        ) : (
          <Link key={index} to={node.href} className="underline underline-offset-2">
            {renderInline(node.children, ctx)}
          </Link>
        );
      case 'contact': {
        const address = ctx.contacts[node.which];
        return address ? (
          <a key={index} href={`mailto:${address}`} className="underline underline-offset-2">
            {address}
          </a>
        ) : (
          <Fragment key={index}>{ctx.contactFallback}</Fragment>
        );
      }
    }
  });
}

function renderList(list: ListNode, ctx: Context, key: number | string, nested = false): ReactNode {
  const Tag = list.ordered ? 'ol' : 'ul';
  return (
    <Tag
      key={key}
      className={cn(
        'ps-6',
        list.ordered ? 'list-decimal' : 'list-disc',
        nested ? 'mt-1' : 'my-3',
        'space-y-1',
      )}
    >
      {list.items.map((item, index) => (
        <li key={index}>
          {renderInline(item.children, ctx)}
          {item.sublist ? renderList(item.sublist, ctx, 'sub', true) : null}
        </li>
      ))}
    </Tag>
  );
}

function renderBlocks(blocks: BlockNode[], ctx: Context): ReactNode {
  return blocks.map((block, index) => {
    switch (block.type) {
      case 'heading': {
        const level = Math.min(6, block.level + ctx.offset);
        const Tag = `h${level}` as 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
        return (
          <Tag key={index} id={block.id} className={cn('scroll-mt-20', HEADING_CLASS[block.level])}>
            {renderInline(block.children, ctx)}
          </Tag>
        );
      }
      case 'paragraph':
        return (
          <p key={index} className="my-3 leading-relaxed">
            {renderInline(block.children, ctx)}
          </p>
        );
      case 'list':
        return renderList(block, ctx, index);
      case 'blockquote':
        return (
          <blockquote key={index} className="my-3 border-s-4 ps-4 text-muted-foreground">
            {renderBlocks(block.children, ctx)}
          </blockquote>
        );
      case 'hr':
        return <hr key={index} className="my-6 border-border" />;
      case 'table':
        return (
          <div
            key={index}
            className="my-4 overflow-x-auto"
            // A keyboard user needs to be able to scroll a wide table.
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            role="region"
            aria-label={ctx.tableLabel}
          >
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr>
                  {block.head.map((cell, column) => (
                    <th
                      key={column}
                      scope="col"
                      className={cn(
                        'border-b px-3 py-2 font-semibold',
                        ALIGN_CLASS[block.align[column] ?? 'left'],
                      )}
                    >
                      {renderInline(cell, ctx)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, column) => (
                      <td
                        key={column}
                        className={cn(
                          'border-b px-3 py-2 align-top',
                          ALIGN_CLASS[block.align[column] ?? 'left'],
                        )}
                      >
                        {renderInline(cell, ctx)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

export function SafeMarkdown({
  source,
  contacts,
  contactFallback,
  headingOffset = 2,
  tableLabel,
  parsed,
  lang,
  className,
}: SafeMarkdownProps) {
  const document = useMemo(() => parsed ?? parseMarkdown(source), [parsed, source]);
  const ctx: Context = { contacts, contactFallback, offset: headingOffset, tableLabel };
  return (
    <div lang={lang} className={cn('break-words', className)}>
      {renderBlocks(document.blocks, ctx)}
    </div>
  );
}
