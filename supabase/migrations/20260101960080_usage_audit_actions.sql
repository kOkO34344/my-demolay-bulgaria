-- M2g.1: the audit code of the per-person usage reads (entity type `member`). Usage rows themselves are not
-- audited (operational records).
insert into app.audit_actions (code) values ('usage.user_viewed') on conflict do nothing;
