-- ============================================================================
-- Behavioral proof: the site steps' counts (migrations 892 and 942).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000089001 upward).
--
-- WHAT IT PROVES.
--   1. bump_site_step creates a row at 1 and adds one on each later call,
--      called the way PostgREST calls it (the JSON body read with the
--      function's own parameter types); another country is a row of its own.
--   2. The table's checks refuse what the route never sends: an unknown mark,
--      another environment, an unknown audience, a site, service or reason
--      that is not a slug, a country that is not two capitals or '??', an
--      unknown device.
--   3. A 'pricing_opened' journey step can be written (journey_events_name_check).
--   4. funnel_service_runs counts, per service (the job's origin), the
--      cohort's accounts that asked for a run of it within the window: an
--      account once however often it ran it, never a sub-step, never one of
--      ours, never a run after the window, never an account from before the
--      range.
--   5. Only the service role can run the functions or read the table.
--   6. The admin reads: site_step_sums sums an environment's every-site rows
--      over a range of days (both ends included, staging and other days left
--      out) with each group's first day, the per-site sign-in reasons, and
--      what followed a sign-in offer (a try, an error, the window closed
--      with no try: migration 942) per reason, signed out, summed over the
--      sites;
--      site_step_first_days gives each mark's first day per environment
--      through its own index; funnel_consented_visitor_days counts distinct
--      visitor and UTC day of production's visits in [from, to).
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/site-step-counts.behavior.sql mig-test:/tmp/t.sql
--   docker exec mig-test psql -U postgres -v ON_ERROR_STOP=1 -q -f /tmp/t.sql
-- Expect the last line: NOTICE:  ALL BEHAVIOR ASSERTIONS PASSED
-- ============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert_eq(label text, actual text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: got % expected %', label, coalesce(actual, '<null>'), coalesce(expected, '<null>');
  END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- The call PostgREST makes for POST /rest/v1/rpc/bump_site_step with a JSON body.
CREATE FUNCTION pg_temp.bump(body json) RETURNS void
LANGUAGE sql AS $$
  SELECT public.bump_site_step(a.p_day, a.p_env, a.p_site, a.p_audience, a.p_mark, a.p_service, a.p_reason, a.p_country, a.p_device)
  FROM json_to_record(body) AS a(p_day date, p_env text, p_site text, p_audience text, p_mark text, p_service text, p_reason text, p_country text, p_device text);
$$;

-- The same body with one field changed.
CREATE FUNCTION pg_temp.with(field text, value text) RETURNS json
LANGUAGE sql AS $$
  SELECT (jsonb_build_object(
    'p_day', '2026-12-01', 'p_env', 'production', 'p_site', 'tools.nodaro.ai', 'p_audience', 'out',
    'p_mark', 'signin_shown', 'p_service', 'create-video', 'p_reason', 'gift', 'p_country', 'DE', 'p_device', 'desktop'
  ) || jsonb_build_object(field, value))::json;
$$;

-- A write the table must refuse with a check violation.
CREATE FUNCTION pg_temp.assert_refused(label text, body json) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM pg_temp.bump(body);
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'ok  %', label;
    RETURN;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: the write was accepted', label;
END $$;

-- ── 1. A count, then one more; another country is its own row ──────────────
SELECT pg_temp.bump(pg_temp.with('p_country', 'DE'));
SELECT pg_temp.assert_eq('a first count is 1',
  (SELECT count::text FROM public.site_step_counts WHERE day = '2026-12-01' AND site = 'tools.nodaro.ai' AND country = 'DE'), '1');
SELECT pg_temp.bump(pg_temp.with('p_country', 'DE'));
SELECT pg_temp.assert_eq('the same key again adds one to it',
  (SELECT count::text FROM public.site_step_counts WHERE day = '2026-12-01' AND site = 'tools.nodaro.ai' AND country = 'DE'), '2');
SELECT pg_temp.bump(pg_temp.with('p_country', 'FR'));
SELECT pg_temp.assert_eq('another country is a row of its own',
  (SELECT string_agg(country || '=' || count, ',' ORDER BY country) FROM public.site_step_counts WHERE day = '2026-12-01' AND site = 'tools.nodaro.ai'),
  'DE=2,FR=1');

-- The all-sites row, the all-reasons row, no service or reason, an unknown country and device, and the sign-up mark.
SELECT pg_temp.bump((pg_temp.with('p_site', '*')::jsonb || '{"p_reason":"*"}')::json);
SELECT pg_temp.bump('{"p_day":"2026-12-01","p_env":"staging","p_site":"nodaro.ai","p_audience":"in","p_mark":"visit","p_service":"","p_reason":"","p_country":"??","p_device":""}');
SELECT pg_temp.bump('{"p_day":"2026-12-01","p_env":"production","p_site":"*","p_audience":"in","p_mark":"signup","p_service":"create-video","p_reason":"after-signin-app-login-page","p_country":"??","p_device":"mobile"}');
SELECT pg_temp.assert_eq('the star rows, the empty ones and the sign-up mark are kept',
  (SELECT count(*)::text FROM public.site_step_counts WHERE day = '2026-12-01'), '5');
SELECT pg_temp.bump(pg_temp.with('p_mark', m))
FROM unnest(ARRAY['visit', 'signin_shown', 'pricing_open', 'service_open', 'service_touch', 'generate_blocked', 'resumed_run', 'signup', 'held_back']) AS m;
SELECT pg_temp.assert_eq('every mark of the contract, signup and held_back are taken',
  (SELECT count(DISTINCT mark)::text FROM public.site_step_counts WHERE day = '2026-12-01' AND site = 'tools.nodaro.ai'), '9');

-- ── 2. What the route never sends is refused ────────────────────────────────
SELECT pg_temp.assert_refused('an unknown mark', pg_temp.with('p_mark', 'evil'));
SELECT pg_temp.assert_refused('another environment', pg_temp.with('p_env', 'local'));
SELECT pg_temp.assert_refused('an unknown audience', pg_temp.with('p_audience', 'maybe'));
SELECT pg_temp.assert_refused('a site with a capital', pg_temp.with('p_site', 'Tools.nodaro.ai'));
SELECT pg_temp.assert_refused('a site with a slash', pg_temp.with('p_site', 'nodaro.ai/x'));
SELECT pg_temp.assert_refused('an empty site', pg_temp.with('p_site', ''));
SELECT pg_temp.assert_refused('a service that is not a slug', pg_temp.with('p_service', '-create'));
SELECT pg_temp.assert_refused('a service of 41 characters', pg_temp.with('p_service', repeat('a', 41)));
SELECT pg_temp.assert_refused('a reason with a space', pg_temp.with('p_reason', 'log in'));
SELECT pg_temp.assert_refused('a country in small letters', pg_temp.with('p_country', 'de'));
SELECT pg_temp.assert_refused('an unknown device', pg_temp.with('p_device', 'toaster'));

-- ── 3. The pricing step can be written ──────────────────────────────────────
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000089001', 'ss-a@ss.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000089002', 'ss-b@ss.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000089003', 'ss-c@ss.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000089004', 'ss-d@ss.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000089005', 'ss-z@ss.test', '{}', 'authenticated', 'authenticated');
INSERT INTO public.journey_events (user_id, at, name, props, once_key) VALUES
  ('00000000-0000-4000-8000-000000089001', '2026-11-05T12:00:00Z', 'pricing_opened', '{"site":"tools.nodaro.ai"}', 'pricing_opened:ss-a:2026-11-05');
SELECT pg_temp.assert_eq('a pricing_opened journey step is written',
  (SELECT count(*)::text FROM public.journey_events WHERE name = 'pricing_opened' AND user_id = '00000000-0000-4000-8000-000000089001'), '1');
SELECT pg_temp.assert_eq('the name check is validated',
  (SELECT convalidated::text FROM pg_constraint WHERE conname = 'journey_events_name_check'), 'true');

-- ── 4. The services the cohort ran ──────────────────────────────────────────
-- A: ran create-image twice and create-video once; its sub-step of trends is not its own.
-- B: ran create-image once; its create-music came on day ten, after a seven-day window.
-- C: ran nothing.
-- D: one of ours, ran create-video.
-- Z: signed up before the range, ran create-image inside it.
UPDATE public.profiles SET created_at = '2026-11-03T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000089001';
UPDATE public.profiles SET created_at = '2026-11-04T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000089002';
UPDATE public.profiles SET created_at = '2026-11-05T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000089003';
UPDATE public.profiles SET created_at = '2026-11-06T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000089004';
UPDATE public.profiles SET created_at = '2026-10-20T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000089005';

INSERT INTO public.jobs (id, user_id, status, job_type, created_at, started_at, provider_kind, parent_job_id, input_data) VALUES
  ('00000000-0000-4000-8000-000000089011', '00000000-0000-4000-8000-000000089001', 'completed', 'generate-image', '2026-11-03T13:00:00Z', '2026-11-03T13:00:01Z', 'kie-standard', NULL, '{"type":"generate-image","origin":"create-image"}'),
  ('00000000-0000-4000-8000-000000089012', '00000000-0000-4000-8000-000000089001', 'completed', 'generate-image', '2026-11-04T13:00:00Z', '2026-11-04T13:00:01Z', 'kie-standard', NULL, '{"type":"generate-image","origin":"create-image"}'),
  ('00000000-0000-4000-8000-000000089013', '00000000-0000-4000-8000-000000089001', 'completed', 'generate-video', '2026-11-05T13:00:00Z', '2026-11-05T13:00:01Z', 'kie-standard', NULL, '{"type":"generate-video","origin":"create-video"}'),
  ('00000000-0000-4000-8000-000000089014', '00000000-0000-4000-8000-000000089001', 'completed', 'generate-image', '2026-11-05T13:00:02Z', '2026-11-05T13:00:03Z', 'kie-standard', '00000000-0000-4000-8000-000000089013', '{"type":"generate-image","origin":"trends"}'),
  ('00000000-0000-4000-8000-000000089015', '00000000-0000-4000-8000-000000089002', 'completed', 'generate-image', '2026-11-04T13:00:00Z', '2026-11-04T13:00:01Z', 'kie-standard', NULL, '{"type":"generate-image","origin":"create-image"}'),
  ('00000000-0000-4000-8000-000000089016', '00000000-0000-4000-8000-000000089002', 'completed', 'generate-music', '2026-11-14T13:00:00Z', '2026-11-14T13:00:01Z', 'kie-standard', NULL, '{"type":"generate-music","origin":"create-music"}'),
  ('00000000-0000-4000-8000-000000089017', '00000000-0000-4000-8000-000000089004', 'completed', 'generate-video', '2026-11-06T13:00:00Z', '2026-11-06T13:00:01Z', 'kie-standard', NULL, '{"type":"generate-video","origin":"create-video"}'),
  ('00000000-0000-4000-8000-000000089018', '00000000-0000-4000-8000-000000089005', 'completed', 'generate-image', '2026-11-05T13:00:00Z', '2026-11-05T13:00:01Z', 'kie-standard', NULL, '{"type":"generate-image","origin":"create-image"}'),
  -- A run without an origin names no service.
  ('00000000-0000-4000-8000-000000089019', '00000000-0000-4000-8000-000000089003', 'completed', 'generate-image', '2026-11-05T13:00:00Z', '2026-11-05T13:00:01Z', 'kie-standard', NULL, '{"type":"generate-image"}');

CREATE FUNCTION pg_temp.services(p_window integer) RETURNS text
LANGUAGE sql AS $$
  SELECT public.funnel_service_runs('2026-11-02T00:00:00Z', '2026-11-16T00:00:00Z', p_window, ARRAY['00000000-0000-4000-8000-000000089004']::uuid[])::text
$$;

SELECT pg_temp.assert_eq('per service, the accounts that ran it within seven days: once each, no sub-step, not ours, not from before the range',
  pg_temp.services(7), '[{"service": "create-image", "accounts": 2}, {"service": "create-video", "accounts": 1}]');
SELECT pg_temp.assert_eq('a longer window takes in B''s music on day ten',
  pg_temp.services(14), '[{"service": "create-image", "accounts": 2}, {"service": "create-music", "accounts": 1}, {"service": "create-video", "accounts": 1}]');
SELECT pg_temp.assert_eq('without the list of ours, our account counts too',
  public.funnel_service_runs('2026-11-02T00:00:00Z', '2026-11-16T00:00:00Z', 7)::text,
  '[{"service": "create-image", "accounts": 2}, {"service": "create-video", "accounts": 2}]');
SELECT pg_temp.assert_eq('nobody in the range gives an empty list',
  public.funnel_service_runs('2025-01-01T00:00:00Z', '2025-01-02T00:00:00Z', 7)::text, '[]');


-- ── 6. The admin reads ──────────────────────────────────────────────────────
-- Their own days (2025-03), so the rows above take no part.
CREATE FUNCTION pg_temp.put(p_day date, p_env text, p_site text, p_audience text, p_mark text, p_service text, p_reason text, p_country text, p_count bigint) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.site_step_counts (day, env, site, audience, mark, service, reason, country, device, count)
  VALUES (p_day, p_env, p_site, p_audience, p_mark, p_service, p_reason, p_country, '', p_count);
$$;
SELECT pg_temp.put('2025-03-01', 'production', '*', 'out', 'visit', '', '*', 'DE', 3);
SELECT pg_temp.put('2025-03-01', 'production', '*', 'out', 'visit', '', '*', 'FR', 2);
SELECT pg_temp.put('2025-03-03', 'production', '*', 'out', 'visit', '', '*', 'DE', 4);
-- Outside the range on both sides, on staging, and a site's own row: none counted.
SELECT pg_temp.put('2025-02-28', 'production', '*', 'out', 'visit', '', '*', 'DE', 100);
SELECT pg_temp.put('2025-03-04', 'production', '*', 'out', 'visit', '', '*', 'DE', 100);
SELECT pg_temp.put('2025-03-02', 'staging', '*', 'out', 'visit', '', '*', 'DE', 100);
SELECT pg_temp.put('2025-03-02', 'production', 'tools.nodaro.ai', 'out', 'visit', '', '*', 'DE', 100);
SELECT pg_temp.put('2025-03-02', 'production', '*', 'out', 'service_open', 'create-video', '*', 'DE', 5);
SELECT pg_temp.put('2025-03-02', 'production', '*', 'out', 'held_back', '', '*', '??', 7);
-- The sign-in reasons, per site: summed over the sites, never the every-reason row.
SELECT pg_temp.put('2025-03-02', 'production', 'tools.nodaro.ai', 'out', 'signin_shown', '', 'gift', 'DE', 2);
SELECT pg_temp.put('2025-03-02', 'production', 'nodaro.ai', 'out', 'signin_shown', '', 'gift', 'DE', 1);
SELECT pg_temp.put('2025-03-03', 'production', 'app.nodaro.ai', 'out', 'signin_shown', '', 'app-login-page', 'FR', 4);
SELECT pg_temp.put('2025-03-03', 'production', 'app.nodaro.ai', 'out', 'signin_shown', '', '*', 'FR', 4);
SELECT pg_temp.put('2025-03-03', 'production', 'app.nodaro.ai', 'in', 'signin_shown', '', 'gift', 'FR', 9);
SELECT pg_temp.put('2025-03-03', 'staging', 'app.nodaro.ai', 'out', 'signin_shown', '', 'gift', 'FR', 9);
-- What followed a sign-in offer (942): the table takes the three marks, and the read sums them per reason over the sites.
SELECT pg_temp.put('2025-03-02', 'production', 'tools.nodaro.ai', 'out', 'signin_tried', '', 'google', 'DE', 3);
SELECT pg_temp.put('2025-03-03', 'production', 'nodaro.ai', 'out', 'signin_tried', '', 'google', 'DE', 2);
SELECT pg_temp.put('2025-03-03', 'production', 'app.nodaro.ai', 'out', 'signin_tried', '', 'password', 'FR', 1);
SELECT pg_temp.put('2025-03-03', 'production', 'app.nodaro.ai', 'out', 'signin_error', '', 'wrong-password', 'FR', 1);
SELECT pg_temp.put('2025-03-02', 'production', 'tools.nodaro.ai', 'out', 'signin_closed', '', 'product-action', 'DE', 6);
-- Never the every-reason row, a signed-in page's, staging's or a day outside the range.
SELECT pg_temp.put('2025-03-02', 'production', 'tools.nodaro.ai', 'out', 'signin_closed', '', '*', 'DE', 6);
SELECT pg_temp.put('2025-03-02', 'production', 'tools.nodaro.ai', 'in', 'signin_tried', '', 'google', 'DE', 50);
SELECT pg_temp.put('2025-03-02', 'staging', 'tools.nodaro.ai', 'out', 'signin_tried', '', 'google', 'DE', 50);
SELECT pg_temp.put('2025-03-04', 'production', 'tools.nodaro.ai', 'out', 'signin_error', '', 'network', 'DE', 50);

SELECT pg_temp.assert_eq('the every-site totals of production in the range, both ends included, with their first day',
  (public.site_step_sums('production', '2025-03-01', '2025-03-03') -> 'totals')::text,
  '[{"mark": "held_back", "count": 7, "reason": "*", "service": "", "audience": "out", "first_day": "2025-03-02"}, '
  || '{"mark": "service_open", "count": 5, "reason": "*", "service": "create-video", "audience": "out", "first_day": "2025-03-02"}, '
  || '{"mark": "visit", "count": 9, "reason": "*", "service": "", "audience": "out", "first_day": "2025-03-01"}]');
SELECT pg_temp.assert_eq('the sign-in reasons summed over the sites, signed out and production only',
  (public.site_step_sums('production', '2025-03-01', '2025-03-03') -> 'signin_reasons')::text,
  '[{"count": 4, "reason": "app-login-page"}, {"count": 3, "reason": "gift"}]');
SELECT pg_temp.assert_eq('what followed a sign-in offer, per mark and reason, summed over the sites, signed out and production only',
  (public.site_step_sums('production', '2025-03-01', '2025-03-03') -> 'signin_outcome_reasons')::text,
  '[{"mark": "signin_closed", "count": 6, "reason": "product-action"}, '
  || '{"mark": "signin_error", "count": 1, "reason": "wrong-password"}, '
  || '{"mark": "signin_tried", "count": 5, "reason": "google"}, '
  || '{"mark": "signin_tried", "count": 1, "reason": "password"}]');
SELECT pg_temp.assert_eq('a range with nothing gives empty lists',
  public.site_step_sums('production', '2024-01-01', '2024-01-02')::text, '{"totals": [], "signin_reasons": [], "signin_outcome_reasons": []}');

SELECT pg_temp.assert_eq('each mark''s first day per environment',
  (public.site_step_first_days('staging'))::text,
  '{"visit": "2025-03-02", "signin_shown": "2025-03-03", "signin_tried": "2025-03-02"}');
SELECT pg_temp.assert_eq('production''s first visit is its earliest',
  public.site_step_first_days('production') ->> 'visit', '2025-02-28');
SELECT pg_temp.assert_eq('the first days are read through (env, mark, day)',
  (SELECT pg_get_indexdef(indexrelid) FROM pg_index WHERE indexrelid = 'public.idx_site_step_counts_env_mark_day'::regclass),
  'CREATE INDEX idx_site_step_counts_env_mark_day ON public.site_step_counts USING btree (env, mark, day)');

-- The consented visits: one visitor twice on one UTC day is one, on the next day another; a staging copy and the range's end are out.
INSERT INTO public.visitor_sessions (id, visitor_id, started_at, site, landing_path, channel) VALUES
  ('00000000-0000-4000-8000-000000089101', '00000000-0000-4000-8000-000000089201', '2025-03-01T00:00:00Z', 'nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000089102', '00000000-0000-4000-8000-000000089201', '2025-03-01T23:59:59Z', 'tools.nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000089103', '00000000-0000-4000-8000-000000089201', '2025-03-02T00:00:00Z', 'nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000089104', '00000000-0000-4000-8000-000000089202', '2025-03-02T10:00:00Z', 'app.nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000089105', '00000000-0000-4000-8000-000000089203', '2025-03-02T10:00:00Z', 'next.tools.nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000089106', '00000000-0000-4000-8000-000000089204', '2025-03-03T00:00:00Z', 'nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000089107', '00000000-0000-4000-8000-000000089205', '2025-02-28T23:59:59Z', 'nodaro.ai', '/', 'direct');
SELECT pg_temp.assert_eq('distinct visitor and UTC day of production''s visits in [from, to)',
  public.funnel_consented_visitor_days('2025-03-01T00:00:00Z', '2025-03-03T00:00:00Z')::text, '3');

-- ── 5. The service role's alone ─────────────────────────────────────────────
SELECT pg_temp.assert_eq('RLS is on', (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.site_step_counts'::regclass), 'true');
SELECT pg_temp.assert_eq('no policy', (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public' AND tablename = 'site_step_counts'), '0');
SELECT pg_temp.assert_eq(r || ' cannot bump',
  has_function_privilege(r, 'public.bump_site_step(date, text, text, text, text, text, text, text, text)', 'EXECUTE')::text, 'false')
FROM unnest(ARRAY['anon', 'authenticated']) AS r;
SELECT pg_temp.assert_eq('service_role can bump',
  has_function_privilege('service_role', 'public.bump_site_step(date, text, text, text, text, text, text, text, text)', 'EXECUTE')::text, 'true');
SELECT pg_temp.assert_eq(r || ' cannot read the services',
  has_function_privilege(r, 'public.funnel_service_runs(timestamptz, timestamptz, integer, uuid[])', 'EXECUTE')::text, 'false')
FROM unnest(ARRAY['anon', 'authenticated']) AS r;
SELECT pg_temp.assert_eq('service_role can read the services',
  has_function_privilege('service_role', 'public.funnel_service_runs(timestamptz, timestamptz, integer, uuid[])', 'EXECUTE')::text, 'true');
SELECT pg_temp.assert_eq(r || ' cannot run ' || f, has_function_privilege(r, f, 'EXECUTE')::text, 'false')
FROM unnest(ARRAY['anon', 'authenticated']) AS r,
     unnest(ARRAY['public.site_step_sums(text, date, date)', 'public.site_step_first_days(text)', 'public.funnel_consented_visitor_days(timestamptz, timestamptz)']) AS f;
SELECT pg_temp.assert_eq('service_role can run ' || f, has_function_privilege('service_role', f, 'EXECUTE')::text, 'true')
FROM unnest(ARRAY['public.site_step_sums(text, date, date)', 'public.site_step_first_days(text)', 'public.funnel_consented_visitor_days(timestamptz, timestamptz)']) AS f;
SELECT pg_temp.assert_eq(f || ' runs with the owner''s rights and an empty search path',
  (SELECT (prosecdef AND proconfig = ARRAY['search_path=""'])::text FROM pg_proc WHERE oid = f::regprocedure), 'true')
FROM unnest(ARRAY['public.site_step_sums(text, date, date)', 'public.site_step_first_days(text)', 'public.funnel_consented_visitor_days(timestamptz, timestamptz)']) AS f;
SELECT pg_temp.assert_eq(r || ' cannot read the table', has_table_privilege(r, 'public.site_step_counts', 'SELECT')::text, 'false')
FROM unnest(ARRAY['anon', 'authenticated']) AS r;
SELECT pg_temp.assert_eq(r || ' cannot write the table', has_table_privilege(r, 'public.site_step_counts', 'INSERT')::text, 'false')
FROM unnest(ARRAY['anon', 'authenticated']) AS r;
SELECT pg_temp.assert_eq('service_role can read the table', has_table_privilege('service_role', 'public.site_step_counts', 'SELECT')::text, 'true');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
