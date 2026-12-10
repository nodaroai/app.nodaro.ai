-- ============================================================================
-- Behavioral proof: the content check's fourth supplier, the default
-- provider `kie` (migration 943, decided 2026-12-10).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000941001 upward), its own runtime
-- environment ('cc-kie-test') and its own days (2020-07).
--
-- WHAT IT PROVES.
--   1. A request check of `kie` can be recorded, as can each of the other
--      three suppliers'; any other supplier is still refused.
--   2. The admin list of checks filters on `kie` (only its rows) and still
--      refuses a supplier it does not know (SQLSTATE 22023).
--   3. The constraint is the one named `content_checks_supplier_check`, the
--      only one on the supplier, left NOT VALID (no scan under the
--      migration's lock), and enforced on every row written (1. above) and
--      every row updated.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/content-check-kie-supplier.behavior.sql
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

-- The statement refused with SQLSTATE 22023.
CREATE FUNCTION pg_temp.assert_refused(label text, stmt text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'ASSERT FAIL [%]: not refused', label;
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  %', label;
END $$;

-- The statement refused by a CHECK constraint (SQLSTATE 23514).
CREATE FUNCTION pg_temp.assert_check_violation(label text, stmt text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'ASSERT FAIL [%]: not refused', label;
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.uid(p_n int) RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-000000941' || lpad(p_n::text, 3, '0'))::uuid $$;

CREATE FUNCTION pg_temp.cc(p_n int, p_supplier text, p_at text) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.content_checks (id, created_at, runtime_env, hook, supplier, model, job_type, mode, decision)
  VALUES (pg_temp.uid(p_n), p_at::timestamptz, 'cc-kie-test', 'request', p_supplier, 'm-k', 'generate-image', 'record', 'would_block')
$$;

-- 1. Every supplier's request check is recorded; another is refused.
SELECT pg_temp.cc(101, 'kie',             '2020-07-10T10:00:00Z');
SELECT pg_temp.cc(102, 'fal',             '2020-07-10T11:00:00Z');
SELECT pg_temp.cc(103, 'replicate',       '2020-07-10T12:00:00Z');
SELECT pg_temp.cc(104, 'alternate-route', '2020-07-10T13:00:00Z');
SELECT pg_temp.cc(105, 'kie',             '2020-07-10T14:00:00Z');
SELECT pg_temp.assert_eq('every supplier recorded', (SELECT count(*)::text FROM public.content_checks WHERE runtime_env = 'cc-kie-test'), '5');
SELECT pg_temp.assert_check_violation('a supplier the record does not know', $s$SELECT pg_temp.cc(106, 'elsewhere', '2020-07-10T15:00:00Z')$s$);

-- 2. The list filters on kie, newest first, and refuses an unknown supplier.
CREATE FUNCTION pg_temp.list(p_supplier text) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.admin_content_check_list('cc-kie-test', '2020-07-10T00:00:00Z', '2020-07-11T00:00:00Z', NULL, NULL, p_supplier, NULL, NULL,
                                         false, false, false, false, 0, 50)
$$;

SELECT pg_temp.assert_eq('list: supplier kie, total', (pg_temp.list('kie') ->> 'total'), '2');
SELECT pg_temp.assert_eq('list: supplier kie, its rows newest first',
  (SELECT string_agg(r ->> 'id', ',' ORDER BY ord) FROM jsonb_array_elements(pg_temp.list('kie') -> 'rows') WITH ORDINALITY AS t(r, ord)),
  pg_temp.uid(105)::text || ',' || pg_temp.uid(101)::text);
SELECT pg_temp.assert_eq('list: supplier fal is still its own', (pg_temp.list('fal') ->> 'total'), '1');
SELECT pg_temp.assert_eq('list: no supplier filter takes them all', (pg_temp.list(NULL) ->> 'total'), '5');
SELECT pg_temp.assert_refused('list: an unknown supplier', $s$SELECT pg_temp.list('elsewhere')$s$);

-- 3. The constraint, by its name: NOT VALID, and enforced on an update as on an insert.
SELECT pg_temp.assert_eq('the supplier constraint is left NOT VALID (never scanned under the lock)',
  (SELECT convalidated::text FROM pg_constraint WHERE conrelid = 'public.content_checks'::regclass AND conname = 'content_checks_supplier_check'),
  'false');
SELECT pg_temp.assert_check_violation('an update to a supplier the record does not know',
  format('UPDATE public.content_checks SET supplier = %L WHERE id = %L', 'elsewhere', pg_temp.uid(101)));
SELECT pg_temp.assert_eq('one supplier constraint only',
  (SELECT count(*)::text FROM pg_constraint WHERE conrelid = 'public.content_checks'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%supplier%'),
  '1');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
