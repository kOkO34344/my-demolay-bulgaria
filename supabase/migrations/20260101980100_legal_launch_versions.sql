-- M2i.2: the launch versions of the three consent documents. Reference data (no personal data), not a seed.
-- The old current row of each kind stops being current first (the unique current index allows one), then the launch row is inserted.
-- The version is the latest version among the documents behind the box (decision C2); the value is set by M2i.0 from the final texts.
update public.consent_documents set is_current = false where kind in ('privacy', 'terms', 'photo') and is_current;
insert into public.consent_documents (kind, version, is_current, published_at) values
  ('privacy', '2027-01', true, '2027-01-01T00:00:00Z'),
  ('terms', '2027-01', true, '2027-01-01T00:00:00Z'),
  ('photo', '2027-01', true, '2027-01-01T00:00:00Z');
