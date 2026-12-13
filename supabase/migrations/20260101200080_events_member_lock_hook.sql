-- Registers the locked-account cleanup in the foundation hook registry. set_member_status calls
-- internal.run_member_lock_hooks(uid) on suspend and expel, in the same transaction, so the seats of
-- future events are freed. No trigger on members is added.
insert into internal.member_lock_hooks (fn)
values ('internal.release_user_rsvps(uuid)'::regprocedure::regproc)
on conflict do nothing;
