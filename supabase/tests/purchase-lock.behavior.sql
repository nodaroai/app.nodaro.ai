-- ============================================================================
-- Behavioral proof: purchase locks and payment checks (migration 897).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000897001 upward).
--
-- WHY THIS PROOF EXISTS. A lock refuses an account's purchases, so the record
-- must be unambiguous: one lock is open per account and install at a time, a
-- lock always ends after it starts, and a second install's lock on the same
-- account stands beside the first. A payment attempt is written once however
-- often Stripe redelivers its event. Neither table is readable by a client.
--
-- Run locally: as repeat-infringers.behavior.sql says, with this file.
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

-- Runs a statement that must fail, and checks the SQLSTATE it failed with.
CREATE FUNCTION pg_temp.expect_error(label text, stmt text, want_state text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> want_state THEN
      RAISE EXCEPTION 'ASSERT FAIL [%]: failed with % (%) expected %', label, SQLSTATE, SQLERRM, want_state;
    END IF;
    RAISE NOTICE 'ok  %', label;
    RETURN;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: did not fail', label;
END $$;

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000897001', 'pl-buyer@pl.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000897002', 'pl-admin@pl.test', '{}', 'authenticated', 'authenticated');

-- 1. Server only: RLS on, nothing for the client roles.
SELECT pg_temp.assert_eq('purchase_locks has RLS on',
  (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.purchase_locks'::regclass), 'true');
SELECT pg_temp.assert_eq('payment_checks has RLS on',
  (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.payment_checks'::regclass), 'true');
SELECT pg_temp.assert_eq('no policy opens either table',
  (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('purchase_locks', 'payment_checks')), '0');
SELECT pg_temp.assert_eq('a signed-in client cannot read the locks',
  has_table_privilege('authenticated', 'public.purchase_locks', 'SELECT')::text, 'false');
SELECT pg_temp.assert_eq('an anonymous client cannot read the checks',
  has_table_privilege('anon', 'public.payment_checks', 'SELECT')::text, 'false');
SELECT pg_temp.assert_eq('a signed-in client cannot write a check',
  has_table_privilege('authenticated', 'public.payment_checks', 'INSERT')::text, 'false');

-- 2. A lock ends after it starts.
SELECT pg_temp.expect_error('a lock that ends before it starts',
  $q$INSERT INTO purchase_locks (user_id, runtime_env, reason, expires_at)
     VALUES ('00000000-0000-4000-8000-000000897001', 'production', 'rule_a', now() - interval '1 hour')$q$, '23514');
SELECT pg_temp.expect_error('a lock whose reason is not a key',
  $q$INSERT INTO purchase_locks (user_id, runtime_env, reason, expires_at)
     VALUES ('00000000-0000-4000-8000-000000897001', 'production', 'Because, it said so', now() + interval '1 day')$q$, '23514');

-- 3. One open lock per account and install; another install's stands beside it.
INSERT INTO purchase_locks (id, user_id, runtime_env, reason, expires_at) VALUES
  ('00000000-0000-4000-8000-000000897011', '00000000-0000-4000-8000-000000897001', 'production', 'rule_a', now() + interval '1 day');
SELECT pg_temp.expect_error('a second open lock on the same account and install',
  $q$INSERT INTO purchase_locks (user_id, runtime_env, reason, expires_at)
     VALUES ('00000000-0000-4000-8000-000000897001', 'production', 'rule_b', now() + interval '1 day')$q$, '23505');
INSERT INTO purchase_locks (id, user_id, runtime_env, reason, expires_at) VALUES
  ('00000000-0000-4000-8000-000000897012', '00000000-0000-4000-8000-000000897001', 'staging', 'rule_b', now() + interval '1 day');
SELECT pg_temp.assert_eq('each install holds its own lock on the account',
  (SELECT count(*)::text FROM purchase_locks WHERE user_id = '00000000-0000-4000-8000-000000897001' AND released_at IS NULL), '2');

-- 4. Released, the account can be locked again; a release is never before the lock.
SELECT pg_temp.expect_error('a release dated before the lock',
  $q$UPDATE purchase_locks SET released_at = locked_at - interval '1 minute'
      WHERE id = '00000000-0000-4000-8000-000000897011'$q$, '23514');
UPDATE purchase_locks
   SET released_at = now(), released_by = '00000000-0000-4000-8000-000000897002'
 WHERE id = '00000000-0000-4000-8000-000000897011';
INSERT INTO purchase_locks (id, user_id, runtime_env, reason, expires_at) VALUES
  ('00000000-0000-4000-8000-000000897013', '00000000-0000-4000-8000-000000897001', 'production', 'rule_c', now() + interval '1 day');
SELECT pg_temp.assert_eq('a released lock makes room for the next',
  (SELECT count(*)::text FROM purchase_locks
    WHERE user_id = '00000000-0000-4000-8000-000000897001' AND runtime_env = 'production' AND released_at IS NULL), '1');

-- 5. A payment attempt is written once per Stripe event.
INSERT INTO payment_checks (user_id, runtime_env, livemode, kind, stripe_event_id, purchase_ref, outcome, card_last4, occurred_at) VALUES
  ('00000000-0000-4000-8000-000000897001', 'production', true, 'attempt', 'evt_pl_1', 'pi_pl_1', 'retry', '4242', now());
SELECT pg_temp.expect_error('the same Stripe event a second time',
  $q$INSERT INTO payment_checks (user_id, runtime_env, livemode, kind, stripe_event_id, purchase_ref, outcome, occurred_at)
     VALUES ('00000000-0000-4000-8000-000000897001', 'production', true, 'attempt', 'evt_pl_1', 'pi_pl_1', 'retry', now())$q$, '23505');
-- Another install that hears the same event keeps its own row, not yet settled.
INSERT INTO payment_checks (user_id, runtime_env, livemode, kind, stripe_event_id, purchase_ref, outcome, occurred_at) VALUES
  ('00000000-0000-4000-8000-000000897001', 'staging', false, 'attempt', 'evt_pl_1', 'pi_pl_1', 'retry', now());
SELECT pg_temp.assert_eq('one row per event and install',
  (SELECT count(*)::text FROM payment_checks WHERE stripe_event_id = 'evt_pl_1'), '2');
SELECT pg_temp.assert_eq('an attempt starts out not settled',
  (SELECT count(*)::text FROM payment_checks WHERE stripe_event_id = 'evt_pl_1' AND settled_at IS NULL), '2');
SELECT pg_temp.expect_error('an attempt without the event it came from',
  $q$INSERT INTO payment_checks (user_id, runtime_env, livemode, kind, purchase_ref, outcome, occurred_at)
     VALUES ('00000000-0000-4000-8000-000000897001', 'production', true, 'attempt', 'pi_pl_2', 'retry', now())$q$, '23514');
SELECT pg_temp.expect_error('more of a card than its last four digits',
  $q$INSERT INTO payment_checks (user_id, runtime_env, livemode, kind, stripe_event_id, purchase_ref, outcome, card_last4, occurred_at)
     VALUES ('00000000-0000-4000-8000-000000897001', 'production', true, 'attempt', 'evt_pl_3', 'pi_pl_3', 'retry', '424242424242', now())$q$, '23514');

-- 6. A refused request needs no Stripe event, and several may be written.
INSERT INTO payment_checks (user_id, runtime_env, livemode, kind, purchase_ref, outcome, lock_id, occurred_at) VALUES
  ('00000000-0000-4000-8000-000000897001', 'production', true, 'request', 'request:a', 'refused', '00000000-0000-4000-8000-000000897013', now()),
  ('00000000-0000-4000-8000-000000897001', 'production', true, 'request', 'request:b', 'refused', '00000000-0000-4000-8000-000000897013', now());
SELECT pg_temp.assert_eq('refused requests are kept beside the attempts',
  (SELECT count(*)::text FROM payment_checks WHERE user_id = '00000000-0000-4000-8000-000000897001'), '4');

-- 7. Deleting the account removes its locks and checks.
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000000897001';
SELECT pg_temp.assert_eq('the account''s locks go with it',
  (SELECT count(*)::text FROM purchase_locks WHERE user_id = '00000000-0000-4000-8000-000000897001'), '0');
SELECT pg_temp.assert_eq('the account''s checks go with it',
  (SELECT count(*)::text FROM payment_checks WHERE user_id = '00000000-0000-4000-8000-000000897001'), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
