-- ============================================================================
-- Behavioral proof: migration 999009 prices Seedance v1 by the clip's length and
-- resolution (`<model>:<5|10>s:<resolution>`, 16 rows). Each new row takes its
-- admin switches (`is_enabled`, `tier_restriction`, `category`) from its
-- model's bare row, the one that carried them; and the three bare rows move to
-- the default clip from an image, unless an administrator locked one.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds the bare rows hold
-- the defaults, so applying the chain proves only that the statements run.
-- What has to be true is that a switch an administrator set on a bare row
-- reaches every row that model's runs are now priced on (a model switched off
-- or limited to a plan must not come back on), that a missing bare row falls
-- back instead of failing, that the new prices are literals whatever the bare
-- rows hold, and that a second run changes nothing.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the bare rows' prices and switches, deletes the rows 999009
-- added, and runs the migration FILE again (`\ir`), so it proves the
-- statements the migration ships, never a copy of them.
--
-- A DELIBERATE TRIPWIRE: it pins the family's prices, so a later reprice
-- updates this proof in the same change.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/seedance-v1-reprice.behavior.sql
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

-- A model's priced clips, cheapest first, as `<length>:<resolution>=<credits>`.
CREATE FUNCTION pg_temp.clips(model text) RETURNS text
LANGUAGE sql AS $$
  SELECT string_agg(substr(model_identifier, length(model) + 2) || '=' || credit_cost, ' ' ORDER BY credit_cost)
    FROM model_pricing WHERE model_identifier LIKE model || ':%'
$$;

-- The switches those clips hold, as `is_enabled/tier_restriction/category`: one entry when they all agree.
CREATE FUNCTION pg_temp.switches(model text) RETURNS text
LANGUAGE sql AS $$
  SELECT string_agg(DISTINCT coalesce(is_enabled::text, '<null>') || '/' || coalesce(tier_restriction, '<null>') || '/' || coalesce(category, '<null>'), ' ')
    FROM model_pricing WHERE model_identifier LIKE model || ':%'
$$;

-- A model's bare row, as `credits/is_enabled/tier_restriction`; null when there is none.
CREATE FUNCTION pg_temp.bare(model text) RETURNS text
LANGUAGE sql AS $$
  SELECT credit_cost || '/' || coalesce(is_enabled::text, '<null>') || '/' || coalesce(tier_restriction, '<null>')
    FROM model_pricing WHERE model_identifier = model
$$;

