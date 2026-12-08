-- ============================================================================
-- Behavioral proof: unique visitors per week and month (migration 910).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000091001 upward).
--
-- WHAT IT PROVES.
--   1. note_account_active writes an account's day once, however often it is
--      called, called the way PostgREST calls it; another day or environment
--      is a row of its own; an account that is deleted takes its days along.
--   2. bump_site_unique creates a period's row at 1 with its first day, adds
--      one on each later call and keeps the first day; the table's checks
--      refuse another period, another environment, and a first day before
--      the period's start.
--   3. funnel_unique_periods: the range's different accounts, how many signed
--      up before it, and its account-days; each UTC week (from its Monday) and
--      month the range touches, with its signed-out browsers (null where none
--      was counted), its different accounts and those that signed up before
--      the period; staging and the company's own accounts left out.
--   4. Only the service role can run the functions or read the tables.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/funnel-unique-visitors.behavior.sql mig-test:/tmp/t.sql
--   docker exec mig-test psql -U postgres -v ON_ERROR_STOP=1 -q -f /tmp/t.sql
-- Expect the last line: NOTICE:  ALL BEHAVIOR ASSERTIONS PASSED
-- ============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert_eq(label text, actual text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'FAILED %: got %, expected %', label, coalesce(actual, 'NULL'), coalesce(expected, 'NULL');
  END IF;
END $$;

CREATE FUNCTION pg_temp.refused(label text, stmt text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN
    RETURN;
  END;
  RAISE EXCEPTION 'FAILED %: the statement was not refused', label;
END $$;

-- Four accounts: A signed up long before, B inside the first week, C is one
-- of ours, D signed up in the second week. Their profiles are made by the
-- sign-up trigger where there is one, or here.
INSERT INTO auth.users (id, email, created_at) VALUES
  ('00000000-0000-0000-0000-000000091001', 'u91001@example.test', '2026-10-01T00:00:00Z'),
  ('00000000-0000-0000-0000-000000091002', 'u91002@example.test', '2026-12-02T09:00:00Z'),
  ('00000000-0000-0000-0000-000000091003', 'u91003@example.test', '2026-10-01T00:00:00Z'),
  ('00000000-0000-0000-0000-000000091004', 'u91004@example.test', '2026-12-08T09:00:00Z');
INSERT INTO public.profiles (id, email) VALUES
  ('00000000-0000-0000-0000-000000091001', 'u91001@example.test'),
  ('00000000-0000-0000-0000-000000091002', 'u91002@example.test'),
  ('00000000-0000-0000-0000-000000091003', 'u91003@example.test'),
  ('00000000-0000-0000-0000-000000091004', 'u91004@example.test')
ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles p SET created_at = u.created_at FROM auth.users u
WHERE u.id = p.id AND p.id::text LIKE '00000000-0000-0000-0000-00000009100%';

-- ── 1. An account's days ────────────────────────────────────────────────────
-- 30 Nov 2026 is a Monday.
SELECT public.note_account_active(d.day, d.env, d.user_id)
FROM jsonb_populate_recordset(null::public.account_active_days, '[
  {"day": "2026-12-01", "env": "production", "user_id": "00000000-0000-0000-0000-000000091001"},
  {"day": "2026-12-01", "env": "production", "user_id": "00000000-0000-0000-0000-000000091001"},
  {"day": "2026-12-03", "env": "production", "user_id": "00000000-0000-0000-0000-000000091001"},
  {"day": "2026-12-08", "env": "production", "user_id": "00000000-0000-0000-0000-000000091001"},
  {"day": "2026-12-02", "env": "production", "user_id": "00000000-0000-0000-0000-000000091002"},
  {"day": "2026-12-09", "env": "production", "user_id": "00000000-0000-0000-0000-000000091002"},
  {"day": "2026-12-02", "env": "production", "user_id": "00000000-0000-0000-0000-000000091003"},
  {"day": "2026-12-08", "env": "production", "user_id": "00000000-0000-0000-0000-000000091004"},
  {"day": "2026-12-02", "env": "staging",    "user_id": "00000000-0000-0000-0000-000000091004"}
]'::jsonb) d;

SELECT pg_temp.assert_eq('1 a day is written once', (SELECT count(*)::text FROM public.account_active_days WHERE user_id = '00000000-0000-0000-0000-000000091001'), '3');
SELECT pg_temp.assert_eq('1 staging is a row of its own', (SELECT count(*)::text FROM public.account_active_days WHERE env = 'staging'), '1');

-- ── 2. A period's browsers ──────────────────────────────────────────────────
SELECT public.bump_site_unique('week', '2026-11-30', 'production', '2026-12-02');
SELECT public.bump_site_unique('week', '2026-11-30', 'production', '2026-12-04');
SELECT public.bump_site_unique('week', '2026-11-30', 'production', '2026-12-05');
SELECT public.bump_site_unique('month', '2026-12-01', 'production', '2026-12-02');
SELECT public.bump_site_unique('week', '2026-11-30', 'staging', '2026-11-30');

SELECT pg_temp.assert_eq('2 a period adds one per call', (SELECT count::text FROM public.site_unique_counts WHERE period = 'week' AND env = 'production'), '3');
SELECT pg_temp.assert_eq('2 the first day is kept', (SELECT first_day::text FROM public.site_unique_counts WHERE period = 'week' AND env = 'production'), '2026-12-02');
SELECT pg_temp.refused('2 another period', $q$SELECT public.bump_site_unique('year', '2026-01-01', 'production', '2026-01-01')$q$);
SELECT pg_temp.refused('2 another environment', $q$SELECT public.bump_site_unique('week', '2026-11-30', 'development', '2026-12-01')$q$);
SELECT pg_temp.refused('2 a first day before the start', $q$SELECT public.bump_site_unique('week', '2026-12-07', 'production', '2026-12-06')$q$);

-- ── 3. The admin read ───────────────────────────────────────────────────────
CREATE TEMP TABLE got AS
SELECT public.funnel_unique_periods('production', '2026-12-01', '2026-12-09', ARRAY['00000000-0000-0000-0000-000000091003']::uuid[]) AS v;

-- A (3 days), B (2 days), D (1 day); C is ours. A alone signed up before 1 Dec.
SELECT pg_temp.assert_eq('3 range', (SELECT (v -> 'range')::text FROM got), '{"accounts": 3, "returning": 1, "account_days": 6}');
SELECT pg_temp.assert_eq('3 first recorded day', (SELECT v ->> 'accounts_first_day' FROM got), '2026-12-01');
SELECT pg_temp.assert_eq('3 two weeks and one month', (SELECT jsonb_array_length(v -> 'periods')::text FROM got), '3');
-- The week of 30 Nov: A and B; A signed up before it. Three browsers, from 2 Dec.
SELECT pg_temp.assert_eq('3 first week', (SELECT p::text FROM got, jsonb_array_elements(v -> 'periods') p WHERE p ->> 'period' = 'week' AND p ->> 'start' = '2026-11-30'),
  '{"start": "2026-11-30", "period": "week", "accounts": 2, "visitors": 3, "returning": 1, "visitors_first_day": "2026-12-02"}');
-- The week of 7 Dec: A, B and D; A and B signed up before it. No browser counted.
SELECT pg_temp.assert_eq('3 second week', (SELECT p::text FROM got, jsonb_array_elements(v -> 'periods') p WHERE p ->> 'period' = 'week' AND p ->> 'start' = '2026-12-07'),
  '{"start": "2026-12-07", "period": "week", "accounts": 3, "visitors": null, "returning": 2, "visitors_first_day": null}');
SELECT pg_temp.assert_eq('3 the month', (SELECT p::text FROM got, jsonb_array_elements(v -> 'periods') p WHERE p ->> 'period' = 'month'),
  '{"start": "2026-12-01", "period": "month", "accounts": 3, "visitors": 1, "returning": 1, "visitors_first_day": "2026-12-02"}');
SELECT pg_temp.assert_eq('3 staging apart', (SELECT (public.funnel_unique_periods('staging', '2026-12-01', '2026-12-09') -> 'range' ->> 'accounts')), '1');

-- A deleted account takes its days along.
DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-000000091004';
SELECT pg_temp.assert_eq('1 a deleted account leaves no day', (SELECT count(*)::text FROM public.account_active_days WHERE user_id = '00000000-0000-0000-0000-000000091004'), '0');

-- ── 4. Service role only ────────────────────────────────────────────────────
DO $$
DECLARE r text; f text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH f IN ARRAY ARRAY[
      'public.note_account_active(date, text, uuid)',
      'public.bump_site_unique(text, date, text, date)',
      'public.funnel_unique_periods(text, date, date, uuid[])'
    ] LOOP
      IF has_function_privilege(r, f, 'EXECUTE') THEN RAISE EXCEPTION 'FAILED 4: % can run %', r, f; END IF;
    END LOOP;
    IF has_table_privilege(r, 'public.account_active_days', 'SELECT') OR has_table_privilege(r, 'public.site_unique_counts', 'SELECT') THEN
      RAISE EXCEPTION 'FAILED 4: % can read a table', r;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('service_role', 'public.funnel_unique_periods(text, date, date, uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAILED 4: the service role cannot read';
  END IF;
END $$;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
