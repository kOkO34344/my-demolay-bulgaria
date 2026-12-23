/**
 * The emails of the scheduled jobs: the external copy of an audit checkpoint and the two alerts.
 * Their readers are the owner's mailboxes, not members, so there is no language to ask for: each
 * message is Bulgarian with English under it. They hold no names and no counts of people.
 */
import type { Language, Localized } from './locale.ts';
import { wrapEmail, type EmailBlock, type RenderedEmail } from './render.ts';
import { renderSystem, type SystemKey, type SystemTemplates } from './templates.ts';

const CHAIN_RESULT: Record<'ok' | 'broken', Localized> = {
  ok: { bg: 'успешна', en: 'passed' },
  broken: { bg: 'неуспешна', en: 'failed' },
};

function bilingual<K extends SystemKey>(
  key: K,
  params: Record<string, unknown>,
  paragraphs: (template: SystemTemplates[K]) => string[],
): RenderedEmail {
  const block = (language: Language) => {
    const template = renderSystem(key, language, params);
    const { subject, preheader, footer } = template as {
      subject: string;
      preheader: string;
      footer: string;
    };
    const content: EmailBlock = {
      lang: language,
      paragraphs: paragraphs(template),
      footer: [footer],
    };
    return { subject, preheader, content };
  };
  const bg = block('bg');
  return wrapEmail({
    ...bg.content,
    subject: bg.subject,
    preheader: bg.preheader,
    alternate: block('en').content,
  });
}

export interface CheckpointHead {
  /** `YYYY-MM-DD` (UTC). */
  date: string;
  seq: number;
  rowHash: string;
  chainOk: boolean;
}

/** The subject carries the date and the entry number, so a mailbox search finds a checkpoint. */
export function renderCheckpointEmail(head: CheckpointHead): RenderedEmail {
  return bilingual(
    'audit.checkpoint',
    { ...head, chainOk: CHAIN_RESULT[head.chainOk ? 'ok' : 'broken'] },
    (t) => [t.intro, t.entry, t.hash, t.chain],
  );
}

export function renderAuditAlert(params: { date: string; seq: number }): RenderedEmail {
  return bilingual('alert.audit', params, (t) => [t.intro]);
}

export function renderJobAlert(params: { job: string; date: string }): RenderedEmail {
  return bilingual('alert.job', params, (t) => [t.intro]);
}
