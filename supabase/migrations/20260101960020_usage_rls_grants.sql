-- M2g.1: no grant at all on the usage tables to anon or authenticated, and no policy: every read goes through
-- the definer RPCs of …960050 and …960060, every write through …960030 and …960040.
revoke all on public.usage_sessions, public.usage_events, public.usage_daily, public.usage_geo_attribution,
  app.usage_features from public, anon, authenticated;
