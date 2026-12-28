-- ============================================================================
-- Behavioral proof: migration 999010 prices Wan 2.6, Wan 2.6 Flash and Wan 2.2
-- Turbo by length, resolution and (Flash) audio: 28 new rows, and three bare
-- ids moved through seed_model_price.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds, every row is on
-- and unrestricted, so applying the chain proves only that the statements run.
-- What has to be true is what they do to a deployment an administrator has
-- touched: a run that was priced on a row switched off or limited to a plan is
-- still off or limited on its new row, a row already priced by hand and a
-- locked row keep their price, an earlier row the deployment lacks gives the
-- defaults and stays missing, and a second run changes nothing.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the rows up, then runs the migration FILE again (`\ir`),
-- so it proves the statements the migration ships, never a copy of them.
--
-- A DELIBERATE TRIPWIRE: it pins these rows' prices, so a later reprice of
-- them updates this proof in the same change.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/wan-2-6-and-turbo-prices.behavior.sql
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

-- One row as `price/is_enabled/tier_restriction/category`; NULL when the row is missing.
-- (The parameter is not `id`: in a SQL function a column of that name, the table's uuid key, wins.)
CREATE FUNCTION pg_temp.price_row(row_id text) RETURNS text
LANGUAGE sql AS $$
  SELECT credit_cost || '/' || coalesce(is_enabled::text, '<null>') || '/' || coalesce(tier_restriction, '<null>') || '/' || coalesce(category, '<null>')
    FROM model_pricing WHERE model_identifier = row_id
$$;

-- The new rows, each with its price and the row that priced the same run before.
CREATE TEMP TABLE new_row ON COMMIT DROP AS
SELECT * FROM (VALUES
  ('wan-i2v:5s:720p', 180, 'wan-i2v:5s'), ('wan-i2v:10s:720p', 350, 'wan-i2v:10s'),
  ('wan-i2v:15s:720p', 530, 'wan-i2v:15s'), ('wan-i2v:5s:1080p', 270, 'wan-i2v:5s'),
  ('wan-i2v:10s:1080p', 530, 'wan-i2v:10s'), ('wan-i2v:15s:1080p', 790, 'wan-i2v:15s'),
  ('wan-t2v:5s:720p', 180, 'wan-t2v'), ('wan-t2v:10s:720p', 350, 'wan-t2v'),
  ('wan-t2v:15s:720p', 530, 'wan-t2v'), ('wan-t2v:5s:1080p', 270, 'wan-t2v'),
  ('wan-t2v:10s:1080p', 530, 'wan-t2v'), ('wan-t2v:15s:1080p', 790, 'wan-t2v'),
  ('wan:5s:720p', 180, 'wan'), ('wan:10s:720p', 350, 'wan'),
  ('wan:5s:1080p', 270, 'wan'), ('wan:10s:1080p', 530, 'wan'),
  ('wan-flash:5s:720p', 50, 'wan-flash'), ('wan-flash:10s:720p', 100, 'wan-flash'),
  ('wan-flash:5s:1080p', 80, 'wan-flash'), ('wan-flash:10s:1080p', 150, 'wan-flash'),
  ('wan-flash:5s:720p:audio', 100, 'wan-flash'), ('wan-flash:10s:720p:audio', 200, 'wan-flash'),
  ('wan-flash:5s:1080p:audio', 150, 'wan-flash'), ('wan-flash:10s:1080p:audio', 300, 'wan-flash'),
  ('wan-turbo:5s:480p', 100, 'wan-turbo'), ('wan-turbo:5s:720p', 200, 'wan-turbo'),
  ('wan-turbo-t2v:5s:480p', 100, 'wan-turbo-t2v'), ('wan-turbo-t2v:5s:720p', 200, 'wan-turbo-t2v')
) AS t(id, price, earlier);

-- How many of the new rows that follow `earlier_id` are at their price with these switches and category.
CREATE FUNCTION pg_temp.rows_at(earlier_id text, switches text) RETURNS text
LANGUAGE sql AS $$
  SELECT count(*)::text FROM new_row r WHERE r.earlier = earlier_id AND pg_temp.price_row(r.id) = r.price || '/' || switches
$$;

-- ---------------------------------------------------------------------------
-- 1. The chain as CI applies it: every new row at its price, on, unrestricted
--    and a video row, and the ids they came from still priced.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('the chain seeds all 28 rows at their price, on and unrestricted',
  (SELECT count(*)::text FROM new_row r WHERE pg_temp.price_row(r.id) = r.price || '/true/<null>/video'), '28');
SELECT pg_temp.assert_eq('the ids that named no resolution are still priced',
  (SELECT string_agg(model_identifier || '=' || credit_cost, ' ' ORDER BY model_identifier COLLATE "C") FROM model_pricing
    WHERE model_identifier IN (SELECT earlier FROM new_row) OR model_identifier = 'wan-i2v'),
  'wan=270 wan-flash=80 wan-i2v=180 wan-i2v:10s=350 wan-i2v:15s=530 wan-i2v:5s=180 wan-t2v=270 wan-turbo=100 wan-turbo-t2v=200');

-- ---------------------------------------------------------------------------
-- 2. A deployment as it stands before the migration, touched by an
--    administrator: Wan 2.6 video to video switched off, 10 s from an image
--    limited to a plan, Wan 2.6 Flash's price locked, one new row already
--    priced by hand, and one earlier row missing.
-- ---------------------------------------------------------------------------
DELETE FROM model_pricing WHERE model_identifier IN (SELECT id FROM new_row);
UPDATE model_pricing SET credit_cost = 175, admin_locked = false WHERE model_identifier IN ('wan', 'wan-i2v');
UPDATE model_pricing SET credit_cost = 100, admin_locked = true WHERE model_identifier = 'wan-flash';
UPDATE model_pricing SET is_enabled = false WHERE model_identifier = 'wan';
UPDATE model_pricing SET tier_restriction = 'pro', category = 'proof-category' WHERE model_identifier = 'wan-i2v:10s';
UPDATE model_pricing SET category = NULL WHERE model_identifier = 'wan-i2v:5s';
DELETE FROM model_pricing WHERE model_identifier = 'wan-turbo-t2v';
INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category) VALUES ('wan-t2v:5s:720p', 999, false, 'video');

