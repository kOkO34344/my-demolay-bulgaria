import { describe, expect, it } from 'vitest';

import { renderAuditAlert, renderCheckpointEmail, renderJobAlert } from './checkpointMessage.ts';

const head = { date: '2026-12-22', seq: 42, rowHash: 'ab'.repeat(32), chainOk: true };

describe('checkpoint and alert emails', () => {
  it('carries the date and the entry number in the subject', () => {
    const { subject } = renderCheckpointEmail(head);
    expect(subject).toContain('2026-12-22');
    expect(subject).toContain('42');
  });

  it('holds the head of the log in both languages', () => {
    const { text, html } = renderCheckpointEmail(head);
    for (const part of [head.rowHash, 'Хеш', 'Hash', 'успешна', 'passed']) {
      expect(text).toContain(part);
      expect(html).toContain(part);
    }
    expect(html).toContain('lang="bg"');
    expect(html).toContain('lang="en"');
  });

  it('says so when the chain check failed', () => {
    const { text } = renderCheckpointEmail({ ...head, chainOk: false });
    expect(text).toContain('неуспешна');
    expect(text).toContain('failed');
  });

  it('leaves no placeholder and no address in any message', () => {
    const messages = [
      renderCheckpointEmail(head),
      renderAuditAlert({ date: head.date, seq: 7 }),
      renderJobAlert({ job: 'purge', date: head.date }),
    ];
    for (const message of messages) {
      const all = `${message.subject}\n${message.text}\n${message.html}`;
      expect(all).not.toContain('{{');
      expect(all).not.toMatch(/\S@\S+\.\w+|\+359/);
    }
  });

  it('names the entry and the job in the alerts', () => {
    expect(renderAuditAlert({ date: head.date, seq: 7 }).text).toContain('7');
    expect(renderJobAlert({ job: 'purge', date: head.date }).subject).toContain('purge');
  });
});
