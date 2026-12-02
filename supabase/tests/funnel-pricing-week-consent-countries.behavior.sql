-- ============================================================================
-- Behavioral proof: opened pricing per sign-up week and the consent counts per
-- country (migration 898).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000089801 upward) and its own days
-- (2024-06), so no other proof's rows take part.
--
-- What it pins:
--   funnel_account_weeks() answers pricing_opened: an account that opened the
--     pricing inside its window counts in its week, one that opened it after
--     does not, and the other columns are unchanged;
--   funnel_consent_by_country(): production's every-site visit rows per
--     country (signed out and signed in, both ends of the range included)
--     beside the consented visitor-days, each placed in the country of its
--     first visit that day; a country on one side only is listed with 0 on
--     the other; '??' for an unknown country; staging, a site's own row,
--     another mark and a staging copy's visits are not counted;
--   and that nobody but the server may ask.
--
-- Run locally: as supabase/tests/funnel-accounts.behavior.sql says.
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

-- ── 1. Opened pricing per sign-up week ──────────────────────────────────────
-- A: opened the pricing on its second day.  B: on its tenth (after a 7-day window).  C: never.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000089801', 'fp-a@fp.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000089802', 'fp-b@fp.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000089803', 'fp-c@fp.test', '{}', 'authenticated', 'authenticated');
UPDATE public.profiles SET created_at = '2024-06-04T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000089801';
UPDATE public.profiles SET created_at = '2024-06-05T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000089802';
UPDATE public.profiles SET created_at = '2024-06-06T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000089803';
INSERT INTO public.journey_events (user_id, at, name, props, once_key) VALUES
  ('00000000-0000-4000-8000-000000089801', '2024-06-05T09:00:00Z', 'pricing_opened', '{"site":"app.nodaro.ai"}', 'fp:pricing:a'),
  ('00000000-0000-4000-8000-000000089802', '2024-06-15T09:00:00Z', 'pricing_opened', '{"site":"app.nodaro.ai"}', 'fp:pricing:b');

SELECT pg_temp.assert_eq('a week counts the accounts that opened the pricing within the window',
  (SELECT string_agg(concat_ws(' ', w ->> 'week', w ->> 'signed_up', w ->> 'pricing_opened', w ->> 'checkout_started', w ->> 'paid'), ' | ' ORDER BY w ->> 'week')
   FROM jsonb_array_elements(public.funnel_account_weeks('2024-06-03T00:00:00Z', '2024-06-10T00:00:00Z', 7)) w),
  '2024-06-03 3 1 0 0');
SELECT pg_temp.assert_eq('a longer window takes in the later opening',
  (SELECT string_agg(w ->> 'pricing_opened', ' ')
   FROM jsonb_array_elements(public.funnel_account_weeks('2024-06-03T00:00:00Z', '2024-06-10T00:00:00Z', 14)) w),
  '2');
SELECT pg_temp.assert_eq('the funnel and the weeks agree on it',
  public.funnel_accounts('2024-06-03T00:00:00Z', '2024-06-10T00:00:00Z', 7) ->> 'pricing_opened', '1');
SELECT pg_temp.assert_eq('the week keys',
  (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(public.funnel_account_weeks('2024-06-03T00:00:00Z', '2024-06-10T00:00:00Z', 7) -> 0) k),
  'checkout_started,credits_granted,first_generation,paid,pricing_opened,signed_up,week');

-- ── 2. Visitors who allow tracking, per country ─────────────────────────────
CREATE FUNCTION pg_temp.put(p_day date, p_env text, p_site text, p_audience text, p_mark text, p_country text, p_count bigint) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.site_step_counts (day, env, site, audience, mark, service, reason, country, device, count)
  VALUES (p_day, p_env, p_site, p_audience, p_mark, '', '*', p_country, '', p_count);
