/** Turning templates and database params into text and HTML emails. */
import { pickLocalized, type Language, type Localized } from './locale.ts';

function isLocalized(value: unknown): value is Localized {
  return typeof value === 'object' && value !== null && 'en' in value && 'bg' in value;
}

function paramText(value: unknown, language: Language): string {
  if (isLocalized(value)) return pickLocalized(value, language);
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/**
 * Replaces `{{name}}`. A param that is an `{en,bg}` object is read in the member's language. The
 * result is plain text: escape it (`escapeHtml`, or `wrapEmail`) before it goes into HTML.
 */
export function interpolate(
  template: string,
  params: Record<string, unknown>,
  language: Language,
): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) =>
    paramText(Object.hasOwn(params, name) ? params[name] : undefined, language),
  );
}

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);
}

/** The key with its plural suffix (`_one` or `_other`, the app's i18n convention). */
export function plural(key: string, count: number, language: Language): string {
  return `${key}_${new Intl.PluralRules(language).select(count) === 'one' ? 'one' : 'other'}`;
}

export interface EmailLink {
  label: string;
  url: string;
}

/** One language block of an email. */
export interface EmailBlock {
  lang: Language;
  paragraphs: string[];
  code?: { label: string; value: string };
  button?: EmailLink;
  footer: string[];
  /** A link under the footer text, for example to the notification settings. */
  footerLink?: EmailLink;
}

export interface EmailInput extends EmailBlock {
  subject: string;
  preheader: string;
  /** A second language below the first (the invitation is bilingual). */
  alternate?: EmailBlock;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

// Colours and fonts from docs/DESIGN-SYSTEM.md: oxford, ink, gold, paper, white and line.
const OXFORD = '#1E4488';
const INK = '#1B365F';
const GOLD = '#FFCF00';
const PAPER = '#F5F7FA';
const WHITE = '#FFFFFF';
const LINE = '#D9DFEA';
const FONT = 'Lato, Arial, Helvetica, sans-serif';
const BRAND = 'My DeMolay Bulgaria';

/** A header value may not carry line breaks. */
function singleLine(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').trim();
}

function safeUrl(url: string): string {
  if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Error('email link must be an http(s) URL');
  return url;
}

function blockHtml(block: EmailBlock): string {
  const parts = block.paragraphs.map(
    (p) => `<p style="margin:0 0 16px">${escapeHtml(p).replaceAll('\n', '<br>')}</p>`,
  );
  if (block.code) {
    parts.push(
      `<p style="margin:0 0 4px">${escapeHtml(block.code.label)}</p>`,
      `<p style="margin:0 0 16px;font-size:28px;font-weight:700;letter-spacing:6px">${escapeHtml(block.code.value)}</p>`,
    );
  }
  if (block.button) {
    const url = escapeHtml(safeUrl(block.button.url));
    parts.push(
      `<p style="margin:0 0 16px"><a href="${url}" style="display:inline-block;padding:14px 24px;background:${GOLD};color:${INK};font-weight:700;text-decoration:none;border-radius:6px">${escapeHtml(block.button.label)}</a></p>`,
      `<p style="margin:0 0 16px;font-size:14px;word-break:break-all"><a href="${url}" style="color:${OXFORD}">${url}</a></p>`,
    );
  }
  const footer = block.footer.map((f) => `<p style="margin:0 0 8px">${escapeHtml(f)}</p>`);
  if (block.footerLink) {
    const url = escapeHtml(safeUrl(block.footerLink.url));
    footer.push(
      `<p style="margin:0 0 8px"><a href="${url}" style="color:${OXFORD}">${escapeHtml(block.footerLink.label)}</a></p>`,
    );
  }
  parts.push(
    `<div style="margin-top:24px;padding-top:16px;border-top:1px solid ${LINE};font-size:14px">${footer.join('')}</div>`,
  );
  return `<div lang="${block.lang}">${parts.join('')}</div>`;
}

function blockText(block: EmailBlock): string {
  const parts = [...block.paragraphs];
  if (block.code) parts.push(`${block.code.label}: ${block.code.value}`);
  if (block.button) parts.push(`${block.button.label}: ${safeUrl(block.button.url)}`);
  parts.push('--', ...block.footer);
  if (block.footerLink) {
    parts.push(`${block.footerLink.label}: ${safeUrl(block.footerLink.url)}`);
  }
  return parts.join('\n\n');
}

export function wrapEmail(input: EmailInput): RenderedEmail {
  const subject = singleLine(input.subject);
  const blocks = input.alternate ? [input, input.alternate] : [input];
  const body = blocks
    .map(blockHtml)
    .join(`<hr style="border:0;border-top:2px solid ${GOLD};margin:24px 0">`);
  const html = [
    '<!doctype html>',
    `<html lang="${input.lang}">`,
    `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>`,
    `<body style="margin:0;padding:0;background:${PAPER};font-family:${FONT};color:${INK};line-height:1.7">`,
    `<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(input.preheader)}</div>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${WHITE};border:1px solid ${LINE}">`,
    `<tr><td style="background:${OXFORD};color:${WHITE};padding:16px 24px;font-weight:700">${BRAND}</td></tr>`,
    // Long words (a hash, a pasted address) must wrap, or a phone scrolls sideways.
    `<tr><td style="padding:24px;overflow-wrap:anywhere;word-break:break-word">${body}</td></tr>`,
    '</table></td></tr></table></body></html>',
  ].join('\n');
  return { subject, text: blocks.map(blockText).join('\n\n'), html };
}
