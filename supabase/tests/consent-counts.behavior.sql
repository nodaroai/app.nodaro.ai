-- ============================================================================
-- Behavioral proof: the privacy popup's counts (migration 888).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Touches no account: the table holds counts only.
--
-- WHAT IT PROVES.
--   1. bump_consent_count creates a row at 1 and adds one on each later call,
--      called the way PostgREST calls it (the JSON body read with the
--      function's own parameter types), so `version` arriving as a JSON number
--      reaches the smallint parameter.
--   2. Each part of the key keeps its own count: the other environment, the
--      other version, the other popup, the other country, the other event.
--   3. The table's checks refuse what the route never sends: another
--      environment, the 'out' popup, a version outside 1–99, a country that is
--      not two capitals or '??', an unknown event.
--   4. Only the service role can run the function or read the table.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/consent-counts.behavior.sql mig-test:/tmp/t.sql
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

-- The call PostgREST makes for POST /rest/v1/rpc/bump_consent_count with a JSON body.
CREATE FUNCTION pg_temp.bump(body json) RETURNS void
LANGUAGE sql AS $$
  SELECT public.bump_consent_count(a.p_day, a.p_env, a.p_version, a.p_mode, a.p_country, a.p_event)
  FROM json_to_record(body) AS a(p_day date, p_env text, p_version smallint, p_mode text, p_country text, p_event text);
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

-- 1. A first count, then one more.
SELECT pg_temp.bump('{"p_day":"2026-12-01","p_env":"production","p_version":2,"p_mode":"in","p_country":"DE","p_event":"accept"}');
SELECT pg_temp.assert_eq('a first count is 1',
  (SELECT count::text FROM public.consent_counts WHERE day = '2026-12-01' AND env = 'production' AND version = 2 AND mode = 'in' AND country = 'DE' AND event = 'accept'), '1');
SELECT pg_temp.bump('{"p_day":"2026-12-01","p_env":"production","p_version":2,"p_mode":"in","p_country":"DE","p_event":"accept"}');
SELECT pg_temp.assert_eq('the next one adds one to it',
  (SELECT count::text FROM public.consent_counts WHERE day = '2026-12-01' AND env = 'production' AND version = 2 AND mode = 'in' AND country = 'DE' AND event = 'accept'), '2');

-- 2. Each part of the key keeps its own count.
SELECT pg_temp.bump('{"p_day":"2026-12-02","p_env":"production","p_version":2,"p_mode":"in","p_country":"DE","p_event":"accept"}');
SELECT pg_temp.bump('{"p_day":"2026-12-01","p_env":"staging","p_version":2,"p_mode":"in","p_country":"DE","p_event":"accept"}');
SELECT pg_temp.bump('{"p_day":"2026-12-01","p_env":"production","p_version":1,"p_mode":"in","p_country":"DE","p_event":"accept"}');
SELECT pg_temp.bump('{"p_day":"2026-12-01","p_env":"production","p_version":2,"p_mode":"no","p_country":"DE","p_event":"accept"}');
SELECT pg_temp.bump('{"p_day":"2026-12-01","p_env":"production","p_version":2,"p_mode":"in","p_country":"??","p_event":"accept"}');
SELECT pg_temp.bump('{"p_day":"2026-12-01","p_env":"production","p_version":2,"p_mode":"in","p_country":"DE","p_event":"custom-measure"}');
SELECT pg_temp.assert_eq('seven rows, the first at 2 and every other at 1',
  (SELECT string_agg(count::text, ',' ORDER BY count DESC) FROM public.consent_counts WHERE day IN ('2026-12-01', '2026-12-02')), '2,1,1,1,1,1,1');

-- 3. What the route never sends is refused.
SELECT pg_temp.assert_refused('another environment', '{"p_day":"2026-12-01","p_env":"local","p_version":2,"p_mode":"in","p_country":"DE","p_event":"accept"}');
SELECT pg_temp.assert_refused('the out popup', '{"p_day":"2026-12-01","p_env":"production","p_version":2,"p_mode":"out","p_country":"DE","p_event":"accept"}');
SELECT pg_temp.assert_refused('version 0', '{"p_day":"2026-12-01","p_env":"production","p_version":0,"p_mode":"in","p_country":"DE","p_event":"accept"}');
SELECT pg_temp.assert_refused('version 100', '{"p_day":"2026-12-01","p_env":"production","p_version":100,"p_mode":"in","p_country":"DE","p_event":"accept"}');
SELECT pg_temp.assert_refused('a country in small letters', '{"p_day":"2026-12-01","p_env":"production","p_version":2,"p_mode":"in","p_country":"de","p_event":"accept"}');
SELECT pg_temp.assert_refused('a country of three letters', '{"p_day":"2026-12-01","p_env":"production","p_version":2,"p_mode":"in","p_country":"DEU","p_event":"accept"}');
SELECT pg_temp.assert_refused('an unknown event', '{"p_day":"2026-12-01","p_env":"production","p_version":2,"p_mode":"in","p_country":"DE","p_event":"maybe"}');

-- 4. The service role's alone.
SELECT pg_temp.assert_eq('RLS is on', (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.consent_counts'::regclass), 'true');
SELECT pg_temp.assert_eq('no policy', (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public' AND tablename = 'consent_counts'), '0');
SELECT pg_temp.assert_eq(r || ' cannot run it',
  has_function_privilege(r, 'public.bump_consent_count(date, text, smallint, text, text, text)', 'EXECUTE')::text, 'false')
FROM unnest(ARRAY['anon', 'authenticated']) AS r;
SELECT pg_temp.assert_eq('service_role can run it',
  has_function_privilege('service_role', 'public.bump_consent_count(date, text, smallint, text, text, text)', 'EXECUTE')::text, 'true');
SELECT pg_temp.assert_eq(r || ' cannot read it', has_table_privilege(r, 'public.consent_counts', 'SELECT')::text, 'false')
FROM unnest(ARRAY['anon', 'authenticated']) AS r;
-- The admin route reads the counts with the service role.
SELECT pg_temp.assert_eq('service_role can read it', has_table_privilege('service_role', 'public.consent_counts', 'SELECT')::text, 'true');
SELECT pg_temp.assert_eq(r || ' cannot write it', has_table_privilege(r, 'public.consent_counts', 'INSERT')::text, 'false')
FROM unnest(ARRAY['anon', 'authenticated']) AS r;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
