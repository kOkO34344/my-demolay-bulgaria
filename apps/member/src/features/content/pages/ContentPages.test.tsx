import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConflictError, ForbiddenError, NetworkError } from '@/data/errors';
import { repositories } from '@/data/registry';
import { db } from '@/data/store';
import type { DemoPersonaId } from '@/domain';
import type * as Images from '@/lib/images';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import AnnouncementEditorPage from './AnnouncementEditorPage';
import ContentManagementPage from './ContentManagementPage';

// Canvas decoding does not exist in jsdom: a picked photo becomes a tiny JPEG data URL instead.
vi.mock('@/lib/images', async (importActual) => {
  const actual = await importActual<typeof Images>();
  return {
    ...actual,
    preparePhoto: vi.fn(() =>
      Promise.resolve({ src: 'data:image/jpeg;base64,AAAA', width: 40, height: 30 }),
    ),
  };
});

// Sonner replays toasts still on screen to the next test's Toaster; start every test clean.
afterEach(() => {
  toast.dismiss();
  vi.restoreAllMocks();
});

function renderContent(persona: DemoPersonaId, route = '/content', lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<ContentManagementPage />, {
    route,
    path: '/content',
    persona,
    lang,
    routes: [{ path: '/content/new', element: <p>editor for a new post</p> }],
  });
}

function renderEditor(
  route: string,
  persona: DemoPersonaId = 'chapter_secretary',
  actAs?: DemoPersonaId,
) {
  return renderWithProviders(<AnnouncementEditorPage />, {
    route,
    path: '/content/:postId/edit',
    persona,
    actAs,
    routes: [{ path: '/content/new', element: <AnnouncementEditorPage /> }],
  });
}

async function listTitles(name: string): Promise<string[]> {
  const list = await screen.findByRole('list', { name });
  return within(list)
    .getAllByRole('heading', { level: 2 })
    .map((heading) => heading.textContent ?? '');
}

function cardFor(title: string): HTMLElement {
  return screen.getByRole('link', { name: title }).closest('article') as HTMLElement;
}

type User = ReturnType<typeof renderEditor>['user'];

/**
 * Puts a whole text into a field with one input event. Typing long texts key by key re-renders
 * the editor for every character and pushed the editor tests past Vitest's 5 s timeout on busy
 * CI runners. One test still types key by key, so the keystroke path stays covered.
 */
async function fill(user: User, field: HTMLElement, text: string): Promise<void> {
  await user.click(field);
  await user.paste(text);
}

/** The title, summary and body fields of the language tab on screen. */
function contentFields() {
  return {
    title: screen.getByRole('textbox', { name: /^Title/ }),
    summary: screen.getByRole('textbox', { name: /^Summary/ }),
    body: screen.getByRole('textbox', { name: /^Body/ }),
  };
}

function actions(): HTMLElement {
  return screen.getByRole('group', { name: 'Actions' });
}

