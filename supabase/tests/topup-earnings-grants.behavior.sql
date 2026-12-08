-- ============================================================================
-- Behavioral proof: a creator's earnings are top-up grants with no expiry
-- date, so the expiry sweep counts what was spent of them, and counts them
-- last (908); earnings credited before this rule are backfilled once per
-- account; and no credit expires earlier than it would have (migration 907).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000090601 upward). It runs the REAL
-- migration file again (`\ir`) to prove its backfill on accounts that earned
-- before it, and that a second run adds nothing.
--
-- Run locally (throwaway container, same image as CI), from the repo root:
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase mig-test:/work/supabase
--   docker exec -w /work mig-test psql -U postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/topup-earnings-grants.behavior.sql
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

-- A runner who pays, three creators, and one app with a run per earning.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000090601', 'eg-runner@eg.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000090611', 'eg-creator-new@eg.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000090612', 'eg-creator-old@eg.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000090613', 'eg-creator-past@eg.test', '{}', 'authenticated', 'authenticated');
UPDATE profiles SET subscription_credits = 1000, topup_credits = 0 WHERE id = '00000000-0000-4000-8000-000000090601';

INSERT INTO projects (id, user_id, name) VALUES
  ('c0000000-0000-4000-8000-000000090601', '00000000-0000-4000-8000-000000090611', 'EG Project');
INSERT INTO workflows (id, project_id, user_id, name) VALUES
  ('d0000000-0000-4000-8000-000000090601', 'c0000000-0000-4000-8000-000000090601', '00000000-0000-4000-8000-000000090611', 'EG Workflow');
INSERT INTO published_apps (id, workflow_id, creator_id, version, slug, name, snapshot_nodes, snapshot_edges) VALUES
  ('f0000000-0000-4000-8000-000000090601', 'd0000000-0000-4000-8000-000000090601',
   '00000000-0000-4000-8000-000000090611', 1, 'eg-app', 'EG App', '[]'::jsonb, '[]'::jsonb);
INSERT INTO workflow_executions (id, workflow_id, user_id)
SELECT ('e0000000-0000-4000-8000-0000000906' || lpad(n::text, 2, '0'))::uuid, 'd0000000-0000-4000-8000-000000090601', '00000000-0000-4000-8000-000000090601'
  FROM generate_series(1, 6) AS n;
INSERT INTO app_runs (id, app_id, execution_id, runner_id)
SELECT ('90000000-0000-4000-8000-0000000906' || lpad(n::text, 2, '0'))::uuid, 'f0000000-0000-4000-8000-000000090601',
       ('e0000000-0000-4000-8000-0000000906' || lpad(n::text, 2, '0'))::uuid, '00000000-0000-4000-8000-000000090601'
  FROM generate_series(1, 6) AS n;

-- ============================================================================
-- 1. A purchase, then an earning, spending, and 90 days: only the part of the
--    purchase not spent expires, and the earning stays whole.
-- ============================================================================
INSERT INTO topup_grants (id, user_id, amount, source, granted_at, expires_at) VALUES
  ('00000000-0000-4000-8000-000000090621', '00000000-0000-4000-8000-000000090611', 100, 'purchase',
   now() - interval '100 days', now() - interval '100 days' + interval '90 days');
UPDATE profiles SET topup_credits = 100 WHERE id = '00000000-0000-4000-8000-000000090611';

SELECT pg_temp.assert_eq('the real earnings function credits the creator 50',
  process_app_monetization('00000000-0000-4000-8000-000000090601', '00000000-0000-4000-8000-000000090611',
    50, 'f0000000-0000-4000-8000-000000090601', '90000000-0000-4000-8000-000000090601', 10, 50, 0, NULL)::text, '50');
SELECT pg_temp.assert_eq('the earning is a grant of its own: 50, source earnings, no expiry date',
  (SELECT amount || '/' || source || '/' || (expires_at = 'infinity')::text FROM topup_grants
    WHERE user_id = '00000000-0000-4000-8000-000000090611' AND source = 'earnings'), '50/earnings/true');
SELECT pg_temp.assert_eq('dated when it was credited',
  (SELECT (granted_at = now())::text FROM topup_grants
    WHERE user_id = '00000000-0000-4000-8000-000000090611' AND source = 'earnings'), 'true');

UPDATE profiles SET topup_credits = topup_credits - 30 WHERE id = '00000000-0000-4000-8000-000000090611';
SELECT pg_temp.assert_eq('the sweep at 100 days expires only the 70 of the purchase not spent',
  expire_topup_credits('00000000-0000-4000-8000-000000090611')::text, '70');
SELECT pg_temp.assert_eq('the 30 spent are counted against the purchase, which expires first',
  (SELECT expired_amount::text FROM topup_grants WHERE id = '00000000-0000-4000-8000-000000090621'), '70');
SELECT pg_temp.assert_eq('the earning is whole: the balance is the 50 earned',
  (SELECT topup_credits::text FROM profiles WHERE id = '00000000-0000-4000-8000-000000090611'), '50');
SELECT pg_temp.assert_eq('the earning never expires',
  expire_topup_credits('00000000-0000-4000-8000-000000090611')::text, '0');

