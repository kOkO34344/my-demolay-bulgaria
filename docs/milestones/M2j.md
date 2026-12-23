# M2j: Engagement (important posts, read confirmation, polls, guest counts on replies, phone notifications)

**Branch:** `milestone/M2j-engagement`, branched from `main` **after M2h has merged** (build order: M2d, M2i, M2e, M2f, M2g, M2h, **M2j**). Worktree: `.claude/worktrees/milestone-M2j`. M2j touches `apps/member`, `supabase/` (one migration band, **band 99**, on **DB slot 8**, pgTAP, one new edge function), `scripts/` (the band registration) and `docs/`. It never touches `apps/web`. M2j.0 re-verifies every fact it names against `main` before any item starts.

**Source.** The owner's brief of 2026-12-23: the old application had a read confirmation, an important flag, polls on posts, a guest count on registrations and phone notifications; "structure as you see fit". The old-app review (private intake, `old-app-review/old-app-review.md`) lists how each worked there. Nobody uses the old application now, so nothing is migrated from it here.

**Goal:**
1. **Important posts.** A publisher marks a post *important*. It reaches every reader in its audience in the app, by email and by phone notification, whatever their digest setting, and carries a visible marker. Use is capped so it keeps its weight.
2. **Read confirmation.** A publisher asks readers to confirm they have read a post. Readers tap "I have read this". The publisher and the audience's officers see who has confirmed and who has not, and the app sends one reminder.
3. **Polls.** A post or an event carries one poll: single or multiple choice, two to ten options, a closing time, named or anonymous results.
4. **Guest counts.** An event allows guests. A member who replies "going" states how many guests come with them. Capacity and the organiser's totals count members plus guests.
5. **Phone notifications.** Web Push through the existing PWA service worker, opted in per device, with the same categories as email. No third-party service and no cost.

## Shared names (binding)

- Migration sequence `20260101990NNN`; pgTAP prefixes `99_important_*`, `99_ack_*`, `99_polls_*`, `99_guests_*`, `99_push_*`; `portBase` 6010; i18n namespaces `important`, `ack`, `polls`, `guests`, `push`, `engagementDb`.
- `SCHEMA_VERSION` 20 after M2j. M2j.0 adds band 99 to `KNOWN_BANDS`.
- **Band-order rule.** Band 99 applies last on a fresh reset. M2j may replace `update_event` and `internal.event_json` (owned by M2i.1) and `rsvp_set` only by taking the **latest body on `main`** and adding the lines this spec lists; the report carries the diff.

## Items

| Item | Slug | Content |
|---|---|---|
| M2j.0 | (orchestrator) | Re-verify, band, grants, routes, pinned counts |
| M2j.1 | `engagement-db` | All band 99 SQL: columns, tables, RPCs, RLS, pgTAP |
| M2j.2 | `important-ack` | Important marker and read confirmation in the feed (mock and Supabase adapters, screens) |
| M2j.3 | `polls` | Poll editor and voting on posts and events |
| M2j.4 | `guests` | Guest count on the reply, capacity and organiser totals |
| M2j.5 | `push` | Service worker push, device opt-in, `push-send` edge function, outbox |

Order: M2j.1 alone (it pins the contract); then M2j.2 and M2j.4 together (disjoint files); then M2j.3; then M2j.5.

## M2j.1 Database

**Posts.**
- `posts.important boolean not null default false`. Setting it needs `post.publish` on the audience. At most `app.limit('IMPORTANT_PER_AUDIENCE_PER_WEEK')` (2) important posts per chapter audience per rolling 7 days, and 2 national ones; over the cap: `PT429 engagementDb.errors.importantCap`.
- On publish of an important post, one notification per reader in category `announcements` with `dedupe_key = 'important:' || post_id`, one `email_outbox` row in mode `immediate` (digest ignored) and one `push_outbox` row per opted-in device. A reader cannot mute important posts; the profile says so.
- `posts.ack_required boolean not null default false`, `posts.ack_reminder_at timestamptz` (publish time plus 3 days by default; null means no reminder).