describe('ContentManagementPage', () => {
  it('starts approvers on their review queue, with the count', async () => {
    renderContent('chapter_chairman');
    const reviewTab = await screen.findByRole('radio', { name: /^To review/ });
    expect(reviewTab).toHaveAttribute('data-state', 'on');
    const titles = await listTitles('To review');
    expect(titles).toContain('Day of Comfort visit: sign up');
    expect(titles).toContain('Autumn hike on Vitosha');
    expect(
      within(cardFor('Autumn hike on Vitosha')).getByText('Public site: waiting for an adult'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(reviewTab).getByText(String(titles.length))).toBeInTheDocument(),
    );
    // Not in the queue: a national submission the Chairman cannot publish.
    expect(titles).not.toContain('Youth voice: national survey for all members');
  });

  it('switches to "My posts" and "All posts"', async () => {
    const { user } = renderContent('chapter_chairman');
    await listTitles('To review');

    await user.click(screen.getByRole('radio', { name: 'My posts' }));
    expect(screen.getByRole('radio', { name: 'My posts' })).toHaveAttribute('data-state', 'on');
    expect(await listTitles('My posts')).toContain('Officers: recording attendance in the portal');
    expect(screen.getByRole('combobox', { name: 'Status' })).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'All posts' }));
    const all = await listTitles('All posts');
    expect(all).toContain('Volunteers needed for the Christmas charity bazaar');
    expect(all).toContain('Day of Comfort visit: sign up');
    expect(screen.getByRole('combobox', { name: 'Audience' })).toBeInTheDocument();
  });

  it('reads the tab and search from the URL and offers to clear them', async () => {
    const { user } = renderContent('chapter_chairman', '/content?tab=all&q=zzzz-no-match');
    expect(await screen.findByText('No results')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'All posts' })).toHaveAttribute('data-state', 'on');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await listTitles('All posts')).toContain('Day of Comfort visit: sign up');
  });

  it('filters "All posts" by status from the URL', async () => {
    renderContent('chapter_chairman', '/content?tab=all&status=submitted');
    const titles = await listTitles('All posts');
    expect(titles).toEqual(
      expect.arrayContaining([
        'Day of Comfort visit: sign up',
        'The chapter library: borrow a leadership book',
      ]),
    );
    expect(titles).not.toContain('Volunteers needed for the Christmas charity bazaar');
    expect(titles).not.toContain('Autumn hike on Vitosha');
    for (const title of titles) {
      expect(within(cardFor(title)).getByText('Submitted for review')).toBeInTheDocument();
    }
  });

  it('ignores a review tab in the URL for people who cannot review', async () => {
    renderContent('chapter_secretary', '/content?tab=review');
    expect(await listTitles('My posts')).toContain('Bowling night for members');
  });

  it('gives officers their own posts, with a returned post’s note, and no review queue', async () => {
    const { user } = renderContent('chapter_secretary');
    const titles = await listTitles('My posts');
    expect(screen.queryByRole('radio', { name: /^To review/ })).not.toBeInTheDocument();
    expect(titles).toContain('Volunteers needed for the Christmas charity bazaar');
    expect(titles).toContain('Bowling night for members');
    const bowling = cardFor('Bowling night for members');
    expect(within(bowling).getByText(/Changes requested by .+:/)).toBeInTheDocument();
    expect(within(bowling).getByText(/Please add the cost per person/)).toBeInTheDocument();
    expect(cardFor('Bowling night for members').querySelector('a')).toHaveAttribute(
      'href',
      '/content/ann-ch1-returned-bowling/edit',
    );

    const newPost = screen.getByRole('link', { name: 'New post' });
    expect(newPost).toHaveAttribute('href', '/content/new');
    await user.click(newPost);
    expect(await screen.findByText('editor for a new post')).toBeInTheDocument();
  });

  it('renders in Bulgarian', async () => {
    renderContent('chapter_chairman', '/content', 'bg');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Управление на съдържанието' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^За преглед/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Моите публикации' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Нова публикация' })).toBeInTheDocument();
    expect(await listTitles('За преглед')).toContain('Есенен преход на Витоша');
  });

  it('has no axe violations', async () => {
    const { container } = renderContent('chapter_chairman');
    await listTitles('To review');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});

