import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { specialAssignmentState, useCan, usePolicy } from '@/auth';
import {
  DateTime,
  DetailSkeleton,
  ErrorState,
  ImportedPositionLabel,
  InfoNotice,
  KeyValueList,
  NotFoundState,
  RoleBadge,
  ScopeBadge,
  Section,
  SideDrawer,
  StatusBadge,
  UserAvatar,
  useChapterName,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { isNotFound } from '@/data/errors';
import { useEntityAudit, useMember } from '@/data/hooks';
import { CONSENT_KINDS, type MemberDetail } from '@/domain';
import type { SettableAccountStatus } from '@/domain/rules/memberStatus';
import { labelKeys, useLocalized, useMessageFormatter } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { statusActionFor, type MemberStatusAction } from '../statusAction';

import { MemberStatusDialog } from './MemberStatusDialog';

const STATUS_ORDER: SettableAccountStatus[] = ['active', 'suspended', 'expelled'];

function dateOnly(date: string): string {
  return `${date}T12:00:00.000Z`;
}

export interface MemberDrawerProps {
  /** The `?member=` user id, or null when the drawer is closed. */
  userId: string | null;
  onClose: () => void;
}

/**
 * Detail of one member, opened by `?member=<userId>` so Back closes it and notification links
 * work. An unreadable or out-of-scope id shows the not-found state (the repository throws
 * NotFoundError and nothing about the person leaks). Contact details render only when the
 * repository returned `private`; the username is never shown.
 */
export function MemberDrawer({ userId, onClose }: MemberDrawerProps) {
  const { t } = useTranslation();
  const query = useMember(userId);
  const detail = query.data;
  const { text } = useLocalized();
  const title = detail ? text(detail.displayName) : t('nav.memberManagement');

  return (
    <SideDrawer
      open={!!userId}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={title}
      description={t('members.drawer.description')}
      meta={
        detail ? (
          <>
            <StatusBadge kind="account" status={detail.account.status} />
            <RoleBadge
              role={detail.roleAssignments[0]?.role ?? null}
              memberType={detail.memberType}
            />
          </>
        ) : null
      }
      footer={detail ? <MemberActions detail={detail} /> : null}
    >
      {query.isPending && userId ? (
        <DetailSkeleton />
      ) : query.isError && isNotFound(query.error) ? (
        <NotFoundState
          variant="inline"
          title={t('members.errors.notFoundTitle')}
          description={t('members.errors.notFoundDescription')}
        />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          isRetrying={query.isRefetching}
          variant="inline"
        />
      ) : detail ? (
        <MemberDetailBody detail={detail} />
      ) : null}
    </SideDrawer>
  );
}

function MemberDetailBody({ detail }: { detail: MemberDetail }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();
  const format = useMessageFormatter();
  const canVerify = useCan('account.verify', { chapterId: detail.chapterId });
  const history = useEntityAudit('member', detail.userId);
  const statusHistory = (history.data ?? []).filter((e) => e.action === 'member.status_changed');
  const pending = detail.account.status === 'pending';

  return (
    <div className="flex flex-col gap-6">
      {pending ? (
        canVerify ? (
          <InfoNotice tone="warning" title={t('members.verification.pendingTitle')}>
            <p>{t('members.verification.pendingDescription')}</p>
            <Button asChild variant="outline" size="sm" className="mt-2">
              <Link to={paths.verification()}>{t('members.verification.open')}</Link>
            </Button>
          </InfoNotice>
        ) : (
          <InfoNotice tone="info" title={t('members.verification.waitingTitle')}>
            {t('members.verification.waitingDescription')}
          </InfoNotice>
        )
      ) : null}

      <Section title={t('members.drawer.profile')} headingLevel={3}>
        <div className="mb-3 flex items-center gap-3">
          <UserAvatar
            name={detail.displayName}
            seed={detail.userId}
            src={detail.avatarUrl}
            size="lg"
            decorative
          />
          {detail.importedPosition ? (
            <ImportedPositionLabel position={detail.importedPosition} layout="stacked" />
          ) : null}
        </div>
        <KeyValueList
          items={[
            {
              id: 'memberType',
              label: t('members.drawer.memberType'),
              value: t(labelKeys.memberType(detail.memberType)),
            },
            {
              id: 'chapter',
              label: t('members.drawer.chapter'),
              value: chapterName(detail.chapterId),
            },
            {
              id: 'status',
              label: t('members.drawer.status'),
              value: <StatusBadge kind="account" status={detail.account.status} />,
            },
            {
              id: 'lastSignIn',
              label: t('members.drawer.lastSignIn'),
              value: detail.account.lastLoginAt ? (
                <DateTime value={detail.account.lastLoginAt} format="dateTime" />
              ) : (
                t('members.account.lastLoginNone')
              ),
            },
            {
              id: 'joined',
              label: t('members.drawer.joined'),
              value: (detail.joinedAt as string | null) ? (
                <DateTime value={dateOnly(detail.joinedAt)} format="dateLong" />
              ) : null,
            },
            { id: 'bio', label: t('members.drawer.bio'), value: detail.bio, hidden: !detail.bio },
          ]}
        />
      </Section>

      {detail.linkedMembers.length > 0 ? (
        <Section title={t('members.drawer.linked')} headingLevel={3}>
          <ul className="flex flex-wrap gap-2">
            {detail.linkedMembers.map((person) => (
              <li
                key={person.id}
                className="rounded-full border bg-card px-3 py-1 text-sm font-medium"
              >
                {text(person.displayName)}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title={t('members.drawer.roles')} headingLevel={3}>
        {detail.roleAssignments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('members.drawer.noRoles')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {detail.roleAssignments.map((assignment) => (
              <li key={assignment.id} className="flex flex-wrap items-center gap-2">
                <RoleBadge role={assignment.role} />
                <ScopeBadge scope={assignment.scope} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t('members.drawer.special')} headingLevel={3}>
        {detail.specialAssignments.filter((sa) => specialAssignmentState(sa) !== 'revoked')
          .length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('members.drawer.noSpecial')}</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {detail.specialAssignments
              .filter((sa) => specialAssignmentState(sa) !== 'revoked')
              .map((sa) => (
                <li key={sa.id} className="flex flex-wrap items-center gap-2">
                  <StatusBadge kind="specialAssignment" status={specialAssignmentState(sa)} />
                  <span>
                    {t(labelKeys.permission(sa.permission))} · {t('members.drawer.until')}{' '}
                    <DateTime value={sa.endsAt} format="date" />
                  </span>
                  <ScopeBadge scope={sa.scope} />
                </li>
              ))}
          </ul>
        )}
      </Section>

      <Section title={t('members.drawer.contact')} headingLevel={3}>
        {detail.private ? (
          <>
            <KeyValueList
              items={[
                { id: 'email', label: t('common.labels.email'), value: detail.private.email },
                { id: 'phone', label: t('common.labels.phone'), value: detail.private.phone },
                {
                  id: 'birthDate',
                  label: t('common.labels.birthDate'),
                  value: detail.private.birthDate ? (
                    <DateTime value={dateOnly(detail.private.birthDate)} format="dateLong" />
                  ) : null,
                },
                { id: 'address', label: t('common.labels.address'), value: detail.private.address },
              ]}
            />
            <h4 className="mt-4 mb-2 font-sans text-sm font-semibold">
              {t('members.drawer.consents')}
            </h4>
            <ul className="flex flex-col gap-1 text-sm">
              {CONSENT_KINDS.map((kind) => {
                const record = detail.private?.consents.find((c) => c.kind === kind);
                return (
                  <li key={kind} className="flex flex-wrap justify-between gap-x-3">
                    <span>{t(`members.drawer.consentKinds.${kind}`)}</span>
                    <span className={record ? 'font-medium' : 'text-muted-foreground'}>
                      {record
                        ? t('members.drawer.consentGiven', {
                            version: record.version,
                            date: new Date(record.acceptedAt).toISOString().slice(0, 10),
                          })
                        : t('common.states.notSet')}
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <InfoNotice tone="neutral" title={t('members.drawer.hiddenTitle')}>
            {t('members.drawer.hiddenDescription')}
          </InfoNotice>
        )}
      </Section>

      {/* Chapter staff get no history from the database (decision 30): then there is no section. */}
      {history.isError || (history.data ?? []).length > 0 ? (
        <Section title={t('members.drawer.history')} headingLevel={3}>
          {history.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {t('members.drawer.historyLoadError')}
            </p>
          ) : statusHistory.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('members.drawer.noHistory')}</p>
          ) : (
            <ol className="flex flex-col gap-3 text-sm">
              {statusHistory.map((entry) => (
                <li key={entry.id} className="flex flex-col gap-0.5 border-l-2 pl-3">
                  <span className="text-xs text-muted-foreground">
                    <DateTime value={entry.at} format="dateTime" />
                    {entry.actor
                      ? ` · ${t('members.drawer.historyBy', { name: text(entry.actor.displayName) })}`
                      : ''}
                  </span>
                  <span>{format(entry.summary)}</span>
                </li>
              ))}
            </ol>
          )}
        </Section>
      ) : null}
    </div>
  );
}

/** Status buttons: only what the shared predicate allows (rank rule, self action, scope). */
function MemberActions({ detail }: { detail: MemberDetail }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const policy = usePolicy();
  const [action, setAction] = useState<MemberStatusAction | null>(null);
  const member = {
    userId: detail.userId,
    chapterId: detail.chapterId,
    status: detail.account.status,
  };
  const name = text(detail.displayName);
  const next = STATUS_ORDER.filter((status) =>
    policy.canChangeMemberStatus(member, detail.roleAssignments, status),
  );

  if (next.length === 0) return null;
  return (
    <>
      <div
        role="group"
        aria-label={t('members.actions.title')}
        className="flex flex-col gap-2 sm:flex-row sm:justify-end"
      >
        {next.map((status) => {
          const kind = statusActionFor(member.status, status);
          return (
            <Button
              key={status}
              variant={kind === 'suspend' || kind === 'expel' ? 'outline' : 'default'}
              onClick={() => setAction(kind)}
              aria-label={t('members.actions.label', {
                action: t(`members.actions.${kind}`),
                name,
              })}
            >
              {t(`members.actions.${kind}`)}
            </Button>
          );
        })}
      </div>
      <MemberStatusDialog
        action={action}
        onClose={() => setAction(null)}
        userId={detail.userId}
        name={name}
      />
    </>
  );
}
