-- ============================================================================
-- Behavioral proof: migration 999011 gives Hailuo 2.3, 2.3 Pro and 02 Standard a
-- price row for each clip that is not 768P, each taking its admin switches
-- (`is_enabled`, `tier_restriction`, and `category` when there is one) from the
-- row that priced that clip before, the one of its length alone; and it reprices
-- the earlier rows through seed_model_price, which leaves a row an administrator
-- locked as it is.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds the earlier rows
-- hold the defaults, so applying the chain proves only that the statements run.
-- What has to be true is that a length an administrator switched off or kept to
-- a tier does not come back on through its new size, that a missing earlier row
-- falls back instead of failing, that a locked price stays, and that a second
-- run changes nothing. The prices themselves are held to STATIC_CREDIT_COSTS by
-- static-costs-match-migrations.test.ts, not here.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the earlier rows' switches, deletes the rows 999011 added
-- and runs the migration FILE again (`\ir`), so it proves the statements the
-- migration ships, never a copy of them.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/hailuo-reprice.behavior.sql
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

-- What a row holds: `<is_enabled>/<tier_restriction>/<category>`; NULL when there is no row.
CREATE FUNCTION pg_temp.switches(identifier text) RETURNS text
LANGUAGE sql AS $$
  SELECT coalesce(is_enabled::text, '<null>') || '/' || coalesce(tier_restriction, '<null>') || '/' || coalesce(category, '<null>')
    FROM model_pricing WHERE model_identifier = identifier
$$;

CREATE FUNCTION pg_temp.price(identifier text) RETURNS text
LANGUAGE sql AS $$ SELECT credit_cost::text FROM model_pricing WHERE model_identifier = identifier $$;

CREATE FUNCTION pg_temp.new_rows() RETURNS text
LANGUAGE sql AS $$ SELECT count(*)::text FROM model_pricing WHERE model_identifier ~ '^hailuo-(2\.3|2\.3-pro|standard):\d+s:\d+p$' $$;

-- ---------------------------------------------------------------------------
-- 0. The chain as CI applies it: every new row is there, with the defaults.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('the chain adds four rows', pg_temp.new_rows(), '4');
SELECT pg_temp.assert_eq('2.3 at 1080P has the defaults', pg_temp.switches('hailuo-2.3:6s:1080p'), 'true/<null>/video');
SELECT pg_temp.assert_eq('2.3 Pro at 1080P has the defaults', pg_temp.switches('hailuo-2.3-pro:6s:1080p'), 'true/<null>/video');
SELECT pg_temp.assert_eq('02 Standard at 512P, 6 s, has the defaults', pg_temp.switches('hailuo-standard:6s:512p'), 'true/<null>/video');
SELECT pg_temp.assert_eq('02 Standard at 512P, 10 s, has the defaults', pg_temp.switches('hailuo-standard:10s:512p'), 'true/<null>/video');

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator set switches on the earlier rows, one
--    that lacks an earlier row, and one with a locked price. The rows 999011 added
--    are removed, then the migration runs again.
--      hailuo-2.3:6s        disabled, at another price
--      hailuo-2.3-pro:6s    kept to the pro tier, recategorised
--      hailuo-standard:6s   missing
--      hailuo-standard:10s  its is_enabled NULL (copied as it is, not defaulted)
--      hailuo-2.3-pro:10s   locked at 7 credits
--      minimax              disabled, at another price
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE shipped ON COMMIT DROP AS
SELECT model_identifier, credit_cost FROM model_pricing
 WHERE model_identifier = 'minimax' OR model_identifier ~ '^hailuo-(2\.3|2\.3-pro|standard):\d+s:\d+p$';

UPDATE model_pricing SET is_enabled = false, credit_cost = 1                   WHERE model_identifier IN ('hailuo-2.3:6s', 'minimax');
UPDATE model_pricing SET tier_restriction = 'pro', category = 'proof-category' WHERE model_identifier = 'hailuo-2.3-pro:6s';
DELETE FROM model_pricing                                                      WHERE model_identifier = 'hailuo-standard:6s';
UPDATE model_pricing SET is_enabled = NULL                                     WHERE model_identifier = 'hailuo-standard:10s';
UPDATE model_pricing SET credit_cost = 7, admin_locked = true                  WHERE model_identifier = 'hailuo-2.3-pro:10s';
DELETE FROM model_pricing WHERE model_identifier ~ '^hailuo-(2\.3|2\.3-pro|standard):\d+s:\d+p$';

SELECT pg_temp.assert_eq('no new row is left before the rerun', pg_temp.new_rows(), '0');

\ir ../migrations/999011_hailuo_reprice.sql

SELECT pg_temp.assert_eq('the rerun restores the four rows', pg_temp.new_rows(), '4');
SELECT pg_temp.assert_eq('2.3 switched off at 6 s stays off at 1080P', pg_temp.switches('hailuo-2.3:6s:1080p'), 'false/<null>/video');
SELECT pg_temp.assert_eq('2.3 Pro kept to a tier at 6 s stays there at 1080P, in its category', pg_temp.switches('hailuo-2.3-pro:6s:1080p'), 'true/pro/proof-category');
SELECT pg_temp.assert_eq('a missing 6 s row gives 512P the defaults', pg_temp.switches('hailuo-standard:6s:512p'), 'true/<null>/video');
SELECT pg_temp.assert_eq('a present row is copied as it is, its NULL switch included', pg_temp.switches('hailuo-standard:10s:512p'), '<null>/<null>/video');
SELECT pg_temp.assert_eq('minimax and the four new rows hold the shipped prices, whatever the earlier rows held',
  (SELECT count(*)::text FROM model_pricing p JOIN shipped s USING (model_identifier) WHERE p.credit_cost = s.credit_cost), '5');
SELECT pg_temp.assert_eq('a repriced row keeps its switch', pg_temp.switches('minimax'), 'false/<null>/video');
SELECT pg_temp.assert_eq('a locked price stays', pg_temp.price('hailuo-2.3-pro:10s'), '7');
SELECT pg_temp.assert_eq('the missing earlier row is not created', pg_temp.price('hailuo-standard:6s'), NULL);

-- ---------------------------------------------------------------------------
-- 2. A second run changes nothing, and keeps a new row an administrator edited.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 999, is_enabled = true WHERE model_identifier = 'hailuo-2.3:6s:1080p';
CREATE TEMP TABLE before_rerun ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing;

\ir ../migrations/999011_hailuo_reprice.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing EXCEPT SELECT * FROM before_rerun)
     UNION ALL
     (SELECT * FROM before_rerun EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing)
   ) AS changed), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