describe('AnnouncementEditorPage', () => {
  it('saves a draft, then submits it once both languages are written', async () => {
    const { user } = renderEditor('/content/new');
    expect(await screen.findByRole('heading', { level: 1, name: 'New post' })).toBeInTheDocument();
    await user.type(await screen.findByRole('textbox', { name: /^Title/ }), 'x');
    await user.clear(contentFields().title);
    await fill(user, contentFields().title, 'Chapter picnic in the park');
    await user.click(within(actions()).getByRole('button', { name: 'Save draft' }));

    expect(await screen.findByText('Draft saved.')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Edit post' })).toBeInTheDocument();
    const saved = db.find(
      'announcements',
      (a) => a.translations.en?.title === 'Chapter picnic in the park',
    )[0];
    expect(saved?.status).toBe('draft');
    expect(saved?.translations.bg).toBeUndefined();

    // English complete, Bulgarian missing: the errors point at the Bulgarian tab.
    await fill(user, contentFields().summary, 'A picnic for members and families.');
    await fill(user, contentFields().body, 'Bring a blanket and something to share.');
    await user.click(within(actions()).getByRole('button', { name: 'Submit for review' }));
    const bulgarian = screen.getByRole('tab', { name: /^Bulgarian/ });
    await waitFor(() => expect(bulgarian).toHaveAttribute('aria-selected', 'true'));
    expect(contentFields().title).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Add the Bulgarian version.')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^English/ })).toHaveAccessibleName(
      /^English\s*\(Complete\)$/,
    );
    expect(db.get('announcements', saved?.id ?? '')?.status).toBe('draft');

    await fill(user, contentFields().title, 'Пикник на обителта в парка');
    await fill(user, contentFields().summary, 'Пикник за членовете и семействата им.');
    await fill(user, contentFields().body, 'Донесете одеяло и нещо за споделяне.');
    await user.click(within(actions()).getByRole('button', { name: 'Submit for review' }));

    expect(await screen.findByText('Post submitted for review.')).toBeInTheDocument();
    expect(await screen.findByText('Submitted for review')).toBeInTheDocument();
    expect(db.get('announcements', saved?.id ?? '')?.status).toBe('submitted');
    expect(screen.getByText(/This post is waiting for review/)).toBeInTheDocument();
  });

  it('completes the stored draft when only the photos of a new post failed', async () => {
    const realCreate = repositories.posts.create.bind(repositories.posts);
    const create = vi
      .spyOn(repositories.posts, 'create')
      .mockImplementationOnce(async (input, options) => {
        const draft = await realCreate(input);
        options?.onDraft?.(draft.id);
        throw new NetworkError();
      });
    const update = vi.spyOn(repositories.posts, 'update');
    const { user } = renderEditor('/content/new');
    await screen.findByRole('heading', { level: 1, name: 'New post' });
    await screen.findByRole('textbox', { name: /^Title/ });
    await fill(user, contentFields().title, 'Lantern evening');
    const save = () => within(actions()).getByRole('button', { name: 'Save draft' });
    await user.click(save());
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(save()).toBeEnabled());
    expect(screen.queryByText('Draft saved.')).not.toBeInTheDocument();

    await user.click(save());
    expect(await screen.findByText('Draft saved.')).toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(
      db.find('announcements', (a) => a.translations.en?.title === 'Lantern evening'),
    ).toHaveLength(1);
  });

  it('after a stale save, loads the latest version, puts focus on the title and reports a failed load', async () => {
    const { user } = renderEditor('/content/new');
    await screen.findByRole('heading', { level: 1, name: 'New post' });
    await screen.findByRole('textbox', { name: /^Title/ });
    await fill(user, contentFields().title, 'Winter walk');
    await user.click(within(actions()).getByRole('button', { name: 'Save draft' }));
    await screen.findByRole('heading', { level: 1, name: 'Edit post' });

    vi.spyOn(repositories.posts, 'update').mockRejectedValueOnce(
      new ConflictError('postsDb.errors.stale'),
    );
    await user.clear(contentFields().title);
    await fill(user, contentFields().title, 'Winter walk, my version');
    await user.click(within(actions()).getByRole('button', { name: 'Save draft' }));
    const reload = await screen.findByRole('button', { name: 'Reload the latest version' });

    // The load fails: the edits and the button stay.
    vi.spyOn(repositories.posts, 'get').mockRejectedValueOnce(
      new ForbiddenError('permission_denied'),
    );
    await user.click(reload);
    expect(await screen.findByText(/don't have permission/i)).toBeInTheDocument();
    expect(contentFields().title).toHaveValue('Winter walk, my version');

    await user.click(screen.getByRole('button', { name: 'Reload the latest version' }));
    expect(await screen.findByText(/Latest version loaded/)).toBeInTheDocument();
    expect(contentFields().title).toHaveValue('Winter walk');
    await waitFor(() => expect(contentFields().title).toHaveFocus());
  });

  it('shows officers their submitted post read-only, with Withdraw', async () => {
    const { user } = renderEditor('/content/ann-ch1-submitted-comfort/edit');
    expect(
      await screen.findByText(
        'This post is waiting for review. Withdraw it if you need to change something.',
      ),
    ).toBeInTheDocument();
    expect(contentFields().title).toBeDisabled();
    expect(within(actions()).queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
    expect(within(actions()).queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('photo-input')).not.toBeInTheDocument();

    await user.click(within(actions()).getByRole('button', { name: 'Withdraw submission' }));
    expect(
      await screen.findByText('Submission withdrawn. The post is a draft again.'),
    ).toBeInTheDocument();
    expect(db.get('announcements', 'ann-ch1-submitted-comfort')?.status).toBe('draft');
    expect(
      await within(actions()).findByRole('button', { name: 'Save draft' }),
    ).toBeInTheDocument();
  });

  it('lets the Chairman publish a submission after confirming', async () => {
    const { user } = renderEditor('/content/ann-ch1-submitted-comfort/edit', 'chapter_chairman');
    await user.click(
      await within(await screen.findByRole('group', { name: 'Actions' })).findByRole('button', {
        name: 'Publish',
      }),
    );
    const dialog = await screen.findByRole('alertdialog', { name: 'Publish this post?' });
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));

    expect(await screen.findByText('Post published.')).toBeInTheDocument();
    expect(db.get('announcements', 'ann-ch1-submitted-comfort')?.status).toBe('published');
    expect(await screen.findByRole('link', { name: 'View post' })).toHaveAttribute(
      'href',
      '/news/ann-ch1-submitted-comfort',
    );
  });

  it.each<DemoPersonaId>(['chapter_chairman', 'sysadmin'])(
    'publishes without also saving the form when %s confirms Publish',
    async (persona) => {
      const update = vi.spyOn(repositories.posts, 'update');
      const publish = vi.spyOn(repositories.posts, 'publish');
      const { user } = renderEditor('/content/ann-ch1-submitted-comfort/edit', persona);
      await user.click(
        await within(await screen.findByRole('group', { name: 'Actions' })).findByRole('button', {
          name: 'Publish',
        }),
      );
      const dialog = await screen.findByRole('alertdialog', { name: 'Publish this post?' });
      await user.click(within(dialog).getByRole('button', { name: 'Publish' }));

      expect(await screen.findByText('Post published.')).toBeInTheDocument();
      expect(publish).toHaveBeenCalledTimes(1);
      expect(update).not.toHaveBeenCalled();
      expect(screen.queryByText('Changes saved.')).not.toBeInTheDocument();
    },
  );

  it('requires a note to return a submission to its author', async () => {
    const { user } = renderEditor('/content/ann-ch1-submitted-library/edit', 'chapter_chairman');
    await user.click(
      await within(await screen.findByRole('group', { name: 'Actions' })).findByRole('button', {
        name: 'Return to draft',
      }),
    );
    const dialog = await screen.findByRole('alertdialog', { name: 'Return to the author' });
    const confirm = within(dialog).getByRole('button', { name: 'Return to draft' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Note for the author'), 'Add the opening hours.');
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    expect(await screen.findByText('Post returned to the author.')).toBeInTheDocument();
    const stored = db.get('announcements', 'ann-ch1-submitted-library');
    expect(stored?.status).toBe('draft');
    expect(stored?.reviewNote).toBe('Add the opening hours.');
    expect(await screen.findByText('Changes requested')).toBeInTheDocument();
  });

  it('lets an adult approver sign off a minor’s post for the public site', async () => {
    const { user } = renderEditor('/content/ann-ch1-vitosha-hike/edit', 'chapter_chairman');
    expect(
      await screen.findByText(
        'Published for members. It waits for an adult to approve it for the public site.',
      ),
    ).toBeInTheDocument();
    await user.click(within(actions()).getByRole('button', { name: 'Approve for public site' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Approve for the public site?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Approve for public site' }));

    expect(await screen.findByText('Approved for the public site.')).toBeInTheDocument();
    expect(await screen.findByText(/^On the public site\. Approved by .+\.$/)).toBeInTheDocument();
    expect(
      within(actions()).queryByRole('button', { name: 'Approve for public site' }),
    ).not.toBeInTheDocument();
    expect(db.get('announcements', 'ann-ch1-vitosha-hike')?.publicMirror.approvedBy).toBe(
      'u-advisor',
    );
  });

  it('gives no public sign-off to a member under 18 acting as an approver', async () => {
    renderEditor('/content/ann-ch1-vitosha-hike/edit', 'active_member', 'chapter_chairman');
    expect(
      await screen.findByText(
        'Published for members. It waits for an adult to approve it for the public site.',
      ),
    ).toBeInTheDocument();
    expect(
      within(actions()).queryByRole('button', { name: 'Approve for public site' }),
    ).not.toBeInTheDocument();
  });

  // A member under 18 who may publish (here member.demo acting as Chapter Chairman; for real, a
  // Master Councillor) edits an adult's public post: the sign-off is dropped and an adult has to
  // approve it again (docs/BRIEF.md: nothing by a member under 18 goes public without an adult).
  it('asks an adult to sign off public text a member under 18 has changed', async () => {
    const { user } = renderEditor(
      '/content/ann-ch1-food-drive/edit',
      'active_member',
      'chapter_chairman',
    );
    expect(await screen.findByText(/^On the public site\. Approved by .+\.$/)).toBeInTheDocument();
    const title = contentFields().title;
    await user.clear(title);
    await user.type(title, 'Winter food drive: thank you all');
    await user.click(within(actions()).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved.')).toBeInTheDocument();

    // The minor's edit drops the sign-off instead of re-approving it in their name.
    expect(db.get('announcements', 'ann-ch1-food-drive')?.publicMirror.approvedBy).toBeNull();
    expect(
      await screen.findByText(
        'Published for members. It waits for an adult to approve it for the public site.',
      ),
    ).toBeInTheDocument();
  });

  it('adds a photo that needs a description in both languages, and removes it', async () => {
    const { user } = renderEditor('/content/ann-ch1-draft-bazaar/edit');
    const input = await screen.findByTestId('photo-input');
    await user.upload(input, new File(['jpeg'], 'bazaar.jpg', { type: 'image/jpeg' }));

    expect(await screen.findByText('Photo 1')).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: /^Photo 1: description in English/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: /^Photo 1: description in Bulgarian/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move photo 1 earlier' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    expect(screen.queryByText('Photo 1')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('textbox', { name: /^Photo 1: description in English/ }),
    ).not.toBeInTheDocument();
  });

  it('submits a new post straight from the create page', async () => {
    const { user } = renderEditor('/content/new');
    await fill(user, await screen.findByRole('textbox', { name: /^Title/ }), 'Board games evening');
    await fill(user, contentFields().summary, 'Bring your favourite game.');
    await fill(user, contentFields().body, 'We meet in the hall after the meeting.');
    await user.click(screen.getByRole('tab', { name: /^Bulgarian/ }));
    await fill(user, contentFields().title, 'Вечер на настолните игри');
    await fill(user, contentFields().summary, 'Донесете любимата си игра.');
    await fill(user, contentFields().body, 'Срещаме се в залата след срещата.');
    await user.click(within(actions()).getByRole('button', { name: 'Submit for review' }));

    expect(await screen.findByText('Post submitted for review.')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Edit post' })).toBeInTheDocument();
    const stored = db.find(
      'announcements',
      (a) => a.translations.en?.title === 'Board games evening',
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.status).toBe('submitted');
    expect(stored[0]?.authorId).toBe('u-officer');
  });

  it('blocks submitting until every photo is described in both languages', async () => {
    const { user } = renderEditor('/content/ann-ch1-returned-bowling/edit');
    await user.upload(
      await screen.findByTestId('photo-input'),
      new File(['jpeg'], 'lanes.jpg', { type: 'image/jpeg' }),
    );
    await screen.findByText('Photo 1');
    await user.click(within(actions()).getByRole('button', { name: 'Submit for review' }));
    expect(await screen.findAllByText('Describe the photo in this language.')).toHaveLength(2);
    expect(db.get('announcements', 'ann-ch1-returned-bowling')?.status).toBe('draft');

    await user.type(
      screen.getByRole('textbox', { name: /^Photo 1: description in English/ }),
      'Members at the bowling lanes',
    );
    await user.type(
      screen.getByRole('textbox', { name: /^Photo 1: description in Bulgarian/ }),
      'Членове на пистите за боулинг',
    );
    await user.click(within(actions()).getByRole('button', { name: 'Submit for review' }));
    expect(await screen.findByText('Post submitted for review.')).toBeInTheDocument();
    const stored = db.get('announcements', 'ann-ch1-returned-bowling');
    expect(stored?.status).toBe('submitted');
    expect(stored?.photos).toHaveLength(1);
    expect(stored?.photos[0]).toMatchObject({
      src: 'data:image/jpeg;base64,AAAA',
      width: 40,
      height: 30,
      alt: { en: 'Members at the bowling lanes', bg: 'Членове на пистите за боулинг' },
    });
  });

  it('offers the pin switch to publishers only', async () => {
    renderEditor('/content/new');
    await screen.findByRole('textbox', { name: /^Title/ });
    expect(
      screen.getByRole('switch', { name: /Also show on the public news page/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: /Pin to the top/ })).not.toBeInTheDocument();
    expect(within(actions()).queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
  });

  it('gives the Chairman Publish and the pin switch on a new chapter post', async () => {
    renderEditor('/content/new', 'chapter_chairman');
    await screen.findByRole('textbox', { name: /^Title/ });
    expect(screen.getByRole('switch', { name: /Pin to the top/ })).toBeInTheDocument();
    expect(within(actions()).getByRole('button', { name: 'Publish' })).toBeInTheDocument();
    expect(
      within(actions()).queryByRole('button', { name: 'Submit for review' }),
    ).not.toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderEditor('/content/ann-ch1-returned-bowling/edit');
    await screen.findByText('Changes requested');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
