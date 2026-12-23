import { describe, expect, it } from 'vitest';

import { labelMessage, writtenReason } from './messageLabels';

const key = (k: string, params: Record<string, string>) => ({
  kind: 'key' as const,
  key: k,
  params,
});

describe('labelMessage', () => {
  it('turns codes and times into texts in both languages', () => {
    const message = labelMessage(
      key('messages.audit.specialAssignmentCreated', {
        permission: 'event.create',
        end: '2027-06-30T12:00:00.000Z',
        name: 'chapter',
      }),
    );
    expect(message).toMatchObject({
      params: {
        end: { en: '30 June 2027', bg: '30 юни 2027 г.' },
        name: 'chapter',
      },
    });
    const permission = message.kind === 'key' ? message.params?.permission : undefined;
    expect(JSON.stringify(permission)).not.toContain('event.create');
    expect(permission).toHaveProperty('bg');
  });

  it('reads an account status only in its own summary', () => {
    const changed = labelMessage(
      key('messages.audit.memberStatusChanged', { status: 'suspended' }),
    );
    expect(changed).toMatchObject({ params: { status: { en: 'Suspended' } } });
    expect(labelMessage(key('other.key', { status: 'suspended' }))).toMatchObject({
      params: { status: 'suspended' },
    });
  });

  it('reads the reason a mapping change leaves, and hides it where a person writes', () => {
    const removed = (reason: string) => labelMessage(key('messages.audit.roleRemoved', { reason }));
    expect(removed('mapping_changed')).toMatchObject({
      params: {
        reason: {
          en: 'the position or its mapping changed',
          bg: 'длъжността или съответствието ѝ се промени',
        },
      },
    });
    expect(removed('Rotation')).toMatchObject({ params: { reason: 'Rotation' } });
    expect(['mapping_changed', 'account_locked', 'Rotation', null].map(writtenReason)).toEqual([
      null,
      null,
      'Rotation',
      null,
    ]);
  });

  it('leaves unknown codes, other texts and literal messages as they are', () => {
    const params = {
      role: 'new_role',
      scope: 'x',
      permission: 'y',
      end: 'soon',
      reason: 'chapter',
    };
    expect(labelMessage(key('k', params))).toEqual(key('k', params));
    const literal = { kind: 'text' as const, text: { en: 'chapter', bg: 'chapter' } };
    expect(labelMessage(literal)).toBe(literal);
  });
});
