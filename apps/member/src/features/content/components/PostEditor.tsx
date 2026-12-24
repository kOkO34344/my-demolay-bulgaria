import { zodResolver } from '@hookform/resolvers/zod';
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  EyeIcon,
  GlobeIcon,
  SaveIcon,
  SendIcon,
  Undo2Icon,
  UploadIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm, useFormState, useWatch, type FieldPath, type Resolver } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';

import { announcementTarget, OFFICE_PERMISSION, usePolicy, useSubject } from '@/auth';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { applyServerErrors } from '@/components/common/formErrors';
import {
  FormErrorAlert,
  SwitchField,
  TextareaField,
  TextField,
} from '@/components/common/FormFields';
import { InfoNotice } from '@/components/common/InfoNotice';
import { Section } from '@/components/common/Section';
import { UnsavedChangesGuard } from '@/components/common/UnsavedChangesGuard';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { errorMessageKey, isConflict, isValidationError } from '@/data/errors';
import {
  useApprovePublicPost,
  useArchivePost,
  useChapters,
  useCreatePost,
  usePost,
  usePublishPost,
  useRestorePost,
  useReturnPostToDraft,
  useSubmitPost,
  useUpdatePost,
  useWithdrawPost,
} from '@/data/hooks';
import type { AnnouncementView, Locale } from '@/domain';
import { normalizeAudience, owningChapterId } from '@/domain/rules/announcements';
import { announcementInputSchema, announcementReadySchema } from '@/domain/schemas';
import { LIMITS } from '@/domain/schemas/common';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';
import { cn } from '@/lib/utils';

import {
  defaultAudience,
  emptyPostForm,
  postToForm,
  scopeChoices,
  toInput,
  type PostFormValues,
} from '../postForm';
import { AudienceFields, type ChapterChoice } from './AudienceFields';
import { PhotoPicker } from './PhotoPicker';
import { PostPreviewDialog } from './PostPreviewDialog';
import { PublicMirrorStatus } from './PublicMirrorStatus';

const LOCALES: Locale[] = ['en', 'bg'];

type Busy =
  | 'save'
  | 'submit'
  | 'publish'
  | 'withdraw'
  | 'return'
  | 'archive'
  | 'restore'
  | 'approvePublic'
  | null;

/** Locale of the first error path ("translations.bg.title", "photos.0.alt.en"), if any. */
function localeOfError(path: string): Locale | null {
  const match = /^translations\.(en|bg)\./.exec(path);
  return match ? (match[1] as Locale) : null;
}

/**
 * The post editor (create and edit). Drafts save with a title in one language; submitting and
 * publishing need both languages and a description for every photo, checked here first and again
 * by the server. Which buttons appear comes from the policy, never from role names.
 */
