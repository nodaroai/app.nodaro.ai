-- ============================================================================
-- Behavioral proof: migration 999017 prices Wan 2.7 image-to-video and
-- text-to-video per second at the size they render (`<id>:<N>s:<720p|1080p>`,
-- N = 2-15, 40 and 60 credits a second), gives Wan 2.7 VideoEdit a 720p rate
-- (`wan-videoedit:720p:per-4s`, 160), and moves the two bare ids to the price of
-- their default render (300). Each new row takes its admin switches
-- (`is_enabled`, `tier_restriction`, `category`) from the row that priced the
-- same run before it: the bare id, or the 1080p rate for the 720p rate.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds, the earlier rows
-- hold the defaults, so applying the chain proves only that the statements run.
-- What has to be true is that a plan limit or a switch-off an administrator set
-- on an earlier row reaches every new row that prices the same run, and no
-- other; that a missing earlier row gives the defaults instead of failing; that
-- the prices are literals whatever the earlier rows hold; that the bare ids keep
-- their switches when they are repriced; and that a second run changes nothing.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the earlier rows' switches, deletes the rows 999017 added,
-- and runs the migration FILE again (`\ir`), so it proves the statements the
-- migration ships, never a copy of them.
--
-- A DELIBERATE TRIPWIRE: it pins the family's prices, so a later reprice of any
-- of these rows updates this proof in the same change.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/wan-2-7-video-per-second.behavior.sql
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

-- Every row 999017 adds: its id, its price, and the row that priced the same run before it.
CREATE TEMP TABLE wan_new ON COMMIT DROP AS
SELECT model || ':' || n || 's:' || res AS id, n * per_second AS price, model AS earlier
  FROM (VALUES ('wan-2.7-i2v'), ('wan-2.7-t2v')) AS m(model)
 CROSS JOIN generate_series(2, 15) AS n
 CROSS JOIN (VALUES ('720p', 40), ('1080p', 60)) AS r(res, per_second)
UNION ALL
SELECT 'wan-videoedit:720p:per-4s', 160, 'wan-videoedit:1080p:per-4s';

-- The new rows that follow one earlier row: how many are there, how many hold
-- their price, and the switches they hold (each distinct set once).
CREATE FUNCTION pg_temp.new_rows(earlier_id text) RETURNS text
LANGUAGE sql AS $$
  SELECT count(*) || ' there, ' || count(*) FILTER (WHERE p.credit_cost = w.price) || ' at price: '
      || coalesce(string_agg(DISTINCT coalesce(p.is_enabled::text, '<null>') || '/' || coalesce(p.tier_restriction, '<null>') || '/' || coalesce(p.category, '<null>'), ' '), 'none')
    FROM model_pricing p JOIN wan_new w ON w.id = p.model_identifier
   WHERE w.earlier = earlier_id
$$;

-- One row as `price/is_enabled/tier_restriction/category`; NULL when it is missing.
CREATE FUNCTION pg_temp.price_row(row_id text) RETURNS text
LANGUAGE sql AS $$
  SELECT credit_cost || '/' || coalesce(is_enabled::text, '<null>') || '/' || coalesce(tier_restriction, '<null>') || '/' || coalesce(category, '<null>')
    FROM model_pricing WHERE model_identifier = row_id
$$;

-- ---------------------------------------------------------------------------
-- 0. The chain as CI applies it: the earlier rows hold the defaults, so every
--    new row is there at its price, enabled, unrestricted, in the category of
--    the row it follows, and nothing else was added.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('the chain prices image-to-video per second at both sizes', pg_temp.new_rows('wan-2.7-i2v'), '28 there, 28 at price: true/<null>/image-to-video');
SELECT pg_temp.assert_eq('the chain prices text-to-video per second at both sizes', pg_temp.new_rows('wan-2.7-t2v'), '28 there, 28 at price: true/<null>/text-to-video');
SELECT pg_temp.assert_eq('the chain gives VideoEdit its 720p rate', pg_temp.new_rows('wan-videoedit:1080p:per-4s'), '1 there, 1 at price: true/<null>/video-to-video');
SELECT pg_temp.assert_eq('the family has no other row on a longer id, VideoEdit''s per-second rows (999115) aside',
  (SELECT string_agg(p.model_identifier, ' ' ORDER BY p.model_identifier)
     FROM model_pricing p LEFT JOIN wan_new w ON w.id = p.model_identifier
    WHERE (p.model_identifier LIKE 'wan-2.7-i2v:%' OR p.model_identifier LIKE 'wan-2.7-t2v:%' OR p.model_identifier LIKE 'wan-videoedit:%')
      AND p.model_identifier !~ '^wan-videoedit:[0-9]+s:'
      AND w.id IS NULL), 'wan-videoedit:1080p:per-4s');
