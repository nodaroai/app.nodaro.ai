-- ============================================================================
-- Behavioral proof: credits bought separately (top-up credits) are valid for
-- 90 days from now on, and credits already bought keep the date they were
-- given (migration 906).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000090501 upward).
--
-- WHY THIS PROOF EXISTS. A grant's expiry is written on the grant when it is
-- made, and the daily sweep reads each grant's own date. 906 changes the three
-- functions that write a grant; it must change nothing already paid for. This
-- file pins what the database does: each way a grant is written (a purchase,
-- a carryover into top-up, an admin's grant) writes a 90-day expiry. (A refund
-- for a failed result writes no grant: refund_credits puts the credits back as
-- if never spent.) A grant made
-- before keeps its 12-month date and is not expired at 90 days; a 90-day grant
-- past its date is expired, and only it. (Creator earnings, grants with no
-- expiry date since migration 907: topup-earnings-grants.behavior.sql.)
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/topup-validity-90-days.behavior.sql mig-test:/tmp/t.sql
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
  ('00000000-0000-4000-8000-000000090501', 'tv-buyer@tv.test', '{}', 'authenticated', 'authenticated');

-- 1. Credits bought before 906: a purchase 100 days ago, given 12 months from then.
INSERT INTO topup_grants (id, user_id, amount, source, granted_at, expires_at) VALUES
  ('00000000-0000-4000-8000-000000090511', '00000000-0000-4000-8000-000000090501', 500, 'purchase',
   now() - interval '100 days', now() - interval '100 days' + interval '12 months');
UPDATE profiles SET topup_credits = 500 WHERE id = '00000000-0000-4000-8000-000000090501';

-- 2. Every way a grant is written from now on writes a 90-day expiry.
SELECT add_topup_credits('00000000-0000-4000-8000-000000090501', 100);
SELECT pg_temp.assert_eq('a purchase is granted',
  grant_topup_credits_idempotent('00000000-0000-4000-8000-000000090501', 200, 'tv-tx-90501', 10.00)::text, 'true');
SELECT admin_adjust_credits('00000000-0000-4000-8000-000000090501', 'topup_credits', 50);

SELECT pg_temp.assert_eq('a carryover into top-up (system) is valid for 90 days',
  (SELECT (expires_at - granted_at)::text FROM topup_grants
    WHERE user_id = '00000000-0000-4000-8000-000000090501' AND source = 'system'), '90 days');
SELECT pg_temp.assert_eq('a purchase is valid for 90 days',
  (SELECT (expires_at - granted_at)::text FROM topup_grants
    WHERE user_id = '00000000-0000-4000-8000-000000090501' AND source = 'purchase' AND granted_at = now()), '90 days');
SELECT pg_temp.assert_eq('an admin grant is valid for 90 days',
  (SELECT (expires_at - granted_at)::text FROM topup_grants
    WHERE user_id = '00000000-0000-4000-8000-000000090501' AND source = 'admin'), '90 days');
SELECT pg_temp.assert_eq('the balance holds all four',
  (SELECT topup_credits::text FROM profiles WHERE id = '00000000-0000-4000-8000-000000090501'), '850');

-- 3. The credits bought before keep the date they were given.
SELECT pg_temp.assert_eq('the earlier purchase keeps its 12-month expiry',
  (SELECT (expires_at = granted_at + interval '12 months')::text FROM topup_grants
    WHERE id = '00000000-0000-4000-8000-000000090511'), 'true');
SELECT pg_temp.assert_eq('the earlier purchase still expires a year after it was bought, not 90 days',
  (SELECT (expires_at = now() - interval '100 days' + interval '12 months')::text FROM topup_grants
    WHERE id = '00000000-0000-4000-8000-000000090511'), 'true');

-- 4. The sweep, 100 days after that purchase: nothing is due, so nothing expires,
--    although the purchase is older than 90 days.
SELECT pg_temp.assert_eq('the sweep expires nothing of a 12-month grant at 100 days',
  expire_topup_credits('00000000-0000-4000-8000-000000090501')::text, '0');
SELECT pg_temp.assert_eq('the earlier purchase is whole',
  (SELECT expired_amount::text FROM topup_grants WHERE id = '00000000-0000-4000-8000-000000090511'), '0');

-- 5. A 90-day grant made 100 days ago is past its date: the sweep expires it, and only it.
INSERT INTO topup_grants (id, user_id, amount, source, granted_at, expires_at) VALUES
  ('00000000-0000-4000-8000-000000090512', '00000000-0000-4000-8000-000000090501', 30, 'system',
   now() - interval '100 days', now() - interval '100 days' + interval '90 days');
UPDATE profiles SET topup_credits = topup_credits + 30 WHERE id = '00000000-0000-4000-8000-000000090501';
SELECT pg_temp.assert_eq('the sweep expires the 90-day grant past its date',
  expire_topup_credits('00000000-0000-4000-8000-000000090501')::text, '30');
SELECT pg_temp.assert_eq('that grant is expired whole',
  (SELECT expired_amount::text FROM topup_grants WHERE id = '00000000-0000-4000-8000-000000090512'), '30');
SELECT pg_temp.assert_eq('the 12-month purchase bought the same day is untouched',
  (SELECT expired_amount::text FROM topup_grants WHERE id = '00000000-0000-4000-8000-000000090511'), '0');
SELECT pg_temp.assert_eq('the balance loses only the expired grant',
  (SELECT topup_credits::text FROM profiles WHERE id = '00000000-0000-4000-8000-000000090501'), '850');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
