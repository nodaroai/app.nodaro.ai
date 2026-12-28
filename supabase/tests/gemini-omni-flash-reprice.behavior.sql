-- ============================================================================
-- Behavioral proof: migration 999101 gives Gemini Omni Flash the prices of
-- Gemini Omni Video: 1080p rows of its own and one row per second of a video
-- edit (`:vref:<N>s`, 1 to 10 s) at each resolution, each taking its admin
-- switches (`is_enabled`, `tier_restriction`, `category`) from the row that
-- priced that run before; and it reprices the eleven earlier rows through
-- seed_model_price, which leaves a row an administrator locked as it is.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds, the earlier rows
-- hold the defaults, so applying the chain proves only that the statements run.
-- What has to be true is that a plan limit or a switch-off an administrator set
-- on an earlier row reaches every new row that prices the same run, and no
-- other; that a missing earlier row gives the defaults instead of failing; that
-- a locked price stays; and that a second run changes nothing.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the earlier rows' switches, deletes the rows 999101 added,
-- and runs the migration FILE again (`\ir`), so it proves the statements the
-- migration ships, never a copy of them.
--
-- A DELIBERATE TRIPWIRE: it pins the two models to one price list, so a later
-- reprice of either updates this proof in the same change.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/gemini-omni-flash-reprice.behavior.sql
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

-- Every row of one model under its own name, with its price.
CREATE FUNCTION pg_temp.price_list(model text) RETURNS text
LANGUAGE sql AS $$
  SELECT string_agg(substr(model_identifier, length(model) + 1) || '=' || credit_cost, ' ' ORDER BY model_identifier)
    FROM model_pricing WHERE model_identifier = model OR model_identifier LIKE model || ':%'
$$;

-- The rows 999101 adds.
CREATE FUNCTION pg_temp.is_new(identifier text) RETURNS boolean
LANGUAGE sql AS $$ SELECT identifier ~ '^gemini-omni-flash:(1080p:.*|(4k:)?vref:\d+s)$' $$;

-- ---------------------------------------------------------------------------
-- 0. The chain as CI applies it: one price list for the two models, and every
--    new row switched on, unrestricted, in the category of the row it follows.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('the two models have one price list', pg_temp.price_list('gemini-omni-flash'), pg_temp.price_list('gemini-omni-video'));
SELECT pg_temp.assert_eq('46 rows', (SELECT count(*)::text FROM model_pricing WHERE model_identifier ~ '^gemini-omni-flash(:|$)'), '46');
SELECT pg_temp.assert_eq('five new rows at 1080p', pg_temp.switches('^gemini-omni-flash:1080p:(\d+|vref)$'), '5 true/<null>/video');
SELECT pg_temp.assert_eq('ten video edits at each of its three resolutions', pg_temp.switches('^gemini-omni-flash:(1080p:|4k:)?vref:\d+s$'), '30 true/<null>/video');
SELECT pg_temp.assert_eq('Flash 1.2 is not touched: its own bare row and ladder',
  (SELECT count(*)::text FROM model_pricing WHERE model_identifier ~ '^gemini-omni-flash-1-2(:\d+s:(360p|720p|1080p|4k))?$'), '53');

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator set switches on the earlier rows, one
--    that lacks an earlier row, and one with a locked price. The rows 999101
--    added are removed, then the migration runs again.
--      gemini-omni-flash:4        kept to the pro tier, at another price
--      gemini-omni-flash:6        missing
--      gemini-omni-flash:10       locked at 7 credits
--      gemini-omni-flash:vref     switched off, recategorised
--      gemini-omni-flash:4k:vref  its is_enabled NULL (copied as it is)
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET tier_restriction = 'pro', credit_cost = 160                WHERE model_identifier = 'gemini-omni-flash:4';
DELETE FROM model_pricing                                                           WHERE model_identifier = 'gemini-omni-flash:6';
UPDATE model_pricing SET credit_cost = 7, admin_locked = true                       WHERE model_identifier = 'gemini-omni-flash:10';
UPDATE model_pricing SET is_enabled = false, category = 'proof-category'            WHERE model_identifier = 'gemini-omni-flash:vref';
UPDATE model_pricing SET is_enabled = NULL                                          WHERE model_identifier = 'gemini-omni-flash:4k:vref';
DELETE FROM model_pricing WHERE pg_temp.is_new(model_identifier);

SELECT pg_temp.assert_eq('no new row is left before the rerun', (SELECT count(*)::text FROM model_pricing WHERE pg_temp.is_new(model_identifier)), '0');

\ir ../migrations/999101_gemini_omni_flash_reprice.sql

SELECT pg_temp.assert_eq('a length kept to a tier is kept to it at 1080p', pg_temp.switches('^gemini-omni-flash:1080p:4$'), '1 true/pro/video');
SELECT pg_temp.assert_eq('a missing earlier row gives its 1080p row the defaults', pg_temp.switches('^gemini-omni-flash:1080p:6$'), '1 true/<null>/video');
SELECT pg_temp.assert_eq('the other 1080p lengths are on for everyone', pg_temp.switches('^gemini-omni-flash:1080p:(8|10)$'), '2 true/<null>/video');
SELECT pg_temp.assert_eq('a video edit switched off stays off at every length, at 720p and 1080p', pg_temp.switches('^gemini-omni-flash:(1080p:)?vref:\d+s$'), '20 false/<null>/proof-category');
SELECT pg_temp.assert_eq('and at 1080p before its clip is read', pg_temp.switches('^gemini-omni-flash:1080p:vref$'), '1 false/<null>/proof-category');
SELECT pg_temp.assert_eq('a 4K edit copies its own row''s switches as they are', pg_temp.switches('^gemini-omni-flash:4k:vref:\d+s$'), '10 <null>/<null>/video');
SELECT pg_temp.assert_eq('an earlier row is repriced', pg_temp.price('gemini-omni-flash:4'), '90');
SELECT pg_temp.assert_eq('its tier kept', pg_temp.switches('^gemini-omni-flash:4$'), '1 true/pro/video');
SELECT pg_temp.assert_eq('a locked price stays', pg_temp.price('gemini-omni-flash:10'), '7');
SELECT pg_temp.assert_eq('and its 1080p row is at its own price', pg_temp.price('gemini-omni-flash:1080p:10'), '250');
SELECT pg_temp.assert_eq('the missing earlier row is not created', pg_temp.price('gemini-omni-flash:6'), NULL);

-- ---------------------------------------------------------------------------
-- 2. A second run changes nothing, and keeps a new row an administrator edited.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 999, is_enabled = false WHERE model_identifier = 'gemini-omni-flash:1080p:8';
CREATE TEMP TABLE before_rerun ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing;

\ir ../migrations/999101_gemini_omni_flash_reprice.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing EXCEPT SELECT * FROM before_rerun)
     UNION ALL
     (SELECT * FROM before_rerun EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing)
   ) AS changed), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
