import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import { childClaims, parentSignsUp } from '../minorTesting';
import { LinkParentDialog } from './LinkParentDialog';

function renderDialog(childId: string, lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(
    <LinkParentDialog
      childId={childId}
      candidates={[]}
      onClose={() => undefined}
      onLinked={() => undefined}
    />,
    { persona: 'sysadmin', lang },
  );
}

describe('LinkParentDialog', () => {
  it('links an active parent from the roster to a second, pending child', async () => {
    const first = await childClaims('minor15', 'parent.fifteen@example.test');
    const { parentId } = await parentSignsUp(first.childId, 'parent.fifteen@example.test');
    // The first child was approved: the parent is active and no longer in the pending list.
    db.update('users', parentId, (u) => ({ ...u, status: 'active' }));
    const second = await childClaims('minor13', 'parent.thirteen@example.test');
    const { user } = renderDialog(second.childId);
    const dialog = await screen.findByRole('dialog', { name: 'Link an existing parent' });
    const option = await within(dialog).findByRole('radio', { name: /Parent Example/ });
    await user.click(option);
    await user.click(within(dialog).getByRole('button', { name: 'Link parent' }));
    await screen.findAllByText('Parent linked.');
    expect(db.require('members', parentId, 'member').linkedMemberIds).toContain(second.childId);
  });

  it.each(['en', 'bg'] as const)('is axe clean in %s', async (lang) => {
    const { childId } = await childClaims('minor15', 'parent.fifteen@example.test');
    renderDialog(childId, lang);
    const dialog = await screen.findByRole('dialog');
    expect(summarizeViolations(await axeViolations(dialog))).toEqual([]);
  });
});
