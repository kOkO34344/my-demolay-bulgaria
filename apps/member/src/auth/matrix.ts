import type { Permission, Role, Subject } from '@/domain';
import { personaSubject, roleSubject } from '@/test/subjects';

import { ROLE_DEFINITIONS } from './roles';

/**
 * The permission matrix of docs/ROLES-AND-PERMISSIONS.md §4, cell for cell, as data. Pinned by
 * policy.test.ts and reused by the database generator (supabase/tools/gen-db.ts) so the golden
 * corpus covers every cell. A non-test module: importable from tooling.
 */

/** Matrix columns in document order; `parent` is a member type, not a role. */
export type Column = Role | 'parent';
export const COLUMNS: Column[] = [
  'sysadmin',
  'exec_director',
  'nat_rep',
  'nat_sec',
  'nat_coord',
  'nat_mc',
  'nat_treas',
  'ch_chairman',
  'ch_mc',
  'ch_sc', // the matrix's "ch_sc / ch_jc" column; ch_jc is checked against the same cells
  'ch_sec',
  'ch_treas',
  'advisor',
  'parent',
];

/** Y allowed, C own chapter only, S submit for approval, '' not allowed. */
export type Cell = 'Y' | 'C' | 'S' | '';

export interface MatrixRow {
  capability: string;
  permissions: Permission[];
  /** 'chapter' rows are checked against ch-1 (own) and ch-4 (other); 'national' against national objects. */
  target: 'chapter' | 'national' | 'self';
  cells: Cell[];
}

