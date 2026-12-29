-- ============================================================================
-- Behavioral proof: migration 999116 adds one row per Kling 3 Omni clip for a run
-- with frames and reference images together
-- (`kling-3-omni:frame-refs:<N>s:<720p|1080p>[:audio]`, 3 to 15 s), each at the
-- price the same clip had and with the admin switches (`is_enabled`,
-- `tier_restriction`, `category`) of the row that priced it.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds the earlier rows
-- hold the defaults, so applying the chain proves only that the statements
-- run. What has to be true is that a clip an administrator switched off or kept
-- to a plan does not come back on through its new row, that a missing earlier
-- row falls back instead of failing, and that a second run changes nothing. The
-- prices themselves are held to STATIC_CREDIT_COSTS by
-- static-costs-match-migrations.test.ts, not here.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the earlier rows' switches, deletes the rows 999116 added
-- and runs the migration FILE again (`\ir`), so it proves the statements the
-- migration ships, never a copy of them.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/kling-3-omni-frame-refs.behavior.sql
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

-- The rows 999116 added.
CREATE FUNCTION pg_temp.is_new_row(identifier text) RETURNS boolean
LANGUAGE sql AS $$ SELECT identifier LIKE 'kling-3-omni:frame-refs:%' $$;

-- How many of them hold the switches of the same clip's row without `frame-refs`.
CREATE FUNCTION pg_temp.taking_the_switches_of_their_clip() RETURNS text
LANGUAGE sql AS $$
  SELECT count(*)::text
    FROM model_pricing AS added
    JOIN model_pricing AS clip ON clip.model_identifier = replace(added.model_identifier, ':frame-refs', '')
   WHERE pg_temp.is_new_row(added.model_identifier)
     AND (added.is_enabled, added.tier_restriction, added.category) IS NOT DISTINCT FROM (clip.is_enabled, clip.tier_restriction, clip.category)
$$;

-- ---------------------------------------------------------------------------
-- 0. The chain as CI applies it: every row is there, with the defaults.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('a row for each clip of 3-15 s from frames and reference images together', (SELECT count(*)::text FROM model_pricing WHERE pg_temp.is_new_row(model_identifier)), '52');
SELECT pg_temp.assert_eq('each with the switches of that clip', pg_temp.taking_the_switches_of_their_clip(), '52');
SELECT pg_temp.assert_eq('at the price the clip had', pg_temp.holds('kling-3-omni:frame-refs:5s:720p:audio'), '560 true/<null>/video');

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator set switches on the earlier rows, one
--    that lacks an earlier row, and a price somebody set. The rows 999116 added
--    are removed, then the migration runs again.
--      kling-3-omni:5s:720p          disabled
--      kling-3-omni:10s:1080p:audio  kept to the pro plan, recategorised
--      kling-3-omni:7s:720p:audio    missing
--      kling-3-omni:5s:1080p:audio   at 9 credits
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET is_enabled = false                                      WHERE model_identifier = 'kling-3-omni:5s:720p';
UPDATE model_pricing SET tier_restriction = 'pro', category = 'proof-category'   WHERE model_identifier = 'kling-3-omni:10s:1080p:audio';
DELETE FROM model_pricing                                                        WHERE model_identifier = 'kling-3-omni:7s:720p:audio';
UPDATE model_pricing SET credit_cost = 9                                         WHERE model_identifier = 'kling-3-omni:5s:1080p:audio';
DELETE FROM model_pricing WHERE pg_temp.is_new_row(model_identifier);

SELECT pg_temp.assert_eq('no new row is left before the rerun', (SELECT count(*)::text FROM model_pricing WHERE pg_temp.is_new_row(model_identifier)), '0');

\ir ../migrations/999116_kling_3_omni_frame_refs.sql

SELECT pg_temp.assert_eq('every new row is back', (SELECT count(*)::text FROM model_pricing WHERE pg_temp.is_new_row(model_identifier)), '52');
SELECT pg_temp.assert_eq('each with the switches of its clip, except the one whose clip has no row', pg_temp.taking_the_switches_of_their_clip(), '51');
SELECT pg_temp.assert_eq('a clip switched off is off with frames and reference images together too', pg_temp.holds('kling-3-omni:frame-refs:5s:720p'), '420 false/<null>/video');
SELECT pg_temp.assert_eq('a clip kept to a plan is kept to it, in its category', pg_temp.holds('kling-3-omni:frame-refs:10s:1080p:audio'), '1400 true/pro/proof-category');
SELECT pg_temp.assert_eq('a missing clip gives the defaults', pg_temp.holds('kling-3-omni:frame-refs:7s:720p:audio'), '790 true/<null>/video');
SELECT pg_temp.assert_eq('and is not created', pg_temp.holds('kling-3-omni:7s:720p:audio'), NULL);
SELECT pg_temp.assert_eq('a price somebody set on the clip does not reach the new row', pg_temp.holds('kling-3-omni:frame-refs:5s:1080p:audio'), '700 true/<null>/video');

-- ---------------------------------------------------------------------------
-- 2. A second run changes nothing, and keeps a row an administrator edited.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 999, is_enabled = false WHERE model_identifier = 'kling-3-omni:frame-refs:5s:720p:audio';
CREATE TEMP TABLE before_rerun ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing;

\ir ../migrations/999116_kling_3_omni_frame_refs.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing EXCEPT SELECT * FROM before_rerun)
     UNION ALL
     (SELECT * FROM before_rerun EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing)
   ) AS changed), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
