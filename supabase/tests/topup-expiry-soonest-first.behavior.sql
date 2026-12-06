-- ============================================================================
-- Behavioral proof: the expiry sweep counts what was spent against the credits
-- that expire soonest (migration 908).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000090701 upward).
--
-- WHY THIS PROOF EXISTS. Since 906 grants last 90 days or 12 months, and since
-- 907 a creator's earnings never expire. Counting spending against the oldest
-- grant would leave a newer 90-day grant untouched and expire it though the
-- customer spent as much. This file pins: 5,000 credits bought for 12 months,
-- 1,000 for 90 days, 1,000 spent, and at 90 days nothing expires and 5,000
-- remain; a grant with no expiry date is counted last; and grants of one
-- length (all of them before 906) expire exactly as before.
--
-- Run locally (throwaway container, same image as CI), from the repo root:
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/topup-expiry-soonest-first.behavior.sql mig-test:/tmp/t.sql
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

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000090701', 'ex-buyer@ex.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000090702', 'ex-creator@ex.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000090703', 'ex-before@ex.test', '{}', 'authenticated', 'authenticated');

-- 1. 5,000 credits bought 200 days ago for 12 months, 1,000 more bought 100 days
--    ago for 90 days, 1,000 spent before those 90 days ended.
INSERT INTO topup_grants (id, user_id, amount, source, granted_at, expires_at) VALUES
  ('00000000-0000-4000-8000-000000090711', '00000000-0000-4000-8000-000000090701', 5000, 'purchase',
   now() - interval '200 days', now() - interval '200 days' + interval '12 months'),
  ('00000000-0000-4000-8000-000000090712', '00000000-0000-4000-8000-000000090701', 1000, 'purchase',
   now() - interval '100 days', now() - interval '100 days' + interval '90 days');
UPDATE profiles SET topup_credits = 6000 - 1000 WHERE id = '00000000-0000-4000-8000-000000090701';
SELECT pg_temp.assert_eq('at 90 days nothing expires: the 1,000 spent are the 1,000 that expire first',
  expire_topup_credits('00000000-0000-4000-8000-000000090701')::text, '0');
SELECT pg_temp.assert_eq('5,000 remain',
  (SELECT topup_credits::text FROM profiles WHERE id = '00000000-0000-4000-8000-000000090701'), '5000');
SELECT pg_temp.assert_eq('the 12-month grant is whole',
  (SELECT expired_amount::text FROM topup_grants WHERE id = '00000000-0000-4000-8000-000000090711'), '0');

-- 2. A grant with no expiry date (a creator's earnings) is counted last, even
--    when it is the oldest: 300 earned 150 days ago, 1,000 bought 100 days ago
--    for 90 days, 200 spent. 800 of the purchase expire; the 300 earned stay.
INSERT INTO topup_grants (id, user_id, amount, source, granted_at, expires_at) VALUES
  ('00000000-0000-4000-8000-000000090721', '00000000-0000-4000-8000-000000090702', 300, 'earnings',
   now() - interval '150 days', 'infinity'),
  ('00000000-0000-4000-8000-000000090722', '00000000-0000-4000-8000-000000090702', 1000, 'purchase',
   now() - interval '100 days', now() - interval '100 days' + interval '90 days');
UPDATE profiles SET topup_credits = 1300 - 200 WHERE id = '00000000-0000-4000-8000-000000090702';
SELECT pg_temp.assert_eq('only the part of the purchase not spent expires',
  expire_topup_credits('00000000-0000-4000-8000-000000090702')::text, '800');
SELECT pg_temp.assert_eq('the 300 earned remain',
  (SELECT topup_credits::text FROM profiles WHERE id = '00000000-0000-4000-8000-000000090702'), '300');

-- 3. Grants of one length (every grant before 906): soonest-expiring is oldest,
--    so the sweep expires exactly what it did before 908. 500 bought 400 days
--    ago (due), 500 bought 100 days ago, both for 12 months, 50 spent: 450 of
--    the first expire, as oldest-first expired them.
INSERT INTO topup_grants (id, user_id, amount, source, granted_at, expires_at) VALUES
  ('00000000-0000-4000-8000-000000090731', '00000000-0000-4000-8000-000000090703', 500, 'purchase',
   now() - interval '400 days', now() - interval '400 days' + interval '12 months'),
  ('00000000-0000-4000-8000-000000090732', '00000000-0000-4000-8000-000000090703', 500, 'purchase',
   now() - interval '100 days', now() - interval '100 days' + interval '12 months');
UPDATE profiles SET topup_credits = 1000 - 50 WHERE id = '00000000-0000-4000-8000-000000090703';
SELECT pg_temp.assert_eq('the older grant expires its 450 not spent, as before',
  expire_topup_credits('00000000-0000-4000-8000-000000090703')::text, '450');
SELECT pg_temp.assert_eq('the newer one is whole',
  (SELECT expired_amount::text FROM topup_grants WHERE id = '00000000-0000-4000-8000-000000090732'), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