// prettier-ignore
export const MATRIX: MatrixRow[] = [
  { capability: 'Read feed, calendar, documents, rituals, library', permissions: ['feed.read', 'event.read', 'resource.read', 'ritual.read'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y'] },
  { capability: 'Read member directory', permissions: ['chapter.read'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', ''] },
  { capability: 'Publish national post', permissions: ['post.publish'], target: 'national',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', 'Y', '', '', '', '', '', '', '', ''] },
  { capability: 'Publish chapter post', permissions: ['post.publish'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', '', '', 'C', 'C', '', '', '', '', ''] },
  // The 'C' cells of columns that carried no posting right in the imported matrix are the M2i.6 open
  // feed (docs/DECISIONS.md, D1 of the M2i entries, 2026-12-22): every member type, a parent included,
  // writes, edits and submits posts for the own chapter; approval and publishing are unchanged.
  { capability: 'Submit post for approval', permissions: ['post.submit'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', 'C', 'C', 'Y', 'Y', 'S', 'S', 'C', 'C', 'C'] },
  { capability: 'Write and edit a draft post (open feed, M2i.6)', permissions: ['post.create', 'post.update'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', 'C', 'C', 'Y', 'Y', 'Y', 'Y', 'C', 'C', 'C'] },
  { capability: 'Approve chapter post', permissions: ['post.approve'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', '', '', 'C', '', '', '', '', '', ''] },
  { capability: 'Upload national document', permissions: ['resource.upload'], target: 'national',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', '', '', '', '', '', '', '', '', ''] },
  { capability: 'Upload chapter minutes', permissions: ['resource.upload'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', '', '', '', 'C', '', '', 'C', '', '', ''] },
  { capability: 'Create chapter event', permissions: ['event.create'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', '', '', 'C', 'C', '', '', '', '', ''] },
  { capability: 'Approve chapter event', permissions: ['event.approve'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', '', '', 'C', '', '', '', '', '', ''] },
  { capability: 'Approve new accounts', permissions: ['account.verify'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', '', '', '', '', '', '', '', '', ''] },
  { capability: 'Assign roles', permissions: ['role.assign'], target: 'chapter',
    cells: ['Y', '', '', '', '', '', '', '', '', '', '', '', '', ''] },
  { capability: 'View all payments and dues', permissions: ['payment.read.all'], target: 'national',
    cells: ['Y', 'Y', 'Y', 'Y', '', '', 'Y', '', '', '', '', '', '', ''] },
  { capability: 'View chapter dues status', permissions: ['payment.read.chapter'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', '', '', '', 'Y', 'C', '', '', '', 'C', '', ''] },
  { capability: 'Record cash or transfer payment', permissions: ['payment.record'], target: 'chapter',
    cells: ['Y', '', '', '', '', '', 'Y', '', '', '', '', 'C', '', ''] },
  { capability: 'Send mass email', permissions: ['email.send.mass'], target: 'national',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', '', '', '', '', '', '', '', '', ''] },
  { capability: 'Manage chapter roster', permissions: ['member.access.manage'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', '', '', '', 'C', '', '', 'C', '', '', ''] },
  { capability: 'Read audit log', permissions: ['audit.read.national', 'audit.read.chapter'], target: 'chapter',
    cells: ['Y', '', '', '', '', '', '', '', '', '', '', '', '', ''] },
  { capability: 'Raise a helpdesk ticket', permissions: ['helpdesk.create'], target: 'self',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y'] },
  // Deviation from the imported matrix (docs/DECISIONS.md, decision 22): exec_director and nat_coord answer too.
  { capability: 'Answer helpdesk tickets', permissions: ['helpdesk.answer'], target: 'chapter',
    cells: ['Y', 'Y', '', '', 'Y', '', '', '', '', '', '', '', '', ''] },
  // M2i rows, outside the imported matrix (docs/DECISIONS.md, the M2i entries of 2026-12-22). Every
  // column's subject carries a member type, and active members and advisors add events in the own
  // chapter (memberTypes.ts), so every column except the parent holds event.add at 'C'.
  { capability: 'Add an event to the own chapter calendar (no approval)', permissions: ['event.add'], target: 'chapter',
    cells: ['Y', 'C', 'C', 'C', 'C', 'C', 'C', 'C', 'C', 'C', 'C', 'C', 'C', ''] },
  { capability: 'Fill in a chapter placeholder event', permissions: ['event.details.fill'], target: 'chapter',
    cells: ['Y', 'Y', '', 'Y', '', '', '', 'C', 'C', '', 'C', '', '', ''] },
  { capability: 'Fill in a placeholder event with no chapter', permissions: ['event.details.fill'], target: 'national',
    cells: ['Y', 'Y', '', 'Y', '', '', '', '', '', '', '', '', '', ''] },
  // M2e rows, outside the imported matrix (docs/DECISIONS.md, "M2e: chapter governance", 2026-12-24;
  // M2b decision 22 is the precedent for rows the imported file does not hold). Member types carry
  // part of them: active members, seniors and advisors read their own chapter's approved minutes and
  // ballot details, and advisors answer the "About your chapter" questions, so every column whose
  // subject is one of those types holds them at 'C'. Recording an office, drafting and approving are
  // checked per office and per minutes by the server on top of the grant.
  { capability: 'Record chapter officers', permissions: ['office.record'], target: 'chapter',
    cells: ['Y', '', '', '', '', '', '', 'C', 'C', '', 'C', '', '', ''] },
  { capability: 'Read approved minutes', permissions: ['minutes.read'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'Y', 'C', 'C', 'C', 'C', 'C', 'C', ''] },
  { capability: 'Read ballot details', permissions: ['minutes.ballot.read'], target: 'chapter',
    cells: ['Y', 'Y', 'Y', 'Y', 'C', 'C', 'C', 'C', 'C', 'C', 'C', 'C', 'C', ''] },
  // The Master, Senior and Junior Councillor draft from their office term while there is no Scribe
  // (owner answer 2 of 2026-12-24): a right of the recorded office, not of a role, so no cell here.
  { capability: 'Draft minutes', permissions: ['minutes.draft'], target: 'chapter',
    cells: ['Y', '', '', '', '', '', '', '', '', '', 'C', '', '', ''] },
  { capability: 'Approve minutes', permissions: ['minutes.approve'], target: 'chapter',
    cells: ['Y', '', '', '', '', '', '', 'C', 'C', '', '', '', '', ''] },
  { capability: 'Answer the "About your chapter" questions', permissions: ['chapter.setup.answer'], target: 'chapter',
    cells: ['Y', 'C', 'C', 'C', 'C', 'C', 'C', 'C', 'C', '', '', 'C', 'C', ''] },
];

export const columnSubject = (column: Column): Subject =>
  column === 'parent' ? personaSubject('parent') : roleSubject(column);

export const isNationalColumn = (column: Column): boolean =>
  column !== 'parent' && ROLE_DEFINITIONS[column].level === 'national' && column !== 'advisor';