-- ============================================================================
-- 2. An earning OLDER than the purchase is still counted last (it never
--    expires; the sweep counts spending against what expires soonest, 908):
--    70 of the purchase expire, where 100 did when the earning had no grant
--    (the 30 then counted against the earning). Never earlier.
-- ============================================================================
INSERT INTO topup_grants (id, user_id, amount, source, granted_at, expires_at) VALUES
  ('00000000-0000-4000-8000-000000090622', '00000000-0000-4000-8000-000000090612', 100, 'purchase',
   now() - interval '100 days', now() - interval '100 days' + interval '90 days');
UPDATE profiles SET topup_credits = 100 WHERE id = '00000000-0000-4000-8000-000000090612';
SELECT pg_temp.assert_eq('the earning is credited',
  process_app_monetization('00000000-0000-4000-8000-000000090601', '00000000-0000-4000-8000-000000090612',
    50, 'f0000000-0000-4000-8000-000000090601', '90000000-0000-4000-8000-000000090602', 10, 50, 0, NULL)::text, '50');
UPDATE topup_grants SET granted_at = now() - interval '200 days'
 WHERE user_id = '00000000-0000-4000-8000-000000090612' AND source = 'earnings';
UPDATE profiles SET topup_credits = topup_credits - 30 WHERE id = '00000000-0000-4000-8000-000000090612';
SELECT pg_temp.assert_eq('only the 70 of the purchase not spent expire, not 100 as with no grant for the earning',
  expire_topup_credits('00000000-0000-4000-8000-000000090612')::text, '70');
SELECT pg_temp.assert_eq('the 50 earned stay whole',
  (SELECT topup_credits::text FROM profiles WHERE id = '00000000-0000-4000-8000-000000090612'), '50');

-- ============================================================================
-- 3. Earnings credited before the rule (no grant) are backfilled, once per
--    account: those after top-up grants began, never one before.
-- ============================================================================
-- Top-up grants began 300 days ago (migration 314's grandfather grants).
INSERT INTO topup_grants (id, user_id, amount, source, granted_at, expires_at) VALUES
  ('00000000-0000-4000-8000-000000090631', '00000000-0000-4000-8000-000000090601', 5, 'grandfather',
   now() - interval '300 days', now() - interval '300 days' + interval '12 months');
-- Three past earnings of the third creator, credited as before the rule (no trigger, so no grant).
ALTER TABLE credit_transactions DISABLE TRIGGER record_earnings_topup_grant;
SELECT process_app_monetization('00000000-0000-4000-8000-000000090601', '00000000-0000-4000-8000-000000090613',
  20, 'f0000000-0000-4000-8000-000000090601', '90000000-0000-4000-8000-000000090603', 10, 20, 0, NULL);
SELECT process_app_monetization('00000000-0000-4000-8000-000000090601', '00000000-0000-4000-8000-000000090613',
  30, 'f0000000-0000-4000-8000-000000090601', '90000000-0000-4000-8000-000000090604', 10, 30, 0, NULL);
SELECT process_app_monetization('00000000-0000-4000-8000-000000090601', '00000000-0000-4000-8000-000000090613',
  40, 'f0000000-0000-4000-8000-000000090601', '90000000-0000-4000-8000-000000090605', 10, 40, 0, NULL);
ALTER TABLE credit_transactions ENABLE TRIGGER record_earnings_topup_grant;
UPDATE app_earnings SET created_at = now() - interval '400 days' WHERE run_id = '90000000-0000-4000-8000-000000090603';
UPDATE app_earnings SET created_at = now() - interval '120 days' WHERE run_id = '90000000-0000-4000-8000-000000090604';
UPDATE app_earnings SET created_at = now() - interval '60 days'  WHERE run_id = '90000000-0000-4000-8000-000000090605';
SELECT pg_temp.assert_eq('before the backfill the past earnings have no grant',
  (SELECT count(*)::text FROM topup_grants WHERE user_id = '00000000-0000-4000-8000-000000090613'), '0');

\ir ../migrations/907_topup_earnings_grants.sql

SELECT pg_temp.assert_eq('one grant for the account: the 30 + 40 earned since grants began, not the 20 before (inside the grandfather grants)',
  (SELECT count(*) || '/' || sum(amount) FROM topup_grants
    WHERE user_id = '00000000-0000-4000-8000-000000090613' AND source = 'earnings'), '1/70');
SELECT pg_temp.assert_eq('with no expiry date, dated at the latest of those earnings',
  (SELECT ((expires_at = 'infinity') AND granted_at = now() - interval '60 days')::text FROM topup_grants
    WHERE user_id = '00000000-0000-4000-8000-000000090613' AND source = 'earnings'), 'true');
SELECT pg_temp.assert_eq('an account that already has its earnings grants gets no second one',
  (SELECT count(*)::text FROM topup_grants WHERE user_id = '00000000-0000-4000-8000-000000090611' AND source = 'earnings'), '1');

\ir ../migrations/907_topup_earnings_grants.sql

SELECT pg_temp.assert_eq('running the migration again adds nothing',
  (SELECT count(*)::text FROM topup_grants WHERE source = 'earnings'
     AND user_id IN ('00000000-0000-4000-8000-000000090611', '00000000-0000-4000-8000-000000090612', '00000000-0000-4000-8000-000000090613')), '3');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
