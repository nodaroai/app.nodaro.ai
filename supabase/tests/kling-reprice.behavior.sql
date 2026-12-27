-- ============================================================================
-- Behavioral proof: migration 999012 gives the two Kling avatars one row per whole
-- second of audio (`kling-avatar:<N>s`, `kling-avatar-pro:<N>s`, 1 to 300 s) and
-- Kling 3 Omni one row per second, resolution and sound
-- (`kling-3-omni:<N>s:<720p|1080p>[:audio]`, 3 to 15 s), each taking its admin
-- switches (`is_enabled`, `tier_restriction`, `category`) from the row that
-- priced that run before; and it reprices the earlier rows through
-- seed_model_price, only from the price each was seeded at.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds the earlier rows
-- hold the defaults, so applying the chain proves only that the statements
-- run. What has to be true is that a length an administrator switched off or
-- kept to a tier does not come back on through its new rows, that a missing
-- earlier row falls back instead of failing, that a price somebody set stays,
-- and that a second run changes nothing. The prices themselves are held to
-- STATIC_CREDIT_COSTS by static-costs-match-migrations.test.ts, not here.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the earlier rows' switches, deletes the rows 999012 added
-- and runs the migration FILE again (`\ir`), so it proves the statements the
-- migration ships, never a copy of them.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/kling-reprice.behavior.sql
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

-- What the rows of one model at some lengths hold: `<rows> <is_enabled>/<tier_restriction>/<category>`,
-- one entry per distinct switches. `rest` is what follows the length in the id.
CREATE FUNCTION pg_temp.switches(model text, from_second int, to_second int, rest text) RETURNS text
LANGUAGE sql AS $$
  SELECT string_agg(n || ' ' || s, ', ' ORDER BY s)
    FROM (
      SELECT count(*) AS n, coalesce(is_enabled::text, '<null>') || '/' || coalesce(tier_restriction, '<null>') || '/' || coalesce(category, '<null>') AS s
        FROM model_pricing
       WHERE model_identifier ~ ('^' || model || ':\d+s' || rest || '$')
         AND substring(model_identifier FROM ':(\d+)s')::int BETWEEN from_second AND to_second
       GROUP BY 2
    ) AS grouped
$$;

-- The rows 999012 added: every avatar second that was not a tier before, and every Omni row that names a resolution.
CREATE FUNCTION pg_temp.is_new_row(identifier text) RETURNS boolean
LANGUAGE sql AS $$
  SELECT identifier ~ '^kling-3-omni:\d+s:'
      OR (identifier ~ '^kling-avatar(-pro)?:\d+s$' AND identifier !~ ':(15|30|60|120|300)s$')
$$;

CREATE FUNCTION pg_temp.price(identifier text) RETURNS text
LANGUAGE sql AS $$ SELECT credit_cost::text FROM model_pricing WHERE model_identifier = identifier $$;

-- ---------------------------------------------------------------------------
-- 0. The chain as CI applies it: every row is there, with the defaults.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('a row for every second of audio, 1-300, on Kling AI Avatar', pg_temp.switches('kling-avatar', 1, 300, ''), '300 true/<null>/lip-sync');
SELECT pg_temp.assert_eq('and on Kling AI Avatar Pro', pg_temp.switches('kling-avatar-pro', 1, 300, ''), '300 true/<null>/lip-sync');
SELECT pg_temp.assert_eq('four rows for each of 3-15 s on Kling 3 Omni', pg_temp.switches('kling-3-omni', 3, 15, ':(720p|1080p)(:audio)?'), '52 true/<null>/video');
SELECT pg_temp.assert_eq('642 new rows', (SELECT count(*)::text FROM model_pricing WHERE pg_temp.is_new_row(model_identifier)), '642');

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator set switches on the earlier rows, one
--    that lacks an earlier row, and two prices somebody set. The rows 999012
--    added are removed, then the migration runs again.
--      kling-avatar:15s       disabled, at the price it was seeded at
--      kling-avatar:30s       kept to the pro tier, recategorised
--      kling-avatar:60s       missing
--      kling-avatar-pro:120s  locked at 7 credits, disabled
--      kling-avatar-pro:300s  at 9 credits, not locked
--      kling-3-omni:10s       disabled
--      kling-3-omni:15s       kept to the pro tier
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET is_enabled = false, credit_cost = 300                     WHERE model_identifier = 'kling-avatar:15s';
UPDATE model_pricing SET tier_restriction = 'pro', category = 'proof-category'     WHERE model_identifier = 'kling-avatar:30s';
DELETE FROM model_pricing                                                          WHERE model_identifier = 'kling-avatar:60s';
UPDATE model_pricing SET is_enabled = false, credit_cost = 7, admin_locked = true  WHERE model_identifier = 'kling-avatar-pro:120s';
UPDATE model_pricing SET credit_cost = 9                                           WHERE model_identifier = 'kling-avatar-pro:300s';
UPDATE model_pricing SET is_enabled = false                                        WHERE model_identifier = 'kling-3-omni:10s';
UPDATE model_pricing SET tier_restriction = 'pro'                                  WHERE model_identifier = 'kling-3-omni:15s';
DELETE FROM model_pricing WHERE pg_temp.is_new_row(model_identifier);