**Read confirmations.**
- `public.post_acks (post_id uuid references posts on delete cascade, user_id uuid references members on delete cascade, acked_at timestamptz not null default internal.now(), primary key (post_id, user_id))`. RLS forced; no direct write grant.
- `post_ack(p_post_id uuid)`: the caller must be able to read the post and the post must have `ack_required`; idempotent.
- `post_ack_status(p_post_id uuid) returns jsonb`: counts (`audience`, `acked`) for anyone who can read the post; the named lists (`acked`, `pending`: display name, chapter, acked time; no contact data) only for the author, holders of `post.publish` on the audience and system administrators. Minors appear by display name only, as on the roster.
- The audience of a post is computed by the same function the feed uses; the pending list is that set minus `post_acks`. Parents are in it only when the post targets parents.
- The scheduled job (M4b `scheduled`) sends **one** reminder per pending reader at `ack_reminder_at`, deduplicated by `'ack-reminder:' || post_id`.

**Polls.**
- `public.polls (id, post_id uuid null references posts on delete cascade, event_id uuid null references events on delete cascade, question_bg, question_en text check length 1..300 for at least one, kind text check in ('single','multiple'), max_choices int null (multiple only, 2..10), results text check in ('named','anonymous'), closes_at timestamptz not null, created_by, created_at)`, with exactly one of `post_id` and `event_id` set and one poll per post or event.
- `public.poll_options (id, poll_id, position int, label_bg, label_en text <= 120)`, 2 to 10 per poll.
- `public.poll_votes (poll_id, option_id, user_id, voted_at, primary key (poll_id, option_id, user_id))`.
- `poll_vote(p_poll_id, p_option_ids uuid[])` replaces the caller's choice until `closes_at`; after it: `PT409 engagementDb.errors.pollClosed`. The caller must be able to read the post or event.
- `poll_results(p_poll_id) returns jsonb`: counts per option, visible to a voter after voting and to everyone after close. Named results (who chose what) only for the creator, the audience's officers and system administrators, and only when `results = 'named'`. Anonymous polls never return names to anyone, system administrators included; the votes table keeps `user_id` only to enforce one vote and is never exposed.
- A poll cannot change its options once a vote exists; it may extend `closes_at`.

**Guests.**
- `events.guests_allowed int not null default 0 check (between 0 and 10)`: the most guests one member may bring; 0 means none.
- `rsvps.guests int not null default 0 check (guests >= 0)`; `rsvp_set` takes `p_guests` (default 0), refuses more than `guests_allowed` and refuses guests on `maybe` and `not_going` (stored as 0).
- Capacity counts `going` replies plus their guests. A reply that would exceed it: `PT409 eventsDb.errors.full` (existing key).
- `internal.event_json` adds `guestsAllowed`, `goingCount`, `guestCount`. The organiser's participant export adds a guests column.

**Push.**
- `public.push_subscriptions (id, user_id references members on delete cascade, endpoint text unique, p256dh text, auth text, user_agent text <= 200, created_at, last_ok_at, failures int default 0)`. RLS: own rows only. RPCs `push_subscribe(p_endpoint, p_p256dh, p_auth, p_user_agent)` and `push_unsubscribe(p_endpoint)`.
- `notification_prefs.categories` gains a `push` boolean per category (default `true` for `announcements`, `events`, `chapter`, `approvals`, `account`; `false` for `resources`, `system`). The validation function accepts the new key; old rows read as defaults.
- `public.push_outbox` mirrors `email_outbox` (state, attempts, last_error). Written by the same notify path as email. A subscription with 3 consecutive failures, or a `404` or `410` from the push service, is deleted.
- **Payload rule.** The push payload carries the notification title in the reader's language and a link path. It never carries a body, a name, a chapter or any personal data. The full text is read in the app after sign-in.

