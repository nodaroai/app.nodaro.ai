-- ============================================================================
-- Behavioral proof: migration 999117 gives Volcengine lip sync one row per whole
-- second of audio (`volcengine-lipsync:<N>s`, 1 to 300 s) and InfiniTalk one per
-- whole second at each size it renders (`infinitalk:<480p|720p>:<N>s`, 1 to
-- 15 s), each taking its admin switches (`is_enabled`, `tier_restriction`,
-- `category`) from the row that priced that run before; and it leaves every row
-- that was there as it is.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds the earlier rows
-- hold the defaults, so applying the chain proves only that the statements
-- run. What has to be true is that a length or a size an administrator switched
-- off or kept to a tier does not come back on through its new rows, that a
-- missing earlier row falls back instead of failing, that no price already
-- there moves, and that a second run changes nothing. The prices themselves are
-- held to STATIC_CREDIT_COSTS by static-costs-match-migrations.test.ts, not here.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the earlier rows' switches, deletes the rows 999117 added
-- and runs the migration FILE again (`\ir`), so it proves the statements the
-- migration ships, never a copy of them.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/lip-sync-per-second.behavior.sql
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

-- What the per-second rows of one model (or of one size of it) hold at some lengths:
-- `<rows> <is_enabled>/<tier_restriction>/<category>`, one entry per distinct switches.
CREATE FUNCTION pg_temp.switches(model text, from_second int, to_second int) RETURNS text
LANGUAGE sql AS $$
  SELECT string_agg(n || ' ' || s, ', ' ORDER BY s)
    FROM (
      SELECT count(*) AS n, coalesce(is_enabled::text, '<null>') || '/' || coalesce(tier_restriction, '<null>') || '/' || coalesce(category, '<null>') AS s
        FROM model_pricing
       WHERE model_identifier ~ ('^' || model || ':\d+s$')
         AND substring(model_identifier FROM ':(\d+)s$')::int BETWEEN from_second AND to_second
       GROUP BY 2
    ) AS grouped
$$;

-- The rows 999117 added: every Volcengine second that was not a tier before, and every InfiniTalk second.
CREATE FUNCTION pg_temp.is_new_row(identifier text) RETURNS boolean
LANGUAGE sql AS $$
  SELECT identifier ~ '^infinitalk:(480p|720p):\d+s$'
      OR (identifier ~ '^volcengine-lipsync:\d+s$' AND identifier !~ ':(15|30|60|120|300)s$')
$$;

CREATE FUNCTION pg_temp.price(identifier text) RETURNS text
LANGUAGE sql AS $$ SELECT credit_cost::text FROM model_pricing WHERE model_identifier = identifier $$;

-- ---------------------------------------------------------------------------
-- 0. The chain as CI applies it: every row is there, switched on and open to
--    every plan, and an id with no length is the longest audio's price.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('a row for every second of audio, 1-300, on Volcengine', pg_temp.switches('volcengine-lipsync', 1, 300), '300 true/<null>/lip-sync');
SELECT pg_temp.assert_eq('1-15 on InfiniTalk at 480p, in the category of its 480p row', pg_temp.switches('infinitalk:480p', 1, 15),
  (SELECT '15 true/<null>/' || coalesce(category, '<null>') FROM model_pricing WHERE model_identifier = 'infinitalk:480p'));
SELECT pg_temp.assert_eq('and at 720p', pg_temp.switches('infinitalk:720p', 1, 15),
  (SELECT '15 true/<null>/' || coalesce(category, '<null>') FROM model_pricing WHERE model_identifier = 'infinitalk:720p'));
