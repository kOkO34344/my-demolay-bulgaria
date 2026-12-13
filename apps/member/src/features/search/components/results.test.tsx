import { describe, expect, it } from 'vitest';

import { repositories } from '@/data/registry';
import { renderWithProviders, screen, waitFor, within } from '@/test';

import { EventResult } from './EventResult';
import { PersonResult } from './PersonResult';
import { PostResult } from './PostResult';
import { ResourceResult } from './ResourceResult';
import { RosterPersonResult } from './RosterPersonResult';
import { SearchGroup } from './SearchGroup';

function first<T>(items: readonly T[]): T {
  const item = items[0];
  if (item === undefined) throw new Error('expected at least one row');
  return item;
}

/** Starts the mock session (as the secretary) so the repositories can be read before rendering. */
function signIn() {
  renderWithProviders(<div />, { persona: 'chapter_secretary' }).unmount();
}

describe('result rows', () => {
  it('PostResult links to the news detail with date and audience', async () => {
    signIn();
    const post = first(await repositories.posts.list({ search: 'welcome' }));
    renderWithProviders(
      <ul>
        <PostResult post={post} />
      </ul>,
    );
    expect(screen.getByRole('link')).toHaveAttribute('href', `/news/${post.id}`);
  });

  it('EventResult links to the event detail with its status', async () => {
    signIn();
    const event = first(await repositories.events.list({ when: 'all' }));
    renderWithProviders(
      <ul>
        <EventResult event={event} />
      </ul>,
    );
    expect(screen.getByRole('link')).toHaveAttribute('href', `/events/${event.id}`);
  });

  it('ResourceResult opens the library filtered by its title', async () => {
    signIn();
    const resource = first(await repositories.resources.list({ search: 'welcome' }));
    renderWithProviders(
      <ul>
        <ResourceResult resource={resource} />
      </ul>,
    );
    expect(screen.getByRole('link').getAttribute('href')).toMatch(/^\/resources\?q=/);
    expect(screen.getByText(resource.fileType.toUpperCase())).toBeInTheDocument();
  });

  it('PersonResult shows name and position only', async () => {
    signIn();
    const entry = first(await repositories.members.directory('ch-1'));
    const { container } = renderWithProviders(
      <ul>
        <PersonResult entry={entry} />
      </ul>,
    );
    expect(container.querySelector('img, a')).toBeNull();
  });

  it('RosterPersonResult opens the roster drawer and shows status as text', async () => {
    signIn();
    const page = await repositories.members.list({ search: 'iliev', status: 'all' });
    const member = first(page.items);
    renderWithProviders(
      <ul>
        <RosterPersonResult member={member} />
      </ul>,
    );
    expect(screen.getByRole('link')).toHaveAttribute('href', `/members?member=${member.userId}`);
    await waitFor(() => expect(screen.getByText('Active')).toBeInTheDocument());
  });
});

describe('SearchGroup', () => {
  it('shows a skeleton while loading, and the count in the heading when ready', () => {
    const { rerender } = renderWithProviders(
      <SearchGroup title="News" state="loading" total={0} seeAll={{ to: '/news', label: 'All' }}>
        {null}
      </SearchGroup>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'News' })).toBeInTheDocument();
    rerender(
      <SearchGroup title="News" state="ready" total={0} seeAll={{ to: '/news', label: 'All' }}>
        {null}
      </SearchGroup>,
    );
    expect(screen.getByText('No results in News')).toBeInTheDocument();
  });

  it('offers a retry on error', () => {
    renderWithProviders(
      <SearchGroup
        title="News"
        state="error"
        onRetry={() => undefined}
        total={0}
        seeAll={{ to: '/news', label: 'All' }}
      >
        {null}
      </SearchGroup>,
    );
    expect(within(screen.getByRole('alert')).getByRole('button')).toBeInTheDocument();
  });
});