Every write function is `security definer` with `search_path` pinned, uses `internal.now()`, is idempotent by `p_request_id` where it writes, writes one audit row where the action is administrative (important flag set, poll created or closed early), and is registered in `app.audit_actions`. pgTAP covers the persona matrix (sysadmin, national admin, Chairman, MC, Scribe, member, minor member, senior, parent, `anon`) for each RPC.

## M2j.2 Important posts and read confirmation (app)

- Composer: two switches under the audience picker, "Important" (shown only with `post.publish`; a line states the weekly cap and the remaining count) and "Ask readers to confirm" (with the reminder delay: none, 1, 3 or 7 days).
- Feed and detail: an "Important" marker (text and icon, not colour alone), placed above the pinned marker. A post that asks for confirmation shows the button "I have read this" at the end of the text, then "Confirmed on <date>".
- Status panel on the detail page for the author and publishers: "<n> of <m> confirmed", a progress bar with a text equivalent, and two tabs (confirmed, not yet), filterable by chapter. CSV export for publishers, audited.
- Home page card "Waiting for your confirmation" listing the reader's unconfirmed posts.

## M2j.3 Polls (app)

- Editor in the post composer and the event editor: question, kind, options (add, remove, reorder by buttons, not drag only), closing time (default 7 days, before the event start for event polls), named or anonymous with a one-line explanation of each.
- Voting: radio or checkbox group with a submit button; the choice can change until close. Results as horizontal bars with counts and percentages in text. Named results open in a `ResponsiveDialog`.
- A post with a poll shows "Poll, closes <date>" on its card.

## M2j.4 Guests (app)

- Event editor: "Guests per member" (0 to 10).
- Reply control: when the event allows guests and the reply is "going", a stepper "Guests coming with me" (0 to the limit). The reply line reads "Going, plus 2 guests".
- Event detail for organisers: going, guests, total against capacity. The attendance page lists guests as a count per member; guests are not named in the app.

## M2j.5 Phone notifications (app and edge)

- Profile, Notifications: a "Phone and desktop notifications" section per device with "Turn on for this device", a test notification button and the category switches for push next to email.
- iPhone and iPad receive Web Push only when the app is added to the home screen (iOS 16.4 and later). The section detects this and shows the steps to add it, in Bulgarian and English.
- The service worker handles `push` (shows the title, opens the link on click, focuses an open tab when there is one) and `pushsubscriptionchange` (re-subscribes).
- Edge function `push-send` (Deno, `npm:web-push` or an equivalent VAPID implementation in `_shared/core`), run by the M4b scheduler every minute and on demand after an important post. Secrets `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (the DeMolay Gmail address as `mailto:`), set by the operator; the public key also goes to the app as `VITE_VAPID_PUBLIC_KEY`. Registered in `supabase/config.jsonc` with `verify_jwt: false` and the service-role check used by `send-outbox`.
- Demo mode: the switches work against the mock, and the test button shows a local notification through the service worker.

## Out of scope

Native apps; SMS; push for chat messages (M2h polls instead, see its decision 4); polls in chat; named guests or guest tickets; payments for guests (M2f); read confirmation on events.

## Checks

The milestone passes the repository's full check list (lint, typecheck, unit, pgTAP with two consecutive resets, `db:shape`, `db:gen:check`, `check-migrations`, functions tests, e2e with `--workers=1`, e2e-db, bundle scan) and the review lenses used for M2h. The `sql-quality` lens adds: anonymous poll votes never leave the database with a user id; the push payload holds no personal data; the important cap is enforced in SQL.

## Questions for the owner (defaults apply until answered)

1. Weekly cap for important posts: 2 per chapter and 2 national. Default as stated.
2. Who sees named read confirmations: the author, publishers of that audience and system administrators. Default as stated.
3. Guests at events by default: 0 (organisers turn it on per event).
4. Push for minors: on, with the payload rule above. Parents can turn it off for a linked minor in M2g's parents section.
