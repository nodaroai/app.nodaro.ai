-- ============================================================================
-- Behavioral proof: a blocked result's files held for an admin's review
-- (migration 945, decided 2026-12-09).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000945001 upward) and its own
-- runtime environments ('cc-held-a', 'cc-held-b').
--
-- WHAT IT PROVES.
--   1. A record written before the hold existed, and every record while the
--      switch is off, reads `held_state = 'none'` with nothing held.
--   2. A record moves none -> pending -> held -> purged as the server writes
--      it, each step a compare-and-set on the state it expects (a second
--      'none' -> 'pending' matches no row).
--   3. Any other state, a held_sources that is not a list, a hold that names
--      no files, no expiry, or two lists of different lengths are refused.
--   4. The new columns are the server's alone: no client role may read,
--      insert or update them; the CHECKs are left NOT VALID (no scan under the
--      migration's lock).
--   5. The sweeps' read is a partial index of pending and held records, by
--      install and expiry (migration 946), and a purged record leaves it.
--   6. A claim is a compare-and-set on `held_attempt_at`: a second claim with
--      the value the first one replaced matches no row.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/content-check-held-files.behavior.sql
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
LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-000000945' || lpad(p_n::text, 3, '0'))::uuid $$;

CREATE FUNCTION pg_temp.blocked(p_n int, p_env text) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.content_checks (id, runtime_env, hook, supplier, mode, decision)
  VALUES (pg_temp.uid(p_n), p_env, 'result', 'fal', 'enforce', 'blocked')
$$;

-- 1. A record before the hold, and every record while the switch is off: nothing held.
SELECT pg_temp.blocked(101, 'cc-held-a');
SELECT pg_temp.assert_eq('a new record holds nothing',
  (SELECT held_state || '|' || coalesce(held_sources::text, '<null>') || '|' || coalesce(held_purged_at::text, '<null>') FROM public.content_checks WHERE id = pg_temp.uid(101)),
  'none|<null>|<null>');

-- 2. none -> pending -> held -> purged, each a compare-and-set on the state it expects.
CREATE FUNCTION pg_temp.plan(p_n int) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  UPDATE public.content_checks
     SET held_state = 'pending',
         held_keys = ARRAY['held/content-check/a/0/x.mp4', 'held/content-check/a/1/y.png'],
         held_sources = '[{"source":"videos/x.mp4","from":"output","held":null},{"source":"videos/x-master.mov","from":"stored","held":null}]'::jsonb,
         held_until = now() + interval '7 days'
   WHERE id = pg_temp.uid(p_n) AND held_state = 'none';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

SELECT pg_temp.assert_eq('the hold is planned over a record holding nothing', pg_temp.plan(101)::text, '1');
SELECT pg_temp.assert_eq('a second plan matches no row', pg_temp.plan(101)::text, '0');

CREATE FUNCTION pg_temp.move(p_n int, p_from text, p_set text) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  EXECUTE format('UPDATE public.content_checks SET %s WHERE id = %L AND held_state = %L', p_set, pg_temp.uid(p_n), p_from);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

SELECT pg_temp.assert_eq('pending -> held',
  pg_temp.move(101, 'pending', $s$held_state = 'held', held_sources = '[{"source":"videos/x.mp4","from":"output","held":true,"bytes":5},{"source":"videos/x-master.mov","from":"stored","held":false}]'::jsonb$s$)::text, '1');
SELECT pg_temp.assert_eq('a second finish matches no row', pg_temp.move(101, 'pending', $s$held_state = 'held'$s$)::text, '0');
SELECT pg_temp.assert_eq('held -> purged', pg_temp.move(101, 'held', $s$held_state = 'purged', held_purged_at = now()$s$)::text, '1');
SELECT pg_temp.assert_eq('a second purge matches no row', pg_temp.move(101, 'held', $s$held_state = 'purged'$s$)::text, '0');

-- 3. What the record refuses.
SELECT pg_temp.blocked(102, 'cc-held-a');
SELECT pg_temp.assert_check_violation('a state the record does not know',
  format($s$UPDATE public.content_checks SET held_state = 'released' WHERE id = %L$s$, pg_temp.uid(102)));
SELECT pg_temp.assert_check_violation('held sources that are not a list',
  format($s$UPDATE public.content_checks SET held_sources = '{"source":"x"}'::jsonb WHERE id = %L$s$, pg_temp.uid(102)));
SELECT pg_temp.assert_check_violation('a hold that names no files',
  format($s$UPDATE public.content_checks SET held_state = 'pending', held_until = now() WHERE id = %L$s$, pg_temp.uid(102)));
SELECT pg_temp.assert_check_violation('a hold with no expiry',
  format($s$UPDATE public.content_checks SET held_state = 'held', held_keys = ARRAY['k'], held_sources = '[{"source":"s","from":"output","held":true}]'::jsonb WHERE id = %L$s$, pg_temp.uid(102)));
SELECT pg_temp.assert_check_violation('two lists of different lengths',
  format($s$UPDATE public.content_checks SET held_state = 'held', held_keys = ARRAY['k1','k2'], held_sources = '[{"source":"s","from":"output","held":true}]'::jsonb, held_until = now() WHERE id = %L$s$, pg_temp.uid(102)));
SELECT pg_temp.assert_eq('the refused record still holds nothing', (SELECT held_state FROM public.content_checks WHERE id = pg_temp.uid(102)), 'none');

-- 4. Server only, and the CHECKs left NOT VALID.
DO $$ DECLARE r text; c text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH c IN ARRAY ARRAY['held_state', 'held_sources', 'held_purged_at', 'held_attempt_at', 'held_keys', 'held_until'] LOOP
      IF has_column_privilege(r, 'public.content_checks', c, 'SELECT') OR has_column_privilege(r, 'public.content_checks', c, 'INSERT')
         OR has_column_privilege(r, 'public.content_checks', c, 'UPDATE') THEN
        RAISE EXCEPTION 'ASSERT FAIL: % can read or write content_checks.%', r, c;
      END IF;
    END LOOP;
  END LOOP;
  RAISE NOTICE 'ok  no client role reads or writes the hold';
END $$;
SELECT pg_temp.assert_eq('the CHECKs are left NOT VALID',
  (SELECT string_agg(conname || '=' || convalidated::text, ',' ORDER BY conname) FROM pg_constraint
    WHERE conrelid = 'public.content_checks'::regclass AND conname IN ('content_checks_held_state', 'content_checks_held_sources_array', 'content_checks_held_named')),
  'content_checks_held_named=false,content_checks_held_sources_array=false,content_checks_held_state=false');

-- 5. The sweeps' partial index: pending and held records only, by install and expiry.
SELECT pg_temp.assert_eq('the sweeps read a partial index of pending and held records',
  (SELECT count(*)::text FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'content_checks' AND indexname = 'content_checks_held_sweep'
     AND indexdef LIKE '%(runtime_env, held_until)%' AND indexdef LIKE '%WHERE%held_state%pending%held%'),
  '1');
SELECT pg_temp.blocked(103, 'cc-held-b');
SELECT pg_temp.assert_eq('a second install''s pending hold', pg_temp.plan(103)::text, '1');
SELECT pg_temp.assert_eq('each install reads its own pending and held records',
  (SELECT string_agg(runtime_env || ':' || held_state, ',' ORDER BY runtime_env) FROM public.content_checks
    WHERE runtime_env IN ('cc-held-a', 'cc-held-b') AND held_state IN ('pending', 'held')),
  'cc-held-b:pending');

-- 6. A claim is a compare-and-set on held_attempt_at.
CREATE FUNCTION pg_temp.claim(p_n int, p_seen timestamptz) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  UPDATE public.content_checks SET held_attempt_at = now()
   WHERE id = pg_temp.uid(p_n) AND held_state = 'pending' AND held_attempt_at IS NOT DISTINCT FROM p_seen;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
SELECT pg_temp.assert_eq('a pending record is claimed on the claim it was read with', pg_temp.claim(103, NULL)::text, '1');
SELECT pg_temp.assert_eq('a second claim on the same reading matches no row', pg_temp.claim(103, NULL)::text, '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
