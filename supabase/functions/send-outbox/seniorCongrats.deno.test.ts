import { assert, assertEquals } from '@std/assert';

import { renderNotificationEmail } from '../_shared/core/notificationEmail.ts';

/** The email the senior job queues (`peopleDb.notifications.seniorCongrats`, in `send-outbox`'s template map). */
const params = {
  firstName: { en: 'Boris', bg: 'Борис' },
  language: 'bg',
  link: '/helpdesk?new=1&subject=advisor',
};

Deno.test('the senior congratulation renders in both languages with the first name in each', () => {
  const bg = renderNotificationEmail({
    key: 'peopleDb.notifications.seniorCongrats',
    params,
    category: 'account',
    language: 'bg',
    appBaseUrl: 'http://localhost:5010',
  });
  const en = renderNotificationEmail({
    key: 'peopleDb.notifications.seniorCongrats',
    params,
    category: 'account',
    language: 'en',
    appBaseUrl: 'http://localhost:5010',
  });
  assert(bg.subject.includes('Борис'));
  assert(en.subject.includes('Boris'));
  assertEquals(bg.subject === en.subject, false);
  // An account notice offers no way to switch it off.
  assert(!en.html.includes('tab=preferences'));
});
