-- The senior transition (M2d.1, R2): a scheduled job moves every active member who has turned SENIOR_AGE to the
-- member type senior, on the Europe/Sofia calendar date. It changes member_type only: never a role assignment,
-- status, chapter or consent (an officer keeps his office until his term ends, whatever his type). Idempotent,
-- locks members for update skip locked, writes one member.promoted_senior row per promoted member with a null
-- actor, and queues one congratulation e-mail per promoted member with an account (a direct outbox insert: a
-- notification would mail only members who opted in). An unclaimed person record is promoted the same way and
-- gets no e-mail. M4b's scheduled function calls service_senior_transition_run (M2d.9).

create function internal.senior_transition_run(p_at timestamptz default internal.now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_date date := internal.sofia_date(p_at);
  v_age int := app.limit('SENIOR_AGE');
  m record;
  v_members int := 0;
  v_people int := 0;
begin
  for m in
    select mm.user_id, mm.chapter_id, mm.language, mm.first_name_en, mm.first_name_bg
      from public.members mm
      join public.member_private mp on mp.user_id = mm.user_id
     where mm.status = 'active' and mm.member_type = 'active' and internal.age_on(mp.birth_date, v_date) >= v_age
     order by mm.user_id
       for update of mm skip locked
  loop
    update public.members set member_type = 'senior' where user_id = m.user_id;
    perform internal.audit_append('member.promoted_senior', 'member', m.user_id::text, m.chapter_id, m.user_id,
      'peopleDb.audit.promotedSenior', '{}', '{}', null, true);
    if not exists (select 1 from public.email_outbox o where o.user_id = m.user_id and o.key = 'peopleDb.notifications.seniorCongrats') then
      insert into public.email_outbox (user_id, category, key, params, mode)
      values (m.user_id, 'account', 'peopleDb.notifications.seniorCongrats',
              pg_catalog.jsonb_build_object('firstName', pg_catalog.jsonb_build_object('en', m.first_name_en, 'bg', m.first_name_bg),
                                            'language', m.language, 'link', '/helpdesk?new=1&subject=advisor'),
              'immediate');
    end if;
    v_members := v_members + 1;
  end loop;

  -- a person with no account (never claimed, or whose claim was erased): the record's own date decides; with no
  -- birth date the majority date plus the years between the adult age and the senior age does
  update public.person_records p set member_type = 'senior'
   where p.member_type = 'active'
     and not exists (select 1 from public.members x where x.user_id = p.claimed_user_id)
     and (case when p.birth_date is not null then internal.age_on(p.birth_date, v_date) >= v_age
               when p.majority_on is not null then internal.age_on(p.majority_on, v_date) >= v_age - app.limit('ADULT_AGE')
               else false end);
  get diagnostics v_people = row_count;
  return pg_catalog.jsonb_build_object('promotedMembers', v_members, 'promotedPeople', v_people);
end $$;

create function public.service_senior_transition_run(p_at timestamptz default null) returns jsonb
language sql security definer set search_path = '' as $$
  select internal.senior_transition_run(coalesce(p_at, internal.now()))
$$;

revoke all on function internal.senior_transition_run(timestamptz) from public, anon, authenticated;
revoke all on function public.service_senior_transition_run(timestamptz) from public, anon, authenticated;
grant execute on function public.service_senior_transition_run(timestamptz) to service_role;