SELECT pg_temp.assert_eq('325 new rows', (SELECT count(*)::text FROM model_pricing WHERE pg_temp.is_new_row(model_identifier)), '325');
SELECT pg_temp.assert_eq('Volcengine with no length is its 5 minutes', pg_temp.price('volcengine-lipsync'), pg_temp.price('volcengine-lipsync:300s'));
SELECT pg_temp.assert_eq('InfiniTalk with no length is its 15 seconds, at 480p', pg_temp.price('infinitalk:480p'), pg_temp.price('infinitalk:480p:15s'));
SELECT pg_temp.assert_eq('at 720p', pg_temp.price('infinitalk:720p'), pg_temp.price('infinitalk:720p:15s'));
SELECT pg_temp.assert_eq('and with no size, at 720p', pg_temp.price('infinitalk'), pg_temp.price('infinitalk:720p:15s'));

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator set switches on the earlier rows, and one
--    that lacks an earlier row. The rows 999117 added are removed, then the
--    migration runs again.
--      volcengine-lipsync:15s     switched off
--      volcengine-lipsync:30s     kept to the pro tier, at another price
--      volcengine-lipsync:60s     missing
--      volcengine-lipsync:120s    recategorised
--      volcengine-lipsync:300s    its is_enabled NULL (copied as it is)
--      infinitalk                 switched off (it prices no length: read by nothing here)
--      infinitalk:480p            switched off, kept to the business tier
--      infinitalk:720p            in no category, locked at 7 credits
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET is_enabled = false                                        WHERE model_identifier = 'volcengine-lipsync:15s';
UPDATE model_pricing SET tier_restriction = 'pro', credit_cost = 610               WHERE model_identifier = 'volcengine-lipsync:30s';
DELETE FROM model_pricing                                                          WHERE model_identifier = 'volcengine-lipsync:60s';
UPDATE model_pricing SET category = 'proof-category'                               WHERE model_identifier = 'volcengine-lipsync:120s';
UPDATE model_pricing SET is_enabled = NULL                                         WHERE model_identifier = 'volcengine-lipsync:300s';
UPDATE model_pricing SET is_enabled = false                                        WHERE model_identifier = 'infinitalk';
UPDATE model_pricing SET is_enabled = false, tier_restriction = 'business', category = 'proof-category' WHERE model_identifier = 'infinitalk:480p';
UPDATE model_pricing SET category = NULL, credit_cost = 7, admin_locked = true     WHERE model_identifier = 'infinitalk:720p';
DELETE FROM model_pricing WHERE pg_temp.is_new_row(model_identifier);

SELECT pg_temp.assert_eq('no new row is left before the rerun', (SELECT count(*)::text FROM model_pricing WHERE pg_temp.is_new_row(model_identifier)), '0');
CREATE TEMP TABLE earlier_rows ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing;

\ir ../migrations/999117_lip_sync_per_second.sql

SELECT pg_temp.assert_eq('every new row is back', (SELECT count(*)::text FROM model_pricing WHERE pg_temp.is_new_row(model_identifier)), '325');
SELECT pg_temp.assert_eq('a length switched off stays off at every second it priced', pg_temp.switches('volcengine-lipsync', 1, 14), '14 false/<null>/lip-sync');
SELECT pg_temp.assert_eq('one kept to a tier is kept to it', pg_temp.switches('volcengine-lipsync', 16, 29), '14 true/pro/lip-sync');
SELECT pg_temp.assert_eq('at its own seconds'' price', pg_temp.price('volcengine-lipsync:16s'), '320');
SELECT pg_temp.assert_eq('a missing earlier row gives the defaults', pg_temp.switches('volcengine-lipsync', 31, 59), '29 true/<null>/lip-sync');
SELECT pg_temp.assert_eq('and is not created', pg_temp.price('volcengine-lipsync:60s'), NULL);
SELECT pg_temp.assert_eq('a category is copied', pg_temp.switches('volcengine-lipsync', 61, 119), '59 true/<null>/proof-category');
SELECT pg_temp.assert_eq('a NULL switch is copied as it is', pg_temp.switches('volcengine-lipsync', 121, 299), '179 <null>/<null>/lip-sync');
SELECT pg_temp.assert_eq('a size switched off and kept to a tier stays so at every second', pg_temp.switches('infinitalk:480p', 1, 15), '15 false/business/proof-category');
SELECT pg_temp.assert_eq('a size in no category gives its seconds none', pg_temp.switches('infinitalk:720p', 1, 15), '15 true/<null>/<null>');
SELECT pg_temp.assert_eq('every row that was there is as it was',
  (SELECT count(*)::text FROM (
     SELECT * FROM earlier_rows
     EXCEPT
     SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing
   ) AS changed), '0');
SELECT pg_temp.assert_eq('and nothing but the new rows was added',
  (SELECT count(*)::text FROM model_pricing WHERE model_identifier NOT IN (SELECT model_identifier FROM earlier_rows) AND NOT pg_temp.is_new_row(model_identifier)), '0');

-- ---------------------------------------------------------------------------
-- 2. A second run changes nothing, and keeps a new row an administrator edited.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 999, is_enabled = false WHERE model_identifier = 'volcengine-lipsync:42s';
CREATE TEMP TABLE before_rerun ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing;

\ir ../migrations/999117_lip_sync_per_second.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing EXCEPT SELECT * FROM before_rerun)
     UNION ALL
     (SELECT * FROM before_rerun EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing)
   ) AS changed), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
