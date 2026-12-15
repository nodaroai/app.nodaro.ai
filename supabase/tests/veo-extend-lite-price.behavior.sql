-- ============================================================================
-- Behavioral proof: migration 953 moves VEO Extend onto its Lite tier's price.
-- It sets `veo-extend` to 75 credits through seed_model_price and deletes the
-- retired Quality tier's row, `veo-extend:quality`. It leaves the row's
-- switch (`is_enabled`) as it is: migration 952 turned it off, and it is
-- turned on at /admin/models once a live run on the Lite tier has passed.
--
-- WHY THIS PROOF EXISTS AT ALL. On every database CI builds, the row already
-- holds the chain's last price, so applying the chain proves only that the
-- statements run. What has to be true is what they do to a deployment as it
-- stands: a row at the old price and switched off ends at 75 and still off;
-- a row an admin had switched on ends at 75 and still on; a row an admin
-- locked keeps its price (seed_model_price's rule, by design) and its switch;
-- a deployment that lacks the row gets it at 75, switched off, as every
-- database that ran the chain has it; the Quality row is gone; the rows
-- beside it are not touched; and a second run changes nothing.
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. It sets the rows up, then runs the migration FILE again (`\ir`),
-- so it proves the statements the migration ships, never a copy of them.
-- Each case sets every column it reads before the run, so no case leans on
-- the state the one before it left.
--
-- A DELIBERATE TRIPWIRE: it pins VEO Extend's price, so a later reprice of the
-- row updates this proof in the same change.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/veo-extend-lite-price.behavior.sql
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

-- One row as `price/is_enabled/admin_locked`; NULL when the row is missing.
-- (The parameter is not `id`: in a SQL function a column of that name, the table's uuid key, wins.)
CREATE FUNCTION pg_temp.price_row(row_id text) RETURNS text
LANGUAGE sql AS $$
  SELECT credit_cost || '/' || coalesce(is_enabled::text, '<null>') || '/' || coalesce(admin_locked::text, '<null>')
    FROM model_pricing WHERE model_identifier = row_id
$$;

-- ---------------------------------------------------------------------------
-- 1. The chain leaves VEO Extend on its Lite price, switched off (952), with
--    no Quality row.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('after the chain, veo-extend is at 75 and off', pg_temp.price_row('veo-extend'), '75/false/false');
SELECT pg_temp.assert_eq('after the chain, veo-extend:quality is gone',
  (SELECT count(*)::text FROM model_pricing WHERE model_identifier = 'veo-extend:quality'), '0');

-- ---------------------------------------------------------------------------
-- 2. A row at the old price and switched off (as migration 952 left it) ends
--    at 75 and still off; the Quality row, put back at its old price, is
--    deleted; a row beside them (VEO 3.1 Lite generation) is not touched.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 190, is_enabled = false, admin_locked = false WHERE model_identifier = 'veo-extend';
INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled) VALUES ('veo-extend:quality', 790, false)
  ON CONFLICT (model_identifier) DO UPDATE SET credit_cost = 790, is_enabled = false;
UPDATE model_pricing SET credit_cost = 190, is_enabled = false, admin_locked = false WHERE model_identifier = 'veo3_lite';

\ir ../migrations/953_veo_extend_lite.sql

SELECT pg_temp.assert_eq('a row at 190 and switched off ends at 75 and still off', pg_temp.price_row('veo-extend'), '75/false/false');
SELECT pg_temp.assert_eq('the retired Quality row is deleted',
  (SELECT count(*)::text FROM model_pricing WHERE model_identifier = 'veo-extend:quality'), '0');
SELECT pg_temp.assert_eq('VEO 3.1 Lite generation, a row beside it, is not touched', pg_temp.price_row('veo3_lite'), '190/false/false');
UPDATE model_pricing SET credit_cost = 75, is_enabled = true WHERE model_identifier = 'veo3_lite';

-- ---------------------------------------------------------------------------
-- 3. A row an admin switched on (after 952) at the old price ends at 75 and
--    keeps its switch: the migration never decides it.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 190, is_enabled = true, admin_locked = false WHERE model_identifier = 'veo-extend';

\ir ../migrations/953_veo_extend_lite.sql

SELECT pg_temp.assert_eq('a row at 190 and switched on ends at 75 and still on', pg_temp.price_row('veo-extend'), '75/true/false');

-- ---------------------------------------------------------------------------
-- 4. A deployment that lacks the row gets it, at 75 and switched off: the
--    state every database that ran the chain has (059 seeds it, 952 switched
--    it off), never the column's default (on).
-- ---------------------------------------------------------------------------
DELETE FROM model_pricing WHERE model_identifier = 'veo-extend';

\ir ../migrations/953_veo_extend_lite.sql

SELECT pg_temp.assert_eq('a missing row is created at 75 and off', pg_temp.price_row('veo-extend'), '75/false/false');
SELECT pg_temp.assert_eq('the created row is a video row',
  (SELECT category FROM model_pricing WHERE model_identifier = 'veo-extend'), 'video');

-- ---------------------------------------------------------------------------
-- 5. A row an admin locked at 190 keeps its price: seed_model_price leaves a
--    locked row alone, the intended rule (an admin's price is the admin's to
--    change back). Its switch stays as it was, off or on.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 190, is_enabled = false, admin_locked = true WHERE model_identifier = 'veo-extend';

\ir ../migrations/953_veo_extend_lite.sql

SELECT pg_temp.assert_eq('an admin-locked, switched-off row keeps its price by seed_model_price''s intended rule, and stays off',
  pg_temp.price_row('veo-extend'), '190/false/true');

UPDATE model_pricing SET credit_cost = 190, is_enabled = true, admin_locked = true WHERE model_identifier = 'veo-extend';

\ir ../migrations/953_veo_extend_lite.sql

SELECT pg_temp.assert_eq('an admin-locked, switched-on row keeps its price and stays on',
  pg_temp.price_row('veo-extend'), '190/true/true');

-- ---------------------------------------------------------------------------
-- 6. A second run changes nothing: no row added, dropped or rewritten (a row
--    written again, even to the same values, gets a new ctid) — what CI's
--    re-apply of the newest migration exercises on a pristine chain. Set up as
--    the chain leaves it: at 75, off, unlocked.
-- ---------------------------------------------------------------------------
UPDATE model_pricing SET credit_cost = 75, is_enabled = false, admin_locked = false WHERE model_identifier = 'veo-extend';

\ir ../migrations/953_veo_extend_lite.sql

CREATE TEMP TABLE prices_before ON COMMIT DROP AS
SELECT ctid::text AS row_at, model_identifier, credit_cost, is_enabled, admin_locked, tier_restriction, category, updated_at
  FROM model_pricing;

\ir ../migrations/953_veo_extend_lite.sql

SELECT pg_temp.assert_eq('a second run adds, drops, changes and rewrites nothing',
  (SELECT count(*)::text FROM (
     (SELECT ctid::text AS row_at, model_identifier, credit_cost, is_enabled, admin_locked, tier_restriction, category, updated_at
        FROM model_pricing
      EXCEPT SELECT * FROM prices_before)
     UNION ALL
     (SELECT * FROM prices_before
      EXCEPT SELECT ctid::text AS row_at, model_identifier, credit_cost, is_enabled, admin_locked, tier_restriction, category, updated_at
        FROM model_pricing)
   ) AS changed), '0');
SELECT pg_temp.assert_eq('after the second run, veo-extend is still at 75 and off', pg_temp.price_row('veo-extend'), '75/false/false');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
