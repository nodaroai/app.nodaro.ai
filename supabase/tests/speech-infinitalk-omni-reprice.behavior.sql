-- ============================================================================
-- Behavioral proof: migration 999015 gives Speech to Video one row per
-- resolution and second (`speech-to-video:<resolution>:<N>s`, 3 to 10 s) and
-- Gemini Omni Video its 1080p rows and one row per second of a video edit
-- (`:vref:<N>s`, 1 to 10 s), each taking its admin switches (`is_enabled`,
-- `tier_restriction`, `category`) from the row that priced that run before; and
-- it reprices the earlier rows through seed_model_price, which leaves a row an
-- administrator locked as it is.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds the earlier rows
-- are switched on and kept to no tier, so applying the chain proves only that
-- the statements run and which category each row takes: Speech to Video's three
-- were seeded with none (057), Gemini Omni Video's as `image-to-video` (167).
-- What has to be true is that a resolution an administrator switched off
-- or kept to a tier does not come back on through its new rows, that a missing
-- earlier row falls back instead of failing, that a locked price stays, and
-- that a second run changes nothing. The prices themselves are held to
-- STATIC_CREDIT_COSTS by static-costs-match-migrations.test.ts, not here.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the earlier rows' switches, deletes the rows 999015 added
-- and runs the migration FILE again (`\ir`), so it proves the statements the
-- migration ships, never a copy of them.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/speech-infinitalk-omni-reprice.behavior.sql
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
-- 0. The chain as CI applies it: every new row is there and switched on, in the
--    category of the row that priced its run before, or in `video` where that
--    row has none.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('eight Speech to Video rows at 480p', pg_temp.switches('^speech-to-video:480p:\d+s$'), '8 true/<null>/video');
SELECT pg_temp.assert_eq('eight at 580p', pg_temp.switches('^speech-to-video:580p:\d+s$'), '8 true/<null>/video');
SELECT pg_temp.assert_eq('eight at 720p', pg_temp.switches('^speech-to-video:720p:\d+s$'), '8 true/<null>/video');
SELECT pg_temp.assert_eq('five Gemini Omni Video rows at 1080p', pg_temp.switches('^gemini-omni-video:1080p:(\d+|vref)$'), '5 true/<null>/image-to-video');
SELECT pg_temp.assert_eq('ten video edits at each of its three resolutions', pg_temp.switches('^gemini-omni-video:(1080p:|4k:)?vref:\d+s$'), '30 true/<null>/image-to-video');

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator set switches on the earlier rows, one
--    that lacks an earlier row, and one with a locked price. The rows 999015
--    added are removed, then the migration runs again.
--      speech-to-video         disabled (its 480p runs), at another price
--      speech-to-video:580p    kept to the pro tier, recategorised
--      speech-to-video:720p    missing
--      gemini-omni-video:vref  disabled
--      infinitalk:480p         locked at 7 credits
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE repriced ON COMMIT DROP AS
SELECT model_identifier, credit_cost FROM model_pricing WHERE model_identifier IN ('speech-to-video', 'infinitalk:480p');

UPDATE model_pricing SET is_enabled = false, credit_cost = 1                         WHERE model_identifier = 'speech-to-video';
UPDATE model_pricing SET tier_restriction = 'pro', category = 'proof-category'       WHERE model_identifier = 'speech-to-video:580p';
DELETE FROM model_pricing                                                            WHERE model_identifier = 'speech-to-video:720p';
UPDATE model_pricing SET is_enabled = false                                          WHERE model_identifier = 'gemini-omni-video:vref';
UPDATE model_pricing SET credit_cost = 7, admin_locked = true                        WHERE model_identifier = 'infinitalk:480p';
DELETE FROM model_pricing WHERE model_identifier ~ '^(speech-to-video:\d+p:\d+s|gemini-omni-video:(1080p:.*|(4k:)?vref:\d+s))$';

SELECT pg_temp.assert_eq('no new row is left before the rerun', pg_temp.switches('^(speech-to-video:\d+p:\d+s|gemini-omni-video:(1080p:.*|(4k:)?vref:\d+s))$'), NULL);

\ir ../migrations/999015_speech_infinitalk_omni_reprice.sql

SELECT pg_temp.assert_eq('480p switched off leaves every 480p length off', pg_temp.switches('^speech-to-video:480p:\d+s$'), '8 false/<null>/video');
SELECT pg_temp.assert_eq('580p kept to a tier keeps every 580p length to it, in its category', pg_temp.switches('^speech-to-video:580p:\d+s$'), '8 true/pro/proof-category');
SELECT pg_temp.assert_eq('a missing 720p row gives its lengths the defaults', pg_temp.switches('^speech-to-video:720p:\d+s$'), '8 true/<null>/video');
SELECT pg_temp.assert_eq('a video edit switched off stays off at 1080p', pg_temp.switches('^gemini-omni-video:1080p:vref$'), '1 false/<null>/image-to-video');
SELECT pg_temp.assert_eq('and at every length, at 720p and 1080p', pg_temp.switches('^gemini-omni-video:(1080p:)?vref:\d+s$'), '20 false/<null>/image-to-video');
SELECT pg_temp.assert_eq('a 4K edit, whose earlier row is on, is on at every length', pg_temp.switches('^gemini-omni-video:4k:vref:\d+s$'), '10 true/<null>/image-to-video');
SELECT pg_temp.assert_eq('the other 1080p rows are on', pg_temp.switches('^gemini-omni-video:1080p:\d+$'), '4 true/<null>/image-to-video');
SELECT pg_temp.assert_eq('an earlier row is repriced, its switch kept',
  (SELECT p.credit_cost = r.credit_cost AND NOT p.is_enabled FROM model_pricing p JOIN repriced r USING (model_identifier) WHERE model_identifier = 'speech-to-video')::text, 'true');
SELECT pg_temp.assert_eq('a locked price stays', pg_temp.price('infinitalk:480p'), '7');
SELECT pg_temp.assert_eq('the missing earlier row is not created', pg_temp.price('speech-to-video:720p'), NULL);

-- ---------------------------------------------------------------------------
-- 2. A second run changes nothing, and keeps a new row an administrator edited.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 999, is_enabled = false WHERE model_identifier = 'speech-to-video:720p:5s';
CREATE TEMP TABLE before_rerun ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing;

\ir ../migrations/999015_speech_infinitalk_omni_reprice.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing EXCEPT SELECT * FROM before_rerun)
     UNION ALL
     (SELECT * FROM before_rerun EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, admin_locked FROM model_pricing)
   ) AS changed), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
