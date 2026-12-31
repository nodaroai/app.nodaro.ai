-- ============================================================================
-- Behavioral proof: migration 999132 reprices the Kling 3 Omni rows of a run from
-- its frames or from its reference images (`kling-3-omni[:<N>s[:<720p|1080p>[:audio]]]`)
-- through seed_model_price, only from the price each was seeded at, and leaves
-- the rows of a run with both together (`kling-3-omni:frame-refs:...`) alone.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds, every row holds the
-- price it was seeded at, so applying the chain proves only that the statements
-- run. What has to be true is that a price somebody set or locked stays, that a
-- clip switched off stays off at its new price, that a missing row is not
-- created, and that a second run changes nothing. The prices themselves are held
-- to STATIC_CREDIT_COSTS by static-costs-match-migrations.test.ts, not here.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It puts rows back at the price they were seeded at and runs the
-- migration FILE again (`\ir`), so it proves the statements the migration ships,
-- never a copy of them.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/kling-3-omni-prices.behavior.sql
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

-- What one row holds: `<credits> <is_enabled>/<tier_restriction>/<category>`; null when there is none.
CREATE FUNCTION pg_temp.holds(identifier text) RETURNS text
LANGUAGE sql AS $$
  SELECT credit_cost || ' ' || coalesce(is_enabled::text, '<null>') || '/' || coalesce(tier_restriction, '<null>') || '/' || coalesce(category, '<null>')
    FROM model_pricing WHERE model_identifier = identifier
$$;

-- ---------------------------------------------------------------------------
-- 0. The chain as CI applies it.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('a clip from its frames or from reference images alone costs less', pg_temp.holds('kling-3-omni:5s:720p:audio'), '260 true/<null>/video');
SELECT pg_temp.assert_eq('and the same clip from both together what it cost', pg_temp.holds('kling-3-omni:frame-refs:5s:720p:audio'), '560 true/<null>/video');

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator switched a clip off, kept one to a plan,
--    and set two prices. The rows are put back at the price they were seeded
--    at, then the migration runs again.
--      kling-3-omni:5s:720p          disabled
--      kling-3-omni:10s:1080p:audio  kept to the pro plan, recategorised
--      kling-3-omni:7s:720p:audio    missing
--      kling-3-omni:5s:1080p         locked at the price it was seeded at
--      kling-3-omni:5s:1080p:audio   at 9 credits, not locked
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 420, is_enabled = false                                      WHERE model_identifier = 'kling-3-omni:5s:720p';
UPDATE model_pricing SET credit_cost = 1400, tier_restriction = 'pro', category = 'proof-category'  WHERE model_identifier = 'kling-3-omni:10s:1080p:audio';
DELETE FROM model_pricing                                                                           WHERE model_identifier = 'kling-3-omni:7s:720p:audio';
UPDATE model_pricing SET credit_cost = 560, admin_locked = true                                     WHERE model_identifier = 'kling-3-omni:5s:1080p';
UPDATE model_pricing SET credit_cost = 9                                                            WHERE model_identifier = 'kling-3-omni:5s:1080p:audio';
UPDATE model_pricing SET credit_cost = 560                                                          WHERE model_identifier IN ('kling-3-omni', 'kling-3-omni:5s');

\ir ../migrations/999132_kling_3_omni_prices.sql

SELECT pg_temp.assert_eq('a clip switched off stays off at its new price', pg_temp.holds('kling-3-omni:5s:720p'), '190 false/<null>/video');
SELECT pg_temp.assert_eq('a clip kept to a plan stays kept to it, in its category', pg_temp.holds('kling-3-omni:10s:1080p:audio'), '630 true/pro/proof-category');
SELECT pg_temp.assert_eq('a missing row is not created', pg_temp.holds('kling-3-omni:7s:720p:audio'), NULL);
SELECT pg_temp.assert_eq('a locked price stays', pg_temp.holds('kling-3-omni:5s:1080p'), '560 true/<null>/video');
SELECT pg_temp.assert_eq('a price other than the seeded one stays', pg_temp.holds('kling-3-omni:5s:1080p:audio'), '9 true/<null>/video');
SELECT pg_temp.assert_eq('the bare id is repriced', pg_temp.holds('kling-3-omni'), '260 true/<null>/video');
SELECT pg_temp.assert_eq('and the ids an older client builds', pg_temp.holds('kling-3-omni:5s'), '260 true/<null>/video');
SELECT pg_temp.assert_eq('a run with both together keeps its price', pg_temp.holds('kling-3-omni:frame-refs:5s:720p'), '420 true/<null>/video');

-- ---------------------------------------------------------------------------
-- 2. A second run changes nothing.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE before_rerun ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing;

\ir ../migrations/999132_kling_3_omni_prices.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing EXCEPT SELECT * FROM before_rerun)
     UNION ALL
     (SELECT * FROM before_rerun EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing)
   ) AS changed), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
