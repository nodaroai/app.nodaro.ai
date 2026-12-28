-- ============================================================================
-- Behavioral proof: migration 999016 gives Seedance 2, Seedance 2 Fast and
-- Seedance 2 Mini one row per second of length (4 to 15) at each resolution,
-- with and without a reference video, and Fast and Mini the price of 2,000
-- seconds beside them, each new row taking its admin switches
-- (`is_enabled`, `tier_restriction`, `category`) from the row that priced that
-- run before; and it reprices the earlier Fast, Mini and no-length rows through
-- seed_model_price, which leaves a row an administrator locked as it is.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds the earlier rows
-- hold the defaults, so applying the chain proves only that the statements
-- run. What has to be true is that a length an administrator switched off or
-- kept to a tier does not come back on through the rows beside it, that a
-- missing earlier row falls back instead of failing, that a locked price stays,
-- and that a second run changes nothing. The prices themselves are held to
-- STATIC_CREDIT_COSTS by static-costs-match-migrations.test.ts, not here.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the earlier rows' switches, deletes the rows 999016 added
-- and runs the migration FILE again (`\ir`), so it proves the statements the
-- migration ships, never a copy of them.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/seedance-2-per-second-rows.behavior.sql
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
-- 0. The chain as CI applies it: all twelve lengths of every resolution, with
--    and without a reference video, each with the defaults.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('Seedance 2 480p',            pg_temp.switches('^seedance-2:\d+s:480p$'),           '12 true/<null>/<null>');
SELECT pg_temp.assert_eq('Seedance 2 480p, ref',       pg_temp.switches('^seedance-2:\d+s:480p-ref$'),       '12 true/<null>/<null>');
SELECT pg_temp.assert_eq('Seedance 2 720p',            pg_temp.switches('^seedance-2:\d+s:720p$'),           '12 true/<null>/<null>');
SELECT pg_temp.assert_eq('Seedance 2 720p, ref',       pg_temp.switches('^seedance-2:\d+s:720p-ref$'),       '12 true/<null>/<null>');
SELECT pg_temp.assert_eq('Seedance 2 1080p',           pg_temp.switches('^seedance-2:\d+s:1080p$'),          '12 true/<null>/image-to-video');
SELECT pg_temp.assert_eq('Seedance 2 1080p, ref',      pg_temp.switches('^seedance-2:\d+s:1080p-ref$'),      '12 true/<null>/image-to-video');
SELECT pg_temp.assert_eq('Seedance 2 4K',              pg_temp.switches('^seedance-2:\d+s:4k$'),             '12 true/<null>/video');
SELECT pg_temp.assert_eq('Seedance 2 4K, ref',         pg_temp.switches('^seedance-2:\d+s:4k-ref$'),         '12 true/<null>/video');
SELECT pg_temp.assert_eq('Seedance 2 Fast 480p',       pg_temp.switches('^seedance-2-fast:\d+s:480p$'),      '12 true/<null>/<null>');
SELECT pg_temp.assert_eq('Seedance 2 Fast 480p, ref',  pg_temp.switches('^seedance-2-fast:\d+s:480p-ref$'),  '12 true/<null>/<null>');
SELECT pg_temp.assert_eq('Seedance 2 Fast 720p',       pg_temp.switches('^seedance-2-fast:\d+s:720p$'),      '12 true/<null>/<null>');
SELECT pg_temp.assert_eq('Seedance 2 Fast 720p, ref',  pg_temp.switches('^seedance-2-fast:\d+s:720p-ref$'),  '12 true/<null>/<null>');
SELECT pg_temp.assert_eq('Seedance 2 Mini 480p',       pg_temp.switches('^seedance-2-mini:\d+s:480p$'),      '12 true/<null>/video');
SELECT pg_temp.assert_eq('Seedance 2 Mini 480p, ref',  pg_temp.switches('^seedance-2-mini:\d+s:480p-ref$'),  '12 true/<null>/video');
SELECT pg_temp.assert_eq('Seedance 2 Mini 720p',       pg_temp.switches('^seedance-2-mini:\d+s:720p$'),      '12 true/<null>/video');
SELECT pg_temp.assert_eq('Seedance 2 Mini 720p, ref',  pg_temp.switches('^seedance-2-mini:\d+s:720p-ref$'),  '12 true/<null>/video');
SELECT pg_temp.assert_eq('no 1080p or 4K row on Fast or Mini', pg_temp.switches('^seedance-2-(fast|mini):\d+s:(1080p|4k)'), NULL);
SELECT pg_temp.assert_eq('2,000 seconds of Fast at 480p and 720p, without and with ref', pg_temp.switches('^seedance-2-fast:(480p|720p)(-ref)?:per-2000s$'), '4 true/<null>/<null>');
SELECT pg_temp.assert_eq('2,000 seconds of Mini at 480p and 720p, without and with ref', pg_temp.switches('^seedance-2-mini:(480p|720p)(-ref)?:per-2000s$'), '4 true/<null>/video');
SELECT pg_temp.assert_eq('Seedance 2 has no such row', pg_temp.switches('^seedance-2:.*per-2000s'), NULL);

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator set switches on the earlier rows, one
--    that lacks an earlier row, and one with a locked price. The rows 999016
--    added are removed, then the migration runs again.
--      seedance-2-mini:8s:720p       disabled, at another price
--      seedance-2-fast:12s:480p-ref  kept to the pro tier, recategorised
--      seedance-2:15s:4k             missing
--      seedance-2-fast               locked at 7 credits
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE repriced ON COMMIT DROP AS
SELECT model_identifier, credit_cost FROM model_pricing WHERE model_identifier = 'seedance-2-mini:8s:720p';

