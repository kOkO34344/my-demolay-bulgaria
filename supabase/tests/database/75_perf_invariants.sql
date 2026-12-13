-- Performance invariants: row-independent and set-based policy helpers are InitPlans (evaluated once
-- per statement), never per-row calls; policy columns and foreign keys are indexed.
begin;
select plan(14);


-- members (three policy branches built from chapters_for and is_active)
select alike(tests.explain_as('u-officer', 'select user_id from public.members'), '%InitPlan%', 'members policy uses InitPlans');
select unalike(tests.explain_as('u-officer', 'select user_id from public.members'), '%app.chapters_for(%', 'members policy has no per-row chapters_for call');
select unalike(tests.explain_as('u-officer', 'select user_id from public.members'), '%app.is_active(%', 'members policy has no per-row is_active call');

-- assignment tables use the denormalized member_chapter_id with chapters_for
select alike(tests.explain_as('u-officer', 'select id from public.role_assignments'), '%InitPlan%', 'role_assignments policy uses InitPlans');
select unalike(tests.explain_as('u-officer', 'select id from public.role_assignments'), '%app.chapters_for(%', 'role_assignments policy has no per-row chapters_for call');
select alike(tests.explain_as('u-officer', 'select id from public.special_assignments'), '%InitPlan%', 'special_assignments policy uses InitPlans');

-- row-independent helper (can_anywhere) on a tiny table
select unalike(tests.explain_as('u-admin', 'select id from public.position_role_mappings'), '%app.can_anywhere(%', 'position_role_mappings policy has no per-row can_anywhere call');

-- chapter_details and parent links
select alike(tests.explain_as('u-officer', 'select chapter_id from public.chapter_details'), '%InitPlan%', 'chapter_details policy uses InitPlans');
select unalike(tests.explain_as('u-officer', 'select chapter_id from public.chapter_details'), '%app.chapters_for(%', 'chapter_details policy has no per-row chapters_for call');
select unalike(tests.explain_as('u-parent', 'select id from public.parent_child_links'), '%app.chapters_for(%', 'parent_child_links policy has no per-row chapters_for call');

-- own-row policies compare against an InitPlan uid, not a per-row auth.uid()
select unalike(tests.explain_as('u-member', 'select user_id from public.member_private'), '%auth.uid()%', 'member_private compares with an InitPlan uid');
select unalike(tests.explain_as('u-member', 'select id from public.notifications'), '%auth.uid()%', 'notifications compares with an InitPlan uid');

-- policy and FK columns are indexed (a sequential scan on a policy column would show in the lint file too)
select is((select count(*)::int from pg_index i join pg_class c on c.oid = i.indrelid where c.relname = 'members' and c.relnamespace = 'public'::regnamespace
            and i.indkey[0] in (select attnum from pg_attribute where attrelid = c.oid and attname = 'chapter_id')), 1, 'members.chapter_id is indexed');
select is((select count(*)::int from pg_index i join pg_class c on c.oid = i.indrelid where c.relname = 'role_assignments' and c.relnamespace = 'public'::regnamespace
            and i.indkey[0] in (select attnum from pg_attribute where attrelid = c.oid and attname = 'member_chapter_id')), 1, 'role_assignments.member_chapter_id is indexed');

select * from finish();
rollback;