SELECT pg_temp.assert_eq('no new row is left before the rerun', (SELECT count(*)::text FROM model_pricing WHERE pg_temp.is_new_row(model_identifier)), '0');

\ir ../migrations/999012_kling_reprice.sql

SELECT pg_temp.assert_eq('every new row is back', (SELECT count(*)::text FROM model_pricing WHERE pg_temp.is_new_row(model_identifier)), '642');
SELECT pg_temp.assert_eq('the 15 s tier switched off leaves 1-15 s off', pg_temp.switches('kling-avatar', 1, 15, ''), '15 false/<null>/lip-sync');
SELECT pg_temp.assert_eq('the 30 s tier kept to a plan keeps 16-30 s to it, in its category', pg_temp.switches('kling-avatar', 16, 30, ''), '15 true/pro/proof-category');
SELECT pg_temp.assert_eq('a missing 60 s tier gives 31-59 s the defaults', pg_temp.switches('kling-avatar', 31, 60, ''), '29 true/<null>/lip-sync');
SELECT pg_temp.assert_eq('61-300 s are on', pg_temp.switches('kling-avatar', 61, 300, ''), '240 true/<null>/lip-sync');
SELECT pg_temp.assert_eq('Pro takes its own switches: 1-60 s on', pg_temp.switches('kling-avatar-pro', 1, 60, ''), '60 true/<null>/lip-sync');
SELECT pg_temp.assert_eq('its 120 s tier switched off leaves 61-120 s off', pg_temp.switches('kling-avatar-pro', 61, 120, ''), '60 false/<null>/lip-sync');
SELECT pg_temp.assert_eq('121-300 s are on', pg_temp.switches('kling-avatar-pro', 121, 300, ''), '180 true/<null>/lip-sync');
SELECT pg_temp.assert_eq('Kling 3 Omni: 3-5 s are on, at both resolutions, with and without sound', pg_temp.switches('kling-3-omni', 3, 5, ':(720p|1080p)(:audio)?'), '12 true/<null>/video');
SELECT pg_temp.assert_eq('its 10 s tier switched off leaves 6-10 s off', pg_temp.switches('kling-3-omni', 6, 10, ':(720p|1080p)(:audio)?'), '20 false/<null>/video');
SELECT pg_temp.assert_eq('its 15 s tier kept to a plan keeps 11-15 s to it', pg_temp.switches('kling-3-omni', 11, 15, ':(720p|1080p)(:audio)?'), '20 true/pro/video');
SELECT pg_temp.assert_eq('an earlier row is repriced', pg_temp.price('kling-avatar:15s'), '380');
SELECT pg_temp.assert_eq('a locked price stays', pg_temp.price('kling-avatar-pro:120s'), '7');
SELECT pg_temp.assert_eq('a price other than the seeded one stays', pg_temp.price('kling-avatar-pro:300s'), '9');
SELECT pg_temp.assert_eq('the missing earlier row is not created', pg_temp.price('kling-avatar:60s'), NULL);

-- ---------------------------------------------------------------------------
-- 2. A second run changes nothing, and keeps a new row an administrator edited.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 999, is_enabled = false WHERE model_identifier = 'kling-3-omni:5s:720p:audio';
CREATE TEMP TABLE before_rerun ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing;

\ir ../migrations/999012_kling_reprice.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing EXCEPT SELECT * FROM before_rerun)
     UNION ALL
     (SELECT * FROM before_rerun EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing)
   ) AS changed), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
