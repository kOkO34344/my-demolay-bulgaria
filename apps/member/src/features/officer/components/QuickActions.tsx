import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { usePolicy } from '@/auth';
import { Button } from '@/components/ui/button';
import type { Permission } from '@/domain';
import { paths, type RouteId } from '@/lib/routes';

interface QuickAction {
  route: RouteId;
  labelKey: string;
  to: () => string;
  /** Extra permission on top of the route's own rule. */
  needs?: Permission;
}

const QUICK_ACTIONS: readonly QuickAction[] = [
  {
    route: 'contentCreate',
    labelKey: 'officer.quick.newPost',
    to: paths.contentCreate,
    // Every member type may write a post since M2i.6; the shortcut is for offices (OFFICE_PERMISSION).
    needs: 'translation.create',
  },
  { route: 'eventCreate', labelKey: 'officer.quick.newEvent', to: () => paths.eventCreate() },
  {
    route: 'resources',
    labelKey: 'officer.quick.addDocument',
    to: () => paths.resources(),
    needs: 'resource.upload',
  },
  { route: 'invitations', labelKey: 'officer.quick.invite', to: paths.invitations },
  { route: 'members', labelKey: 'officer.quick.roster', to: () => paths.members() },
  { route: 'helpdeskQueue', labelKey: 'officer.quick.helpdesk', to: () => paths.helpdeskQueue() },
];

/** Links to the actions the viewer may start, in a fixed order. Nothing renders when none apply. */
export function QuickActions() {
  const { t } = useTranslation();
  const policy = usePolicy();
  const actions = QUICK_ACTIONS.filter(
    (action) => policy.canAccessRoute(action.route) && (!action.needs || policy.can(action.needs)),
  );
  if (actions.length === 0) return null;

  return (
    <nav aria-label={t('officer.quick.label')} className="mb-6">
      <ul className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <li key={action.route}>
            <Button asChild variant="outline" size="sm">
              <Link to={action.to()}>{t(action.labelKey)}</Link>
            </Button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