\ir ../migrations/999010_wan_2_6_and_turbo_reprice.sql

SELECT pg_temp.assert_eq('Wan 2.6 video to video, switched off, stays off on all four rows', pg_temp.rows_at('wan', 'false/<null>/video'), '4');
SELECT pg_temp.assert_eq('10 s from an image keeps its plan and category at both sizes', pg_temp.rows_at('wan-i2v:10s', 'true/pro/proof-category'), '2');
SELECT pg_temp.assert_eq('the lengths beside it are not limited, and an earlier row with no category gives a video row', pg_temp.rows_at('wan-i2v:5s', 'true/<null>/video'), '2');
SELECT pg_temp.assert_eq('a missing earlier row gives rows that are on and unrestricted', pg_temp.rows_at('wan-turbo-t2v', 'true/<null>/video'), '2');
SELECT pg_temp.assert_eq('and it stays missing', pg_temp.price_row('wan-turbo-t2v'), NULL);
SELECT pg_temp.assert_eq('a new row already priced by hand is left as it is', pg_temp.price_row('wan-t2v:5s:720p'), '999/false/<null>/video');
SELECT pg_temp.assert_eq('the bare ids move and keep their switch',
  pg_temp.price_row('wan') || ' ' || split_part(pg_temp.price_row('wan-i2v'), '/', 1), '270/false/<null>/video 180');
SELECT pg_temp.assert_eq('a locked price stays', split_part(pg_temp.price_row('wan-flash'), '/', 1), '100');

-- ---------------------------------------------------------------------------
-- 3. A second run changes nothing: no row added, dropped or rewritten (a row
--    written again, even to the same values, gets a new ctid).
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE prices_before ON COMMIT DROP AS SELECT p.ctid::text AS row_at, p.* FROM model_pricing AS p;

\ir ../migrations/999010_wan_2_6_and_turbo_reprice.sql

SELECT pg_temp.assert_eq('a second run adds, drops, changes and rewrites nothing',
  (SELECT count(*)::text FROM (
     (SELECT p.ctid::text AS row_at, p.* FROM model_pricing AS p EXCEPT SELECT * FROM prices_before)
     UNION ALL
     (SELECT * FROM prices_before EXCEPT SELECT p.ctid::text AS row_at, p.* FROM model_pricing AS p)
   ) AS changed), '0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