SELECT pg_temp.assert_eq('each bare id is at the price of its default render, 5 s at 1080p',
  (SELECT string_agg(model_identifier || '=' || credit_cost, ' ' ORDER BY model_identifier) FROM model_pricing
    WHERE model_identifier IN ('wan-2.7-i2v', 'wan-2.7-i2v:5s:1080p', 'wan-2.7-t2v', 'wan-2.7-t2v:5s:1080p')),
  'wan-2.7-i2v=300 wan-2.7-i2v:5s:1080p=300 wan-2.7-t2v=300 wan-2.7-t2v:5s:1080p=300');

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator set switches on the earlier rows, with
--    both bare ids at the price they had before. The rows 999017 added are removed,
--    then the migration runs again.
--      wan-2.7-i2v                 switched off, recategorised
--      wan-2.7-t2v                 limited to the pro plan
--      wan-videoedit:1080p:per-4s  limited to the basic plan, its is_enabled
--                                  NULL (copied as it is, not defaulted)
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 188, is_enabled = false, category = 'proof-category' WHERE model_identifier = 'wan-2.7-i2v';
UPDATE model_pricing SET credit_cost = 188, tier_restriction = 'pro'                        WHERE model_identifier = 'wan-2.7-t2v';
UPDATE model_pricing SET is_enabled = NULL, tier_restriction = 'basic'                      WHERE model_identifier = 'wan-videoedit:1080p:per-4s';
DELETE FROM model_pricing p USING wan_new w WHERE w.id = p.model_identifier;

SELECT pg_temp.assert_eq('no new row is left before the rerun',
  (SELECT count(*)::text FROM model_pricing p JOIN wan_new w ON w.id = p.model_identifier), '0');

\ir ../migrations/999017_wan_2_7_video_per_second.sql

SELECT pg_temp.assert_eq('a switched-off wan-2.7-i2v leaves every one of its new rows off, at price', pg_temp.new_rows('wan-2.7-i2v'), '28 there, 28 at price: false/<null>/proof-category');
SELECT pg_temp.assert_eq('a wan-2.7-t2v limited to a plan limits every one of its new rows, and nothing else reaches them', pg_temp.new_rows('wan-2.7-t2v'), '28 there, 28 at price: true/pro/text-to-video');
SELECT pg_temp.assert_eq('the 720p edit rate copies the 1080p rate''s switches as they are', pg_temp.new_rows('wan-videoedit:1080p:per-4s'), '1 there, 1 at price: <null>/basic/video-to-video');
SELECT pg_temp.assert_eq('the repriced wan-2.7-i2v is still off', pg_temp.price_row('wan-2.7-i2v'), '300/false/<null>/proof-category');
SELECT pg_temp.assert_eq('the repriced wan-2.7-t2v is still limited to its plan', pg_temp.price_row('wan-2.7-t2v'), '300/true/pro/text-to-video');
SELECT pg_temp.assert_eq('the 1080p edit rate is not touched', pg_temp.price_row('wan-videoedit:1080p:per-4s'), '240/<null>/basic/video-to-video');
SELECT pg_temp.assert_eq('the bare edit row is not touched (999115 prices it)', pg_temp.price_row('wan-videoedit'), '300/true/<null>/video-to-video');

-- ---------------------------------------------------------------------------
-- 2. A deployment that lacks an earlier row: the rows that would follow it get
--    the defaults a row-less id prices with, and the missing row stays missing.
-- ---------------------------------------------------------------------------
DELETE FROM model_pricing WHERE model_identifier IN ('wan-2.7-t2v', 'wan-videoedit:1080p:per-4s');
DELETE FROM model_pricing p USING wan_new w WHERE w.id = p.model_identifier;

\ir ../migrations/999017_wan_2_7_video_per_second.sql

SELECT pg_temp.assert_eq('a missing wan-2.7-t2v gives its new rows the defaults', pg_temp.new_rows('wan-2.7-t2v'), '28 there, 28 at price: true/<null>/video');
SELECT pg_temp.assert_eq('a missing 1080p edit rate gives the 720p rate the defaults', pg_temp.new_rows('wan-videoedit:1080p:per-4s'), '1 there, 1 at price: true/<null>/video');
SELECT pg_temp.assert_eq('the rows that follow wan-2.7-i2v still do', pg_temp.new_rows('wan-2.7-i2v'), '28 there, 28 at price: false/<null>/proof-category');
SELECT pg_temp.assert_eq('a missing earlier row is not seeded again',
  (SELECT count(*)::text FROM model_pricing WHERE model_identifier IN ('wan-2.7-t2v', 'wan-videoedit:1080p:per-4s')), '0');

-- ---------------------------------------------------------------------------
-- 3. A second run changes nothing, and keeps an administrator's later edit of
--    a new row (ON CONFLICT DO NOTHING): what CI's re-apply of the newest
--    migration exercises on a pristine chain.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 999, is_enabled = true WHERE model_identifier = 'wan-2.7-i2v:7s:720p';
CREATE TEMP TABLE wan_before ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, provider_cost_usd
  FROM model_pricing WHERE model_identifier LIKE 'wan-%';

\ir ../migrations/999017_wan_2_7_video_per_second.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, provider_cost_usd
        FROM model_pricing WHERE model_identifier LIKE 'wan-%'
      EXCEPT SELECT * FROM wan_before)
     UNION ALL
     (SELECT * FROM wan_before
      EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, provider_cost_usd
        FROM model_pricing WHERE model_identifier LIKE 'wan-%')
   ) AS changed), '0');
SELECT pg_temp.assert_eq('an administrator''s edit of a new row survives a rerun', pg_temp.price_row('wan-2.7-i2v:7s:720p'), '999/true/<null>/proof-category');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
