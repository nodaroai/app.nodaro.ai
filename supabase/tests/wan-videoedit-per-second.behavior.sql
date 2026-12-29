-- ============================================================================
-- Behavioral proof: migration 999115 prices Wan 2.7 VideoEdit per second of the
-- clip it delivers (`wan-videoedit:<N>s:<720p|1080p>`, N = 2-10, 40 and 60
-- credits a second), and moves the bare id to the price of 5 s at 1080p (300).
-- Each new row takes its admin switches (`is_enabled`, `tier_restriction`,
-- `category`) from the row that priced the same run before it: the bare id up to
-- 8 s at 720p and up to 5 s at 1080p, the size's per-4s row past them.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds, the earlier rows
-- hold the defaults, so applying the chain proves only that the statements run.
-- What has to be true is that a plan limit or a switch-off an administrator set
-- on an earlier row reaches every new row that prices the same run, and no
-- other; that a missing earlier row gives the defaults instead of failing; that
-- the prices are literals whatever the earlier rows hold; that a bare row an
-- administrator priced is left at that price; and that a second run changes
-- nothing.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the earlier rows' switches, deletes the rows 999115 added,
-- and runs the migration FILE again (`\ir`), so it proves the statements the
-- migration ships, never a copy of them.
--
-- A DELIBERATE TRIPWIRE: it pins the family's prices, so a later reprice of any
-- of these rows updates this proof in the same change.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/wan-videoedit-per-second.behavior.sql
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

-- Every row 999115 adds: its id, its price, and the row that priced the same run before it.
CREATE TEMP TABLE edit_new ON COMMIT DROP AS
SELECT 'wan-videoedit:' || n || 's:' || res AS id, n * per_second AS price,
       CASE WHEN n <= flat_until THEN 'wan-videoedit' ELSE 'wan-videoedit:' || res || ':per-4s' END AS earlier
  FROM generate_series(2, 10) AS n
 CROSS JOIN (VALUES ('720p', 40, 8), ('1080p', 60, 5)) AS r(res, per_second, flat_until);

-- The new rows that follow one earlier row: how many are there, how many hold
-- their price, and the switches they hold (each distinct set once).
CREATE FUNCTION pg_temp.new_rows(earlier_id text) RETURNS text
LANGUAGE sql AS $$
  SELECT count(*) || ' there, ' || count(*) FILTER (WHERE p.credit_cost = w.price) || ' at price: '
      || coalesce(string_agg(DISTINCT coalesce(p.is_enabled::text, '<null>') || '/' || coalesce(p.tier_restriction, '<null>') || '/' || coalesce(p.category, '<null>'), ' '), 'none')
    FROM model_pricing p JOIN edit_new w ON w.id = p.model_identifier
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
--    the row it follows.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('the chain prices the short edits per second', pg_temp.new_rows('wan-videoedit'), '11 there, 11 at price: true/<null>/video-to-video');
SELECT pg_temp.assert_eq('the chain prices the long 720p edits per second', pg_temp.new_rows('wan-videoedit:720p:per-4s'), '2 there, 2 at price: true/<null>/video-to-video');
SELECT pg_temp.assert_eq('the chain prices the long 1080p edits per second', pg_temp.new_rows('wan-videoedit:1080p:per-4s'), '5 there, 5 at price: true/<null>/video-to-video');
SELECT pg_temp.assert_eq('the family has no other row on a longer id than the two four-second ones, at the price of four seconds',
  (SELECT string_agg(p.model_identifier || '=' || p.credit_cost, ' ' ORDER BY p.model_identifier)
     FROM model_pricing p LEFT JOIN edit_new w ON w.id = p.model_identifier
    WHERE p.model_identifier LIKE 'wan-videoedit:%' AND w.id IS NULL), 'wan-videoedit:1080p:per-4s=240 wan-videoedit:720p:per-4s=160');
SELECT pg_temp.assert_eq('the bare id is at the price of 5 s at 1080p',
  (SELECT string_agg(model_identifier || '=' || credit_cost, ' ' ORDER BY model_identifier) FROM model_pricing
    WHERE model_identifier IN ('wan-videoedit', 'wan-videoedit:5s:1080p')), 'wan-videoedit=300 wan-videoedit:5s:1080p=300');

-- ---------------------------------------------------------------------------
-- 1. A deployment whose administrator set switches on the earlier rows, with the
--    bare id at the price it had before. The rows 999115 added are removed, then
--    the migration runs again.
--      wan-videoedit               switched off, recategorised
--      wan-videoedit:720p:per-4s   limited to the pro plan
--      wan-videoedit:1080p:per-4s  limited to the basic plan, its is_enabled
--                                  NULL (copied as it is, not defaulted)
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 320, is_enabled = false, category = 'proof-category' WHERE model_identifier = 'wan-videoedit';
UPDATE model_pricing SET tier_restriction = 'pro'                                           WHERE model_identifier = 'wan-videoedit:720p:per-4s';
UPDATE model_pricing SET is_enabled = NULL, tier_restriction = 'basic'                      WHERE model_identifier = 'wan-videoedit:1080p:per-4s';
DELETE FROM model_pricing p USING edit_new w WHERE w.id = p.model_identifier;