-- Every clip of the family at its price.
CREATE FUNCTION pg_temp.assert_prices(label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.assert_eq(label || ': Lite', pg_temp.clips('bytedance-lite'),
    '5s:480p=30 10s:480p=50 5s:720p=60 10s:720p=120 5s:1080p=130 10s:1080p=250');
  PERFORM pg_temp.assert_eq(label || ': Pro', pg_temp.clips('bytedance-pro'),
    '5s:480p=60 10s:480p=120 5s:720p=130 10s:720p=260 5s:1080p=300 10s:1080p=590');
  PERFORM pg_temp.assert_eq(label || ': Pro Fast', pg_temp.clips('bytedance-pro-fast'),
    '5s:720p=60 10s:720p=110 5s:1080p=120 10s:1080p=240');
END $$;

-- ---------------------------------------------------------------------------
-- 0. The chain as CI applies it: the bare rows hold the defaults, so every
--    clip is there at its price, enabled, unrestricted, in video.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_prices('the chain prices every clip');
SELECT pg_temp.assert_eq('default bare rows leave every Lite clip enabled, unrestricted, in video', pg_temp.switches('bytedance-lite'), 'true/<null>/video');
SELECT pg_temp.assert_eq('default bare rows leave every Pro clip enabled, unrestricted, in video', pg_temp.switches('bytedance-pro'), 'true/<null>/video');
SELECT pg_temp.assert_eq('default bare rows leave every Pro Fast clip enabled, unrestricted, in video', pg_temp.switches('bytedance-pro-fast'), 'true/<null>/video');
SELECT pg_temp.assert_eq('the bare Lite row is its 5 s 480p clip', pg_temp.bare('bytedance-lite'), '30/true/<null>');
SELECT pg_temp.assert_eq('the bare Pro row is its 5 s 480p clip', pg_temp.bare('bytedance-pro'), '60/true/<null>');
SELECT pg_temp.assert_eq('the bare Pro Fast row is its 5 s 720p clip', pg_temp.bare('bytedance-pro-fast'), '60/true/<null>');

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator set switches on the bare rows, and one
--    that lacks a bare row altogether. The rows 999009 added are removed, then
--    the migration runs again.
--      bytedance-lite      at its earlier price, disabled
--      bytedance-pro       at an administrator's own price (locked), limited to
--                          the pro tier, recategorised
--      bytedance-pro-fast  missing
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 57, is_enabled = false WHERE model_identifier = 'bytedance-lite';
UPDATE model_pricing SET credit_cost = 200, admin_locked = true, tier_restriction = 'pro', category = 'proof-category'
 WHERE model_identifier = 'bytedance-pro';
DELETE FROM model_pricing WHERE model_identifier = 'bytedance-pro-fast';
DELETE FROM model_pricing
 WHERE model_identifier LIKE 'bytedance-lite:%' OR model_identifier LIKE 'bytedance-pro:%' OR model_identifier LIKE 'bytedance-pro-fast:%';

SELECT pg_temp.assert_eq('only the two bare rows are left before the rerun',
  (SELECT string_agg(model_identifier, ' ' ORDER BY model_identifier COLLATE "C") FROM model_pricing
    WHERE model_identifier LIKE 'bytedance-lite%' OR model_identifier LIKE 'bytedance-pro%'), 'bytedance-lite bytedance-pro');

\ir ../migrations/999009_seedance_v1_reprice.sql

-- 2. Each clip takes its model's switches; a missing bare row gives the defaults.
SELECT pg_temp.assert_eq('a disabled bytedance-lite leaves every one of its clips disabled', pg_temp.switches('bytedance-lite'), 'false/<null>/video');
SELECT pg_temp.assert_eq('a tier-restricted bytedance-pro restricts every one of its clips, in its category', pg_temp.switches('bytedance-pro'), 'true/pro/proof-category');
SELECT pg_temp.assert_eq('a missing bytedance-pro-fast gives its clips the defaults', pg_temp.switches('bytedance-pro-fast'), 'true/<null>/video');

-- 3. The prices are the migration's own, whatever the bare rows held.
SELECT pg_temp.assert_prices('the rerun prices every clip');

-- 4. The bare rows: repriced with their switches kept, left alone when locked, not created when missing.
SELECT pg_temp.assert_eq('the bare Lite row is repriced, still disabled', pg_temp.bare('bytedance-lite'), '30/false/<null>');
SELECT pg_temp.assert_eq('a locked bare Pro row keeps the administrator''s price', pg_temp.bare('bytedance-pro'), '200/true/pro');
SELECT pg_temp.assert_eq('the missing bare Pro Fast row is not created', pg_temp.bare('bytedance-pro-fast'), NULL);

-- ---------------------------------------------------------------------------
-- 5. A second run changes nothing, and keeps an administrator's later edit of
--    a clip's row (ON CONFLICT DO NOTHING): what CI's re-apply of the newest
--    migration exercises on a pristine chain.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 999, is_enabled = true WHERE model_identifier = 'bytedance-lite:5s:720p';
CREATE TEMP TABLE sv1_before ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked
  FROM model_pricing WHERE model_identifier LIKE 'bytedance-%';

\ir ../migrations/999009_seedance_v1_reprice.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked
        FROM model_pricing WHERE model_identifier LIKE 'bytedance-%'
      EXCEPT SELECT * FROM sv1_before)
     UNION ALL
     (SELECT * FROM sv1_before
      EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked
        FROM model_pricing WHERE model_identifier LIKE 'bytedance-%')
   ) AS changed), '0');
SELECT pg_temp.assert_eq('an administrator''s edit of a clip''s row survives a rerun',
  (SELECT credit_cost || '/' || is_enabled FROM model_pricing WHERE model_identifier = 'bytedance-lite:5s:720p'), '999/true');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