export function PostEditor({ post }: { post: AnnouncementView | null }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const navigate = useNavigate();
  const policy = usePolicy();
  const subject = useSubject();
  const chapters = useChapters();

  const activeChapters = useMemo(
    () => (chapters.data ?? []).filter((chapter) => chapter.status === 'active'),
    [chapters.data],
  );
  const scopes = useMemo(
    () =>
      policy.allowedScopesFor(
        'post.create',
        activeChapters.map((chapter) => chapter.id),
      ),
    [policy, activeChapters],
  );
  const chapterChoices: ChapterChoice[] = useMemo(() => {
    const allowed = new Set([...scopes.chapterIds, ...(post?.audience.chapterIds ?? [])]);
    return activeChapters
      .filter((chapter) => allowed.has(chapter.id))
      .map((chapter) => ({ id: chapter.id, name: text(chapter.name) }));
  }, [activeChapters, scopes.chapterIds, post?.audience.chapterIds, text]);

  const status = post?.status ?? 'draft';
  const actions = post ? policy.allowedAnnouncementTransitions(post) : [];
  const editable = !post || actions.includes('edit');

  const form = useForm<PostFormValues>({
    // Drafts may be partial; content already submitted or published must stay complete.
    resolver: zodResolver(
      status === 'draft' ? announcementInputSchema : announcementReadySchema,
    ) as unknown as Resolver<PostFormValues>,
    defaultValues: post ? postToForm(post) : emptyPostForm(defaultAudience(scopes)),
  });
  const { isDirty, errors } = useFormState({ control: form.control });
  const audience = useWatch({ control: form.control, name: 'audience' });
  const translations = useWatch({ control: form.control, name: 'translations' });
  const publicMirror = useWatch({ control: form.control, name: 'publicMirror' });

  const [language, setLanguage] = useState<Locale>('en');
  const [busy, setBusy] = useState<Busy>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  // Someone else saved the post first: offer to load their version (the edits here are dropped).
  const [stale, setStale] = useState(false);
  // Counts the reloads that still owe the title its focus (see the effect below).
  const [titleFocusRequest, setTitleFocusRequest] = useState(0);
  const latest = usePost(post?.id, { enabled: false });
  // A new post whose text was stored but whose photos were not: saving again completes this draft.
  const unfinishedDraft = useRef<string | null>(null);

  const create = useCreatePost();
  const update = useUpdatePost();
  const submit = useSubmitPost();
  const withdraw = useWithdrawPost();
  const publish = usePublishPost();
  const returnToDraft = useReturnPostToDraft();
  const archive = useArchivePost();
  const restore = useRestorePost();
  const approvePublic = useApprovePublicPost();

  // What the post would be with the audience chosen in the form (decides buttons before saving).
  const normalized = normalizeAudience(audience);
  const candidate = {
    status,
    audience: normalized,
    chapterId: owningChapterId(normalized),
    authorId: post?.authorId ?? subject?.userId ?? '',
  };
  const canPublishHere = post
    ? actions.includes('publish') && policy.canPublishAnnouncement(candidate)
    : policy.canPublishAnnouncement(candidate);
  const canSubmitHere = post
    ? actions.includes('submit') && policy.canSubmitAnnouncement(candidate)
    : policy.canSubmitAnnouncement(candidate);
  const canPin = policy.can('post.publish', announcementTarget(candidate));
  const leadershipOnly = audience.visibility === 'leadership';
  // Only officers may ask for the public mirror (owner, 2026-12-24); members never see the switch.
  const canMirror = policy.can(OFFICE_PERMISSION, announcementTarget(candidate));

  const showErrors = (caught: unknown) => {
    if (applyServerErrors(form, caught)) {
      const first = isValidationError(caught) ? Object.keys(caught.fieldErrors)[0] : undefined;
      const locale = first ? localeOfError(first) : null;
      if (locale) setLanguage(locale);
      return;
    }
    setStale(isConflict(caught) && caught.reasonKey === 'postsDb.errors.stale');
    const { key, params } = errorMessageKey(caught);
    form.setError('root', { type: 'server', message: t(key, params) });
  };

  /** Client check for submit / publish: both languages and every photo described. */
  const checkReady = (): boolean => {
    const result = announcementReadySchema.safeParse(toInput(form.getValues()));
    if (result.success) return true;
    let firstLocale: Locale | null = null;
    for (const issue of result.error.issues) {
      const path = issue.path.join('.');
      form.setError(path as 'root', { type: 'ready', message: issue.message });
      firstLocale ??= localeOfError(path);
    }
    if (firstLocale) setLanguage(firstLocale);
    const firstPath = result.error.issues[0]?.path.join('.');
    if (firstPath) {
      // Focus after the language tab has switched.
      requestAnimationFrame(() => form.setFocus(firstPath as FieldPath<PostFormValues>));
    }
    return false;
  };

  /** Saves the form (create or update) and returns the stored post, or null when it failed. */
  const save = async (): Promise<AnnouncementView | null> => {
    form.clearErrors();
    if (!(await form.trigger())) return null;
    const input = toInput(form.getValues());
    try {
      let saved: AnnouncementView;
      if (post) {
        saved = await update.mutateAsync({ postId: post.id, input, updatedAt: post.updatedAt });
      } else if (unfinishedDraft.current) {
        saved = await update.mutateAsync({ postId: unfinishedDraft.current, input });
      } else {
        saved = await create.mutateAsync({
          input,
          onDraft: (postId) => {
            unfinishedDraft.current = postId;
          },
        });
      }
      form.reset(postToForm(saved));
      return saved;
    } catch (caught) {
      showErrors(caught);
      return null;
    }
  };

  /** Saves pending edits first, then runs the workflow step on the stored post. */
  const saveThen = async (
    kind: Exclude<Busy, null>,
    step: (postId: string) => Promise<AnnouncementView>,
    toastKey: string,
  ) => {
    setBusy(kind);
    try {
      const target = !post || (editable && isDirty) ? await save() : post;
      if (!target) return;
      try {
        const updated = await step(target.id);
        form.reset(postToForm(updated));
        toast.success(t(toastKey));
        if (!post) void navigate(paths.contentEdit(updated.id), { replace: true });
      } catch (caught) {
        showErrors(caught);
        if (!post) void navigate(paths.contentEdit(target.id), { replace: true });
      }
    } finally {
      setBusy(null);
    }
  };

  // form.reset() drops the registered fields; they register again while the form renders. Focusing
  // in an animation frame can run before that render, so focus from an effect, after the commit.
  useEffect(() => {
    if (titleFocusRequest > 0) form.setFocus(`translations.${language}.title`);
    // Only a new request moves the focus; a later language switch must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [titleFocusRequest]);

  const onReload = async () => {
    const result = await latest.refetch();
    if (result.isError || !result.data) {
      // The cached post is the old version: keep the edits and the button, say what went wrong.
      const { key, params } = errorMessageKey(result.error);
      toast.error(t(key, params));
      return;
    }
    form.reset(postToForm(result.data));
    form.clearErrors();
    setStale(false);
    toast.success(t('content.editor.stale.reloaded'));
    // The button that had focus is gone now (WCAG 2.4.3): go on from the title, once the form has rendered.
    setTitleFocusRequest((count) => count + 1);
  };

  const onSave = async () => {
    setBusy('save');
    try {
      const saved = await save();
      if (!saved) return;
      toast.success(t(post ? 'content.editor.toasts.saved' : 'content.editor.toasts.created'));
      if (!post) void navigate(paths.contentEdit(saved.id), { replace: true });
    } finally {
      setBusy(null);
    }
  };

  const onSubmitForReview = () => {
    form.clearErrors();
    if (!checkReady()) return;
    void saveThen('submit', (id) => submit.mutateAsync(id), 'content.editor.toasts.submitted');
  };

  const onPublish = () =>
    saveThen('publish', (id) => publish.mutateAsync(id), 'content.editor.toasts.published');

  /** Runs a step that doesn't save the form (withdraw, return, archive, restore, approve). */
  const run = async (
    kind: Exclude<Busy, null>,
    step: () => Promise<AnnouncementView>,
    toastKey: string,
  ) => {
    setBusy(kind);
    try {
      const updated = await step();
      form.reset(postToForm(updated));
      toast.success(t(toastKey));
    } catch (caught) {
      showErrors(caught);
      throw caught;
    } finally {
      setBusy(null);
    }
  };

  const isComplete = (locale: Locale) => {
    const value = translations[locale];
    return value.title.trim() !== '' && value.summary.trim() !== '' && value.body.trim() !== '';
  };
  const hasErrors = (locale: Locale) => !!errors.translations?.[locale];
  const working = busy !== null;
  const readOnlyNotice =
    post && !editable
      ? post.status === 'submitted' && post.authorId === subject?.userId
        ? t('content.editor.readOnly.submittedByMe')
        : t('content.editor.readOnly.default')
      : null;

  return (
    <Form {...form}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (editable) void onSave();
        }}
        className="flex flex-col gap-8"
      >
        <UnsavedChangesGuard when={editable && isDirty && !working} />
        {post?.status === 'draft' && post.reviewNote ? (
          <InfoNotice tone="warning" title={t('content.editor.returned.title')}>
            <p>
              {t('content.editor.returned.by', {
                name: post.reviewer ? text(post.reviewer.displayName) : '',
              })}
            </p>
            <p className="mt-1 whitespace-pre-line">{post.reviewNote}</p>
          </InfoNotice>
        ) : null}
        {readOnlyNotice ? <InfoNotice tone="info">{readOnlyNotice}</InfoNotice> : null}
        <FormErrorAlert message={errors.root?.message} />
        {stale ? (
          <div>
            <Button type="button" variant="outline" onClick={() => void onReload()}>
              {t('content.editor.stale.reload')}
            </Button>
          </div>
        ) : null}

        <Section title={t('content.editor.sections.audience')} headingLevel={2}>
          <AudienceFields
            form={form}
            scopes={scopeChoices(scopes, post?.audience.scope ?? null)}
            chapters={chapterChoices}
            disabled={!editable}
          />
        </Section>

        <Section title={t('content.editor.sections.content')} headingLevel={2}>
          <p className="text-sm text-muted-foreground">{t('content.editor.contentHint')}</p>
          <Tabs value={language} onValueChange={(value) => setLanguage(value as Locale)}>
            <TabsList aria-label={t('content.editor.languages.label')}>
              {LOCALES.map((locale) => {
                const complete = isComplete(locale) && !hasErrors(locale);
                const Icon = complete ? CheckCircle2Icon : CircleDashedIcon;
                return (
                  <TabsTrigger key={locale} value={locale} className="gap-1.5">
                    <Icon
                      aria-hidden="true"
                      className={cn(
                        'size-4',
                        complete ? 'text-success' : hasErrors(locale) && 'text-destructive',
                      )}
                    />
                    {t(`languages.${locale}`)}
                    <span className="sr-only">
                      {' '}
                      (
                      {complete
                        ? t('content.editor.languages.complete')
                        : t('content.editor.languages.incomplete')}
                      )
                    </span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
            {LOCALES.map((locale) => (
              <TabsContent key={locale} value={locale} className="flex flex-col gap-4 pt-2">
                <TextField
                  control={form.control}
                  name={`translations.${locale}.title`}
                  label={t('common.labels.title')}
                  required
                  disabled={!editable}
                  inputProps={{ lang: locale, maxLength: LIMITS.title }}
                />
                <TextareaField
                  control={form.control}
                  name={`translations.${locale}.summary`}
                  label={t('common.labels.summary')}
                  description={t('content.editor.fields.summaryHint')}
                  required
                  rows={2}
                  maxLength={LIMITS.summary}
                  disabled={!editable}
                />
                <TextareaField
                  control={form.control}
                  name={`translations.${locale}.body`}
                  label={t('common.labels.body')}
                  description={t('content.editor.fields.bodyHint')}
                  required
                  rows={10}
                  maxLength={LIMITS.body}
                  disabled={!editable}
                />
              </TabsContent>
            ))}
          </Tabs>
        </Section>

        <Section title={t('content.editor.sections.photos')} headingLevel={2}>
          <PhotoPicker control={form.control} disabled={!editable} />
        </Section>

        <Section title={t('content.editor.sections.options')} headingLevel={2}>
          <div className="flex flex-col gap-4">
            {leadershipOnly ? (
              <p className="text-sm text-muted-foreground">
                {t('content.editor.publicMirror.leadershipOnly')}
              </p>
            ) : canMirror ? (
              <SwitchField
                control={form.control}
                name="publicMirror"
                label={t('content.editor.publicMirror.label')}
                description={
                  <>
                    {t('content.editor.publicMirror.description')}{' '}
                    {t('content.editor.publicMirror.minorRule')}
                  </>
                }
                disabled={!editable}
              />
            ) : null}
            {post && publicMirror && !leadershipOnly ? <PublicMirrorStatus post={post} /> : null}
            {canPin ? (
              <SwitchField
                control={form.control}
                name="pinned"
                label={t('content.editor.pinned.label')}
                description={t('content.editor.pinned.description')}
                disabled={!editable}
              />
            ) : null}
          </div>
        </Section>

        <div
          className="flex flex-wrap items-center gap-2 border-t pt-4"
          aria-label={t('common.labels.actions')}
          role="group"
        >
          {editable ? (
            <Button type="submit" variant="outline" disabled={working}>
              {busy === 'save' ? <Spinner aria-hidden="true" /> : <SaveIcon aria-hidden="true" />}
              {status === 'draft' ? t('common.actions.saveDraft') : t('common.actions.saveChanges')}
            </Button>
          ) : null}

          {canSubmitHere && !canPublishHere ? (
            <Button type="button" disabled={working} onClick={onSubmitForReview}>
              {busy === 'submit' ? <Spinner aria-hidden="true" /> : <SendIcon aria-hidden="true" />}
              {t('common.actions.submitForReview')}
            </Button>
          ) : null}

          {canPublishHere ? (
            <ConfirmDialog
              trigger={
                <Button type="button" disabled={working}>
                  {busy === 'publish' ? (
                    <Spinner aria-hidden="true" />
                  ) : (
                    <UploadIcon aria-hidden="true" />
                  )}
                  {t('common.actions.publish')}
                </Button>
              }
              title={t('content.editor.publishDialog.title')}
              description={t('content.editor.publishDialog.description')}
              confirmLabel={t('common.actions.publish')}
              onConfirm={() => {
                form.clearErrors();
                if (!checkReady()) return;
                return onPublish();
              }}
            />
          ) : null}

          {actions.includes('return_to_draft') ? (
            <ConfirmDialog
              trigger={
                <Button type="button" variant="outline" disabled={working}>
                  <Undo2Icon aria-hidden="true" />
                  {t('common.actions.returnToDraft')}
                </Button>
              }
              title={t('content.editor.returnDialog.title')}
              description={t('content.editor.returnDialog.description')}
              confirmLabel={t('common.actions.returnToDraft')}
              reason={{
                label: t('content.editor.returnDialog.noteLabel'),
                required: true,
                maxLength: LIMITS.note,
              }}
              onConfirm={({ reason }) =>
                post
                  ? run(
                      'return',
                      () => returnToDraft.mutateAsync({ postId: post.id, note: reason }),
                      'content.editor.toasts.returned',
                    )
                  : undefined
              }
            />
          ) : null}

          {post && actions.includes('withdraw') ? (
            <Button
              type="button"
              variant="outline"
              disabled={working}
              onClick={() =>
                void run(
                  'withdraw',
                  () => withdraw.mutateAsync(post.id),
                  'content.editor.toasts.withdrawn',
                ).catch(() => undefined)
              }
            >
              {busy === 'withdraw' ? (
                <Spinner aria-hidden="true" />
              ) : (
                <Undo2Icon aria-hidden="true" />
              )}
              {t('common.actions.withdraw')}
            </Button>
          ) : null}

          {post?.canApprovePublic ? (
            <ConfirmDialog
              trigger={
                <Button type="button" variant="outline" disabled={working || isDirty}>
                  <GlobeIcon aria-hidden="true" />
                  {t('content.editor.actions.approvePublic')}
                </Button>
              }
              title={t('content.editor.approvePublicDialog.title')}
              description={t('content.editor.approvePublicDialog.description')}
              confirmLabel={t('content.editor.actions.approvePublic')}
              onConfirm={() =>
                run(
                  'approvePublic',
                  () => approvePublic.mutateAsync(post.id),
                  'content.editor.toasts.publicApproved',
                )
              }
            />
          ) : null}

          {post && actions.includes('restore') ? (
            <Button
              type="button"
              variant="outline"
              disabled={working}
              onClick={() =>
                void run(
                  'restore',
                  () => restore.mutateAsync(post.id),
                  'content.editor.toasts.restored',
                ).catch(() => undefined)
              }
            >
              <ArchiveRestoreIcon aria-hidden="true" />
              {t('common.actions.restore')}
            </Button>
          ) : null}

          <Button
            type="button"
            variant="ghost"
            onClick={() => setPreviewOpen(true)}
            className="sm:ml-auto"
          >
            <EyeIcon aria-hidden="true" />
            {t('common.actions.preview')}
          </Button>

          {post?.status === 'published' ? (
            <Button asChild variant="ghost">
              <Link to={paths.newsDetail(post.id)}>{t('content.editor.actions.viewPost')}</Link>
            </Button>
          ) : null}

          {post && actions.includes('archive') ? (
            <ConfirmDialog
              trigger={
                <Button type="button" variant="ghost" disabled={working}>
                  <ArchiveIcon aria-hidden="true" />
                  {t('common.actions.archive')}
                </Button>
              }
              title={t('content.editor.archiveDialog.title')}
              description={t('content.editor.archiveDialog.description')}
              confirmLabel={t('common.actions.archive')}
              variant="destructive"
              onConfirm={() =>
                run('archive', () => archive.mutateAsync(post.id), 'content.editor.toasts.archived')
              }
            />
          ) : null}
        </div>

        <PostPreviewDialog
          open={previewOpen}
          onOpenChange={setPreviewOpen}
          values={form.getValues()}
          post={post}
        />
      </form>
    </Form>
  );
}