SELECT pg_temp.assert_eq('no new row is left before the rerun',
  (SELECT count(*)::text FROM model_pricing p JOIN edit_new w ON w.id = p.model_identifier), '0');

\ir ../migrations/999115_wan_videoedit_per_second.sql

SELECT pg_temp.assert_eq('a switched-off bare id leaves every edit it priced off, at price', pg_temp.new_rows('wan-videoedit'), '11 there, 11 at price: false/<null>/proof-category');
SELECT pg_temp.assert_eq('a 720p row limited to a plan limits the edits it priced, and no other', pg_temp.new_rows('wan-videoedit:720p:per-4s'), '2 there, 2 at price: true/pro/video-to-video');
SELECT pg_temp.assert_eq('the long 1080p edits copy their row''s switches as they are', pg_temp.new_rows('wan-videoedit:1080p:per-4s'), '5 there, 5 at price: <null>/basic/video-to-video');
SELECT pg_temp.assert_eq('the repriced bare id is still off', pg_temp.price_row('wan-videoedit'), '300/false/<null>/proof-category');
SELECT pg_temp.assert_eq('the 720p four-second row is not touched', pg_temp.price_row('wan-videoedit:720p:per-4s'), '160/true/pro/video-to-video');
SELECT pg_temp.assert_eq('the 1080p four-second row is not touched', pg_temp.price_row('wan-videoedit:1080p:per-4s'), '240/<null>/basic/video-to-video');

-- ---------------------------------------------------------------------------
-- 2. A deployment that lacks the earlier rows: the rows that would follow them
--    get the defaults a row-less id prices with, and the missing rows stay
--    missing.
-- ---------------------------------------------------------------------------
DELETE FROM model_pricing WHERE model_identifier IN ('wan-videoedit', 'wan-videoedit:1080p:per-4s');
DELETE FROM model_pricing p USING edit_new w WHERE w.id = p.model_identifier;

\ir ../migrations/999115_wan_videoedit_per_second.sql

SELECT pg_temp.assert_eq('a missing bare id gives its rows the defaults', pg_temp.new_rows('wan-videoedit'), '11 there, 11 at price: true/<null>/video');
SELECT pg_temp.assert_eq('a missing 1080p row gives its rows the defaults', pg_temp.new_rows('wan-videoedit:1080p:per-4s'), '5 there, 5 at price: true/<null>/video');
SELECT pg_temp.assert_eq('the rows that follow the 720p row still do', pg_temp.new_rows('wan-videoedit:720p:per-4s'), '2 there, 2 at price: true/pro/video-to-video');
SELECT pg_temp.assert_eq('a missing earlier row is not seeded again',
  (SELECT count(*)::text FROM model_pricing WHERE model_identifier IN ('wan-videoedit', 'wan-videoedit:1080p:per-4s')), '0');

-- ---------------------------------------------------------------------------
-- 3. A price an administrator set stays: the bare id they locked is not
--    repriced, and a second run changes nothing, their later edit of a new row
--    included (ON CONFLICT DO NOTHING).
-- ---------------------------------------------------------------------------
INSERT INTO model_pricing (model_identifier, credit_cost, category, admin_locked) VALUES ('wan-videoedit', 275, 'video-to-video', true);
UPDATE model_pricing SET credit_cost = 999, is_enabled = true WHERE model_identifier = 'wan-videoedit:7s:720p';
CREATE TEMP TABLE edit_before ON COMMIT DROP AS
SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, provider_cost_usd
  FROM model_pricing WHERE model_identifier LIKE 'wan-%';

\ir ../migrations/999115_wan_videoedit_per_second.sql

SELECT pg_temp.assert_eq('a second run adds, drops and changes nothing',
  (SELECT count(*)::text FROM (
     (SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, provider_cost_usd
        FROM model_pricing WHERE model_identifier LIKE 'wan-%'
      EXCEPT SELECT * FROM edit_before)
     UNION ALL
     (SELECT * FROM edit_before
      EXCEPT SELECT model_identifier, credit_cost, is_enabled, tier_restriction, category, provider_cost_usd
        FROM model_pricing WHERE model_identifier LIKE 'wan-%')
   ) AS changed), '0');
SELECT pg_temp.assert_eq('a bare id an administrator priced keeps that price',
  (SELECT credit_cost::text FROM model_pricing WHERE model_identifier = 'wan-videoedit'), '275');
SELECT pg_temp.assert_eq('an administrator''s edit of a new row survives a rerun', pg_temp.price_row('wan-videoedit:7s:720p'), '999/true/<null>/video');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
