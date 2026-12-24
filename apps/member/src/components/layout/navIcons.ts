import {
  BanknoteIcon,
  BellIcon,
  ClipboardPenIcon,
  CalendarDaysIcon,
  ClipboardListIcon,
  EllipsisIcon,
  FileTextIcon,
  FolderOpenIcon,
  HandCoinsIcon,
  GlobeIcon,
  HeadsetIcon,
  HouseIcon,
  LandmarkIcon,
  LifeBuoyIcon,
  MailPlusIcon,
  MessagesSquareIcon,
  NewspaperIcon,
  Settings2Icon,
  UserRoundCheckIcon,
  UserRoundIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';

import type { NavSection } from '@/app/routes';

/** One icon per navigation item / section (the core nav model leaves icons to the shell). */
export const NAV_ICONS: Record<NavSection, LucideIcon> = {
  home: HouseIcon,
  news: NewspaperIcon,
  events: CalendarDaysIcon,
  chapter: LandmarkIcon,
  resources: FolderOpenIcon,
  notifications: BellIcon,
  profile: UserRoundIcon,
  more: EllipsisIcon,
  officerWorkspace: ClipboardListIcon,
  content: FileTextIcon,
  members: UsersIcon,
  invitations: MailPlusIcon,
  verification: UserRoundCheckIcon,
  helpdesk: LifeBuoyIcon,
  dues: BanknoteIcon,
  treasury: HandCoinsIcon,
  abroad: GlobeIcon,
  messages: MessagesSquareIcon,
  applications: ClipboardPenIcon,
  admin: Settings2Icon,
};

/** Nav items whose id is not a NavSection but that need their own icon. */
export const NAV_ITEM_ICONS: Partial<Record<'helpdeskQueue' | 'dues' | 'treasury', LucideIcon>> = {
  helpdeskQueue: HeadsetIcon,
  dues: BanknoteIcon,
  treasury: HandCoinsIcon,
};

export function navIconFor(id: string): LucideIcon {
  return (
    (NAV_ITEM_ICONS as Record<string, LucideIcon | undefined>)[id] ??
    (NAV_ICONS as Record<string, LucideIcon | undefined>)[id] ??
    EllipsisIcon
  );
}
