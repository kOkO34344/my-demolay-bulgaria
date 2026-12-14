/**
 * Rendered inside AdminLayout (which owns the page <h1> and the section tabs), so this page starts
 * at <h2>. Keep the default export; the route table in src/app/routes.ts lazy-loads it.
 */
import { AdminMembersList } from '../lists/AdminMembersList';

export default function AdminMembersPage() {
  return <AdminMembersList />;
}