$$;
SELECT pg_temp.put('2024-06-01', 'production', '*', 'out', 'visit', 'DE', 10);
SELECT pg_temp.put('2024-06-03', 'production', '*', 'in', 'visit', 'DE', 2);
SELECT pg_temp.put('2024-06-02', 'production', '*', 'out', 'visit', 'FR', 5);
SELECT pg_temp.put('2024-06-02', 'production', '*', 'out', 'visit', '??', 1);
-- Not counted: outside the range, staging, a site's own row, another mark.
SELECT pg_temp.put('2024-05-31', 'production', '*', 'out', 'visit', 'DE', 100);
SELECT pg_temp.put('2024-06-04', 'production', '*', 'out', 'visit', 'DE', 100);
SELECT pg_temp.put('2024-06-02', 'staging', '*', 'out', 'visit', 'DE', 100);
SELECT pg_temp.put('2024-06-02', 'production', 'tools.nodaro.ai', 'out', 'visit', 'DE', 100);
SELECT pg_temp.put('2024-06-02', 'production', '*', 'out', 'signin_shown', 'DE', 100);

-- V1: DE then FR on one day (one visitor-day, in DE), FR on the next.  V2: no country.
-- V3: only in IT (no count there).  V4: a staging copy.  V5: after the range.
INSERT INTO public.visitor_sessions (id, visitor_id, started_at, site, landing_path, channel, country) VALUES
  ('00000000-0000-4000-8000-000000089901', '00000000-0000-4000-8000-000000089951', '2024-06-01T08:00:00Z', 'nodaro.ai', '/', 'direct', 'DE'),
  ('00000000-0000-4000-8000-000000089902', '00000000-0000-4000-8000-000000089951', '2024-06-01T20:00:00Z', 'tools.nodaro.ai', '/', 'direct', 'FR'),
  ('00000000-0000-4000-8000-000000089903', '00000000-0000-4000-8000-000000089951', '2024-06-02T08:00:00Z', 'nodaro.ai', '/', 'direct', 'FR'),
  ('00000000-0000-4000-8000-000000089904', '00000000-0000-4000-8000-000000089952', '2024-06-03T23:59:59Z', 'nodaro.ai', '/', 'direct', NULL),
  ('00000000-0000-4000-8000-000000089905', '00000000-0000-4000-8000-000000089953', '2024-06-02T08:00:00Z', 'nodaro.ai', '/', 'direct', 'IT'),
  ('00000000-0000-4000-8000-000000089906', '00000000-0000-4000-8000-000000089954', '2024-06-02T08:00:00Z', 'next.tools.nodaro.ai', '/', 'direct', 'DE'),
  ('00000000-0000-4000-8000-000000089907', '00000000-0000-4000-8000-000000089955', '2024-06-04T00:00:00Z', 'nodaro.ai', '/', 'direct', 'DE');

SELECT pg_temp.assert_eq('per country: the visitor-days counted and the consented ones, the most visited first',
  public.funnel_consent_by_country('2024-06-01', '2024-06-03')::text,
  '[{"country": "DE", "visitor_days": 12, "consented_days": 1}, '
  || '{"country": "FR", "visitor_days": 5, "consented_days": 1}, '
  || '{"country": "??", "visitor_days": 1, "consented_days": 1}, '
  || '{"country": "IT", "visitor_days": 0, "consented_days": 1}]');
SELECT pg_temp.assert_eq('a range with nothing gives an empty list',
  public.funnel_consent_by_country('2001-01-01', '2001-01-02')::text, '[]');

-- ── 3. The service role's alone ─────────────────────────────────────────────
SELECT pg_temp.assert_eq(r || ' cannot run ' || f, has_function_privilege(r, f, 'EXECUTE')::text, 'false')
FROM unnest(ARRAY['anon', 'authenticated']) AS r,
     unnest(ARRAY['public.funnel_consent_by_country(date, date)', 'public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[])']) AS f;
SELECT pg_temp.assert_eq('service_role can run ' || f, has_function_privilege('service_role', f, 'EXECUTE')::text, 'true')
FROM unnest(ARRAY['public.funnel_consent_by_country(date, date)', 'public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[])']) AS f;
SELECT pg_temp.assert_eq(f || ' runs with the owner''s rights and an empty search path',
  (SELECT (prosecdef AND proconfig = ARRAY['search_path=""'])::text FROM pg_proc WHERE oid = f::regprocedure), 'true')
FROM unnest(ARRAY['public.funnel_consent_by_country(date, date)', 'public.funnel_account_weeks(timestamptz, timestamptz, integer, uuid[])']) AS f;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
