-- ============================================================================
-- Behavioral proof: migration 999013 prices Grok Imagine by length and size
-- (`grok-i2v:<6|10>s:<480p|720p|1080p>`). Each new row takes its admin switches
-- (`is_enabled`, `tier_restriction`, `category`) from the row of its length,
-- which priced that run before, and the ids without a size move through
-- seed_model_price, which leaves a row an administrator locked as it is.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds the earlier rows
-- hold the defaults, so applying the chain proves only that the statements
-- run. What has to be true is that a length an administrator switched off or
-- kept to a tier does not come back on through its new rows, that a missing
-- earlier row falls back instead of failing, that a locked price stays, and
-- that a second run changes nothing. The prices themselves are held to
-- STATIC_CREDIT_COSTS by static-costs-match-migrations.test.ts, not here.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the earlier rows' switches, deletes the rows 999013 added
-- and runs the migration FILE again (`\ir`), so it proves the statements the
-- migration ships, never a copy of them.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/grok-imagine-reprice.behavior.sql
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

-- What a group of rows holds: `<rows> <is_enabled>/<tier_restriction>/<category>`, one entry per distinct switches.
CREATE FUNCTION pg_temp.switches(id_pattern text) RETURNS text
LANGUAGE sql AS $$
  SELECT string_agg(n || ' ' || s, ', ' ORDER BY s)
    FROM (
      SELECT count(*) AS n, coalesce(is_enabled::text, '<null>') || '/' || coalesce(tier_restriction, '<null>') || '/' || coalesce(category, '<null>') AS s
        FROM model_pricing WHERE model_identifier ~ id_pattern GROUP BY 2
    ) AS grouped
$$;

CREATE FUNCTION pg_temp.price(identifier text) RETURNS text
LANGUAGE sql AS $$ SELECT credit_cost::text FROM model_pricing WHERE model_identifier = identifier $$;

-- ---------------------------------------------------------------------------
-- 0. The chain as CI applies it: three sizes for each length, with the
--    defaults, and a category although the rows of the lengths have none.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('three sizes at 6 s', pg_temp.switches('^grok-i2v:6s:\d+p$'), '3 true/<null>/video');
SELECT pg_temp.assert_eq('three sizes at 10 s', pg_temp.switches('^grok-i2v:10s:\d+p$'), '3 true/<null>/video');

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator touched the earlier rows. The rows 999013
--    added are removed, then the migration runs again.
--      grok-i2v:6s    disabled, at another price
--      grok-i2v:10s   kept to the pro tier, recategorised
--      grok-i2v       locked at 7 credits
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE repriced ON COMMIT DROP AS
SELECT model_identifier, credit_cost FROM model_pricing WHERE model_identifier = 'grok-i2v:6s';

UPDATE model_pricing SET is_enabled = false, credit_cost = 1                   WHERE model_identifier = 'grok-i2v:6s';
UPDATE model_pricing SET tier_restriction = 'pro', category = 'proof-category' WHERE model_identifier = 'grok-i2v:10s';
UPDATE model_pricing SET credit_cost = 7, admin_locked = true                  WHERE model_identifier = 'grok-i2v';
DELETE FROM model_pricing WHERE model_identifier ~ '^grok-i2v:\d+s:\d+p$';

SELECT pg_temp.assert_eq('no new row is left before the rerun', pg_temp.switches('^grok-i2v:\d+s:\d+p$'), NULL);

\ir ../migrations/999013_grok_imagine_reprice.sql

SELECT pg_temp.assert_eq('6 s switched off leaves every size of it off', pg_temp.switches('^grok-i2v:6s:\d+p$'), '3 false/<null>/video');
SELECT pg_temp.assert_eq('10 s kept to a tier keeps every size of it there, in its category', pg_temp.switches('^grok-i2v:10s:\d+p$'), '3 true/pro/proof-category');
SELECT pg_temp.assert_eq('a new row holds its own price, not its length''s', pg_temp.price('grok-i2v:6s:720p'), '70');
SELECT pg_temp.assert_eq('an earlier row is repriced, its switch kept',
  (SELECT p.credit_cost = r.credit_cost AND NOT p.is_enabled FROM model_pricing p JOIN repriced r USING (model_identifier))::text, 'true');
SELECT pg_temp.assert_eq('a locked price stays', pg_temp.price('grok-i2v'), '7');

-- ---------------------------------------------------------------------------
-- 2. A deployment that lacks the row of a length: its sizes get the defaults,
--    and the missing row is not created.
-- ---------------------------------------------------------------------------
DELETE FROM model_pricing WHERE model_identifier ~ '^grok-i2v:10s(:\d+p)?$';

\ir ../migrations/999013_grok_imagine_reprice.sql

SELECT pg_temp.assert_eq('a missing 10 s row gives its sizes the defaults', pg_temp.switches('^grok-i2v:10s:\d+p$'), '3 true/<null>/video');
SELECT pg_temp.assert_eq('the missing 10 s row is not created', pg_temp.price('grok-i2v:10s'), NULL);

-- ---------------------------------------------------------------------------
-- 3. A second run changes nothing, and keeps a new row an administrator edited.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 999, is_enabled = false WHERE model_identifier = 'grok-i2v:10s:720p';
CREATE TEMP TABLE before_rerun ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing;

\ir ../migrations/999013_grok_imagine_reprice.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing EXCEPT SELECT * FROM before_rerun)
     UNION ALL
     (SELECT * FROM before_rerun EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing)
   ) AS changed), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