UPDATE model_pricing SET is_enabled = false, credit_cost = 1                   WHERE model_identifier = 'seedance-2-mini:8s:720p';
UPDATE model_pricing SET tier_restriction = 'pro', category = 'proof-category' WHERE model_identifier = 'seedance-2-fast:12s:480p-ref';
DELETE FROM model_pricing                                                      WHERE model_identifier = 'seedance-2:15s:4k';
UPDATE model_pricing SET credit_cost = 7, admin_locked = true                  WHERE model_identifier = 'seedance-2-fast';
DELETE FROM model_pricing WHERE model_identifier ~ '^seedance-2(-fast|-mini)?:((5|6|7|9|10|11|13|14)s:|.*:per-2000s$)';

SELECT pg_temp.assert_eq('no new row is left before the rerun', pg_temp.switches('^seedance-2(-fast|-mini)?:((5|6|7|9|10|11|13|14)s:|.*:per-2000s$)'), NULL);

\ir ../migrations/999016_seedance_2_per_second_rows.sql

SELECT pg_temp.assert_eq('a length switched off leaves the lengths it priced off', pg_temp.switches('^seedance-2-mini:(5|6|7)s:720p$'), '3 false/<null>/video');
SELECT pg_temp.assert_eq('the other lengths of that resolution are on', pg_temp.switches('^seedance-2-mini:(9|10|11|13|14)s:720p$'), '5 true/<null>/video');
SELECT pg_temp.assert_eq('so are the same lengths with a reference video', pg_temp.switches('^seedance-2-mini:(5|6|7)s:720p-ref$'), '3 true/<null>/video');
SELECT pg_temp.assert_eq('a length kept to a tier keeps the lengths it priced to it, in its category', pg_temp.switches('^seedance-2-fast:(9|10|11)s:480p-ref$'), '3 true/pro/proof-category');
SELECT pg_temp.assert_eq('the rate of that resolution is off with the length it was read from', pg_temp.switches('^seedance-2-mini:720p:per-2000s$'), '1 false/<null>/video');
SELECT pg_temp.assert_eq('the other rates are on', pg_temp.switches('^seedance-2-mini:(480p|480p-ref|720p-ref):per-2000s$'), '3 true/<null>/video');
SELECT pg_temp.assert_eq('a missing earlier row gives its lengths the defaults', pg_temp.switches('^seedance-2:(13|14)s:4k$'), '2 true/<null>/video');
SELECT pg_temp.assert_eq('all 136 new rows are back', (SELECT count(*)::text FROM model_pricing WHERE model_identifier ~ '^seedance-2(-fast|-mini)?:((5|6|7|9|10|11|13|14)s:|.*:per-2000s$)'), '136');
SELECT pg_temp.assert_eq('an earlier row is repriced, its switch kept',
  (SELECT p.credit_cost = r.credit_cost AND NOT p.is_enabled FROM model_pricing p JOIN repriced r USING (model_identifier))::text, 'true');
SELECT pg_temp.assert_eq('a locked price stays', pg_temp.price('seedance-2-fast'), '7');
SELECT pg_temp.assert_eq('the missing earlier row is not created', pg_temp.price('seedance-2:15s:4k'), NULL);

-- ---------------------------------------------------------------------------
-- 2. A second run changes nothing, and keeps a new row an administrator edited.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 999, is_enabled = false WHERE model_identifier = 'seedance-2:5s:720p';
CREATE TEMP TABLE before_rerun ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing;

\ir ../migrations/999016_seedance_2_per_second_rows.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing EXCEPT SELECT * FROM before_rerun)
     UNION ALL
     (SELECT * FROM before_rerun EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing)
   ) AS changed), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
