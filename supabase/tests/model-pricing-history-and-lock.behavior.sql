-- ============================================================================
-- Behavioral proof: the price list's history, the admin lock, the seed and
-- the price list's version (migration 901).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own ids: model ids 'mph-probe-*', users ...-000000000981 up.
--
-- WHY THIS PROOF EXISTS. An admin's price must survive a release: a seed that
-- moved a locked row would silently overwrite a price the business chose. And
-- the history is the only record of who moved a price and how to turn it
-- back; a write that escaped it, or a non-admin who could read or write it,
-- would make it worthless. Each assertion below is one of those failures.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/model-pricing-history-and-lock.behavior.sql mig-test:/tmp/t.sql
--   docker exec mig-test psql -U postgres -v ON_ERROR_STOP=1 -q -f /tmp/t.sql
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

CREATE FUNCTION pg_temp.version() RETURNS bigint
LANGUAGE sql AS $$ SELECT version FROM public.model_pricing_version WHERE id = 1 $$;

-- Every row this proof writes has the same changed_at (one transaction), so the
-- last one is told by cmin, the order the transaction wrote them in. Not by ctid,
-- where a row sits on disk: when autovacuum runs during the proof, the next row
-- goes into space it freed on an earlier page, and an older change reads as the last.
CREATE FUNCTION pg_temp.last_change(p_id text) RETURNS public.model_pricing_changes
LANGUAGE sql AS $$
  SELECT c.* FROM public.model_pricing_changes AS c
   WHERE c.model_identifier = p_id
   ORDER BY c.changed_at DESC, c.cmin::text::bigint DESC
   LIMIT 1
$$;

CREATE FUNCTION pg_temp.changes(p_id text) RETURNS bigint
LANGUAGE sql AS $$ SELECT count(*) FROM public.model_pricing_changes WHERE model_identifier = p_id $$;

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000000981', 'mph-member@mph.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000982', 'mph-admin@mph.test', '{}', 'authenticated', 'authenticated');
UPDATE profiles SET role = 'admin' WHERE id = '00000000-0000-4000-8000-000000000982';

-- 0. The schema is there, and the version row exists.
SELECT pg_temp.assert_eq('model_pricing.admin_locked exists and defaults to false',
  (SELECT column_default FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'model_pricing' AND column_name = 'admin_locked'), 'false');
SELECT pg_temp.assert_eq('the version row exists', (SELECT count(*)::text FROM public.model_pricing_version), '1');
-- The lock starts with the first admin price change after the migration: a
-- price an admin saved before it is not locked by the migration.
SELECT pg_temp.assert_eq('no row starts locked',
  (SELECT count(*)::text FROM model_pricing WHERE admin_locked), '0');

-- 1. A plain insert (a migration's new id) is recorded as 'system', created, unlocked.
INSERT INTO model_pricing (model_identifier, credit_cost, is_enabled, category)
  VALUES ('mph-probe-a', 100, true, 'video'), ('mph-probe-b', 200, true, 'video')
  ON CONFLICT (model_identifier) DO NOTHING;
SELECT pg_temp.assert_eq('a plain insert is recorded as created by the system',
  (SELECT change_kind || '/' || source || '/' || new_credit_cost::text || '/' || new_admin_locked::text FROM pg_temp.last_change('mph-probe-a')),
  'created/system/100/false');

-- 2. The version moves on every statement that writes model_pricing.
CREATE TEMP TABLE seen (label text PRIMARY KEY, v bigint);
INSERT INTO seen VALUES ('before', pg_temp.version());
UPDATE model_pricing SET is_enabled = true WHERE model_identifier = 'mph-probe-b';
SELECT pg_temp.assert_eq('an UPDATE moves the version',
  (pg_temp.version() > (SELECT v FROM seen WHERE label = 'before'))::text, 'true');
INSERT INTO seen VALUES ('after update', pg_temp.version());
SELECT pg_temp.assert_eq('a write that changed nothing tracked is not history',
  pg_temp.changes('mph-probe-b')::text, '1');

-- 3. An admin's price change through the admin write: recorded with who and why, and locked.
SELECT pg_temp.assert_eq('the admin write answers the row after it',
  (SELECT (public.admin_write_model_pricing('update', 'mph-probe-a', NULL, '{"credit_cost": 120}'::jsonb, true,
     '00000000-0000-4000-8000-000000000982', 'admin', 'repriced', NULL) ->> 'credit_cost')), '120');
SELECT pg_temp.assert_eq('the admin write moved the version',
  (pg_temp.version() > (SELECT v FROM seen WHERE label = 'after update'))::text, 'true');
SELECT pg_temp.assert_eq('the change is recorded with its source, actor, reason, old and new price',
  (SELECT source || '/' || changed_by::text || '/' || reason || '/' || old_credit_cost::text || '>' || new_credit_cost::text
     FROM pg_temp.last_change('mph-probe-a')),
  'admin/00000000-0000-4000-8000-000000000982/repriced/100>120');
SELECT pg_temp.assert_eq('a price an admin changed is locked',
  (SELECT admin_locked::text FROM model_pricing WHERE model_identifier = 'mph-probe-a'), 'true');
SELECT pg_temp.assert_eq('the attribution does not leak to the next statement',
  coalesce(nullif(current_setting('nodaro.model_pricing_source', true), ''), '<none>'), '<none>');

-- 4. A switch (no price change) does not lock; saving the same price does not lock either.
SELECT public.admin_write_model_pricing('update', 'mph-probe-b', NULL, '{"is_enabled": false, "credit_cost": 200}'::jsonb, true,
  '00000000-0000-4000-8000-000000000982', 'admin', NULL, NULL);
SELECT pg_temp.assert_eq('a switch that keeps the price leaves the row unlocked',
  (SELECT admin_locked::text || '/' || is_enabled::text FROM model_pricing WHERE model_identifier = 'mph-probe-b'), 'false/false');

-- 5. The seed: moves an unlocked row, leaves a locked one alone, and says which.
SELECT pg_temp.assert_eq('seed_model_price moves an unlocked row',
  public.seed_model_price('mph-probe-b', 250)::text, 'true');
SELECT pg_temp.assert_eq('the unlocked row took the seeded price',
  (SELECT credit_cost::text FROM model_pricing WHERE model_identifier = 'mph-probe-b'), '250');
SELECT pg_temp.assert_eq('the seed is recorded as a seed, with no actor',
  (SELECT source || '/' || coalesce(changed_by::text, '-') || '/' || new_credit_cost::text FROM pg_temp.last_change('mph-probe-b')),
  'seed/-/250');
SELECT pg_temp.assert_eq('seed_model_price leaves a locked row alone',
  public.seed_model_price('mph-probe-a', 999)::text, 'false');
SELECT pg_temp.assert_eq('the locked row keeps the admin price',
  (SELECT credit_cost::text FROM model_pricing WHERE model_identifier = 'mph-probe-a'), '120');
SELECT pg_temp.assert_eq('a seed of an id with no row creates nothing',
  public.seed_model_price('mph-probe-absent', 5)::text || '/' ||
  (SELECT count(*)::text FROM model_pricing WHERE model_identifier = 'mph-probe-absent'), 'false/0');
DO $$ BEGIN
  PERFORM public.seed_model_price('mph-probe-b', -1);
  RAISE EXCEPTION 'ASSERT FAIL: a negative seed was accepted';
EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok  a negative seed is refused';
END $$;
-- 5b. The guarded seed moves a row only from the price it names (a price set by hand stays).
-- (Each write and the read of its result are separate statements: a statement reads the table as it
-- was when it began, not as a function it calls leaves it.)
SELECT pg_temp.assert_eq('a guarded seed leaves a row whose price is not the one it names',
  public.seed_model_price('mph-probe-b', 260, 249)::text, 'false');
SELECT pg_temp.assert_eq('the row the guarded seed left keeps its price',
  (SELECT credit_cost::text FROM model_pricing WHERE model_identifier = 'mph-probe-b'), '250');
SELECT pg_temp.assert_eq('a guarded seed moves a row whose price is the one it names',
  public.seed_model_price('mph-probe-b', 260, 250)::text, 'true');
SELECT pg_temp.assert_eq('the row the guarded seed moved holds the seeded price',
  (SELECT credit_cost::text FROM model_pricing WHERE model_identifier = 'mph-probe-b'), '260');
SELECT pg_temp.assert_eq('a guarded seed still leaves a locked row alone',
  public.seed_model_price('mph-probe-a', 999, 120)::text, 'false');
SELECT public.seed_model_price('mph-probe-b', 250);

-- 6. A revert (of the seed above) is recorded naming the change it reverts.
CREATE TEMP TABLE reverted AS SELECT id FROM pg_temp.last_change('mph-probe-b');
SELECT public.admin_write_model_pricing('upsert', 'mph-probe-b', NULL, '{"credit_cost": 200, "is_enabled": false, "tier_restriction": null, "category": "video"}'::jsonb, true,
  '00000000-0000-4000-8000-000000000982', 'revert', 'back', (SELECT id FROM reverted));
SELECT pg_temp.assert_eq('the revert is recorded as a revert of that change, and locks the price it set',
  (SELECT source || '/' || (reverts = (SELECT id FROM reverted))::text || '/' || new_credit_cost::text || '/' || new_admin_locked::text
     FROM pg_temp.last_change('mph-probe-b')),
  'revert/true/200/true');

-- 7. Only the explicit unlock clears the lock.
SELECT public.admin_write_model_pricing('update', 'mph-probe-a', NULL, '{"admin_locked": false, "credit_cost": 100}'::jsonb, false,
  '00000000-0000-4000-8000-000000000982', 'unlock', NULL, NULL);
SELECT pg_temp.assert_eq('the unlock clears the lock and returns the seeded price',
  (SELECT admin_locked::text || '/' || credit_cost::text FROM model_pricing WHERE model_identifier = 'mph-probe-a'), 'false/100');
SELECT pg_temp.assert_eq('the unlock is recorded',
  (SELECT source || '/' || old_admin_locked::text || '>' || new_admin_locked::text FROM pg_temp.last_change('mph-probe-a')), 'unlock/true>false');

-- 7b. An upsert of an id with no row creates it (the UPDATE it starts with matched none), locked
--     for the price it set; an upsert of a row that exists updates it in place.
SELECT pg_temp.assert_eq('an upsert creates a missing row, locked for the price it set',
  (SELECT (public.admin_write_model_pricing('upsert', 'mph-probe-c', NULL, '{"credit_cost": 30, "category": "image"}'::jsonb, true,
     '00000000-0000-4000-8000-000000000982', 'admin', NULL, NULL) ->> 'admin_locked')), 'true');
SELECT pg_temp.assert_eq('the created row is recorded as created by the admin',
  (SELECT change_kind || '/' || source FROM pg_temp.last_change('mph-probe-c')), 'created/admin');
SELECT pg_temp.assert_eq('an upsert of a row that exists updates it',
  (SELECT (public.admin_write_model_pricing('upsert', 'mph-probe-c', NULL, '{"credit_cost": 35}'::jsonb, true,
     '00000000-0000-4000-8000-000000000982', 'admin', NULL, NULL) ->> 'credit_cost')), '35');
SELECT pg_temp.assert_eq('an upsert of a row that exists creates no second row',
  (SELECT count(*)::text FROM model_pricing WHERE model_identifier = 'mph-probe-c'), '1');

-- 7c. An undo of an update sends only what that change moved: a switch and a plan limit set since stay.
SELECT public.admin_write_model_pricing('update', 'mph-probe-c', NULL, '{"is_enabled": false, "tier_restriction": "pro"}'::jsonb, false,
  '00000000-0000-4000-8000-000000000982', 'admin', NULL, NULL);
SELECT pg_temp.assert_eq('an undo whose column still holds what the change left puts it back, and keeps nothing',
  (SELECT (public.admin_write_model_pricing('update', 'mph-probe-c', NULL, '{"credit_cost": 30}'::jsonb, true,
     '00000000-0000-4000-8000-000000000982', 'revert', NULL, NULL, '{"credit_cost": 35}'::jsonb) -> '_kept')::text), '[]');
SELECT pg_temp.assert_eq('the undone price is back, and the switch and plan limit set since stay',
  (SELECT credit_cost::text || '/' || is_enabled::text || '/' || tier_restriction FROM model_pricing WHERE model_identifier = 'mph-probe-c'),
  '30/false/pro');

-- 7d. An undo of a column changed again since leaves it, and says which; the others go back.
SELECT pg_temp.assert_eq('an undo keeps a column that no longer holds what the change left, and names it',
  (SELECT (public.admin_write_model_pricing('update', 'mph-probe-c', NULL, '{"credit_cost": 25, "is_enabled": true}'::jsonb, true,
     '00000000-0000-4000-8000-000000000982', 'revert', NULL, NULL, '{"credit_cost": 99, "is_enabled": false}'::jsonb) -> '_kept')::text), '["credit_cost"]');
SELECT pg_temp.assert_eq('the column changed since stays, the one that still matched went back',
  (SELECT credit_cost::text || '/' || is_enabled::text FROM model_pricing WHERE model_identifier = 'mph-probe-c'), '30/true');
SELECT pg_temp.assert_eq('a write without expected values answers the row alone',
  (SELECT (public.admin_write_model_pricing('update', 'mph-probe-c', NULL, '{"is_enabled": false}'::jsonb, false,
     '00000000-0000-4000-8000-000000000982', 'admin', NULL, NULL) ? '_kept')::text), 'false');

-- 7e. Two admins undo the same price change: the first puts the price back; the second finds it
--     changed since (by the first), keeps it, and writes nothing.
SELECT public.admin_write_model_pricing('update', 'mph-probe-c', NULL, '{"credit_cost": 44}'::jsonb, true,
  '00000000-0000-4000-8000-000000000982', 'admin', NULL, NULL);
CREATE TEMP TABLE c_changes AS SELECT pg_temp.changes('mph-probe-c') AS n;
SELECT pg_temp.assert_eq('the first undo of the change puts the price back',
  (SELECT (public.admin_write_model_pricing('update', 'mph-probe-c', NULL, '{"credit_cost": 30}'::jsonb, true,
     '00000000-0000-4000-8000-000000000982', 'revert', NULL, NULL, '{"credit_cost": 44}'::jsonb) -> '_kept')::text), '[]');
SELECT pg_temp.assert_eq('the second undo of the same change keeps the price, and names it',
  (SELECT (public.admin_write_model_pricing('update', 'mph-probe-c', NULL, '{"credit_cost": 30}'::jsonb, true,
     '00000000-0000-4000-8000-000000000982', 'revert', NULL, NULL, '{"credit_cost": 44}'::jsonb) -> '_kept')::text), '["credit_cost"]');
SELECT pg_temp.assert_eq('an undo that keeps every column writes nothing: one change recorded, by the first',
  (SELECT (pg_temp.changes('mph-probe-c') - (SELECT n FROM c_changes))::text || '/' || credit_cost::text
     FROM model_pricing WHERE model_identifier = 'mph-probe-c'), '1/30');

-- 7f. An insert creates a missing row, and never touches one that exists.
SELECT pg_temp.assert_eq('an insert of a row that exists answers nothing',
  coalesce((SELECT public.admin_write_model_pricing('insert', 'mph-probe-c', NULL, '{"credit_cost": 999}'::jsonb, true,
     '00000000-0000-4000-8000-000000000982', 'revert', NULL, NULL))::text, '<null>'), '<null>');
SELECT pg_temp.assert_eq('the row an insert found is as it was',
  (SELECT credit_cost::text FROM model_pricing WHERE model_identifier = 'mph-probe-c'), '30');
SELECT pg_temp.assert_eq('an insert of a missing row creates it',
  (SELECT (public.admin_write_model_pricing('insert', 'mph-probe-d', NULL, '{"credit_cost": 12, "category": "image"}'::jsonb, true,
     '00000000-0000-4000-8000-000000000982', 'revert', NULL, NULL) ->> 'credit_cost')), '12');

-- 7g. The words a seed says of a row it skipped.
SELECT pg_temp.assert_eq('a skipped locked row is named with the price it kept and why',
  public.model_pricing_seed_skip_note('mph-probe-a', 120, true, NULL), 'seed_model_price: mph-probe-a skipped, kept at 120 credits (an admin locked it)');
SELECT pg_temp.assert_eq('a row not at the price a guarded seed names is named with that price',
  public.model_pricing_seed_skip_note('mph-probe-b', 250, false, 249), 'seed_model_price: mph-probe-b skipped, kept at 250 credits (not at 249)');

-- 8. A delete is recorded with the row it removed (its category too, so a revert can put it back).
SELECT public.admin_write_model_pricing('delete', NULL,
  (SELECT id FROM model_pricing WHERE model_identifier = 'mph-probe-b'), NULL, false,
  '00000000-0000-4000-8000-000000000982', 'admin', NULL, NULL);
SELECT pg_temp.assert_eq('a delete is recorded with the old row and its category',
  (SELECT change_kind || '/' || old_credit_cost::text || '/' || category FROM pg_temp.last_change('mph-probe-b')), 'deleted/200/video');

-- 9. An unknown op or source is refused; nothing is written.
DO $$ BEGIN
  PERFORM public.admin_write_model_pricing('update', 'mph-probe-a', NULL, '{}'::jsonb, false, NULL, 'seed', NULL, NULL);
  RAISE EXCEPTION 'ASSERT FAIL: the admin write accepted the source seed';
EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE 'ok  the admin write refuses a source that is not an admin action';
END $$;

-- 10. Who may read and write. An admin reads the history; a member reads none; nobody but the
--     service writes it, or calls the write and seed functions.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000982","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-000000000982';
SELECT pg_temp.assert_eq('an admin reads the price list history',
  (SELECT (count(*) > 0)::text FROM public.model_pricing_changes WHERE model_identifier LIKE 'mph-probe-%'), 'true');
DO $$ BEGIN
  INSERT INTO public.model_pricing_changes (model_identifier, change_kind, source) VALUES ('mph-probe-a', 'updated', 'admin');
  RAISE EXCEPTION 'ASSERT FAIL: an admin wrote the price list history directly';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  an admin cannot write the history directly';
END $$;
DO $$ BEGIN
  PERFORM public.admin_write_model_pricing('update', 'mph-probe-a', NULL, '{"credit_cost": 1}'::jsonb, true, NULL, 'admin', NULL, NULL);
  RAISE EXCEPTION 'ASSERT FAIL: a signed-in user called the admin write';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  a signed-in user cannot call the admin write';
END $$;
DO $$ BEGIN
  PERFORM public.seed_model_price('mph-probe-a', 1);
  RAISE EXCEPTION 'ASSERT FAIL: a signed-in user called the seed';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  a signed-in user cannot call the seed';
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000981","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-000000000981';
SELECT pg_temp.assert_eq('a signed-in non-admin reads no history',
  (SELECT count(*)::text FROM public.model_pricing_changes), '0');
RESET ROLE;

-- The service reads the history and never writes it; its writes of the price list are still recorded.
SET LOCAL ROLE service_role;
SELECT pg_temp.assert_eq('the service reads the history',
  (SELECT (count(*) > 0)::text FROM public.model_pricing_changes WHERE model_identifier LIKE 'mph-probe-%'), 'true');
SELECT public.admin_write_model_pricing('update', 'mph-probe-a', NULL, '{"credit_cost": 101}'::jsonb, true,
  '00000000-0000-4000-8000-000000000982', 'admin', 'as the service', NULL);
SELECT pg_temp.assert_eq('a write the service makes is recorded by the trigger',
  (SELECT source || '/' || reason || '/' || new_credit_cost::text FROM pg_temp.last_change('mph-probe-a')), 'admin/as the service/101');
DO $$ BEGIN
  INSERT INTO public.model_pricing_changes (model_identifier, change_kind, source) VALUES ('mph-probe-a', 'updated', 'admin');
  RAISE EXCEPTION 'ASSERT FAIL: the service wrote the history directly';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  the service cannot insert into the history';
END $$;
DO $$ BEGIN
  UPDATE public.model_pricing_changes SET reason = 'rewritten' WHERE model_identifier = 'mph-probe-a';
  RAISE EXCEPTION 'ASSERT FAIL: the service rewrote the history';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  the service cannot update the history';
END $$;
DO $$ BEGIN
  DELETE FROM public.model_pricing_changes WHERE model_identifier = 'mph-probe-a';
  RAISE EXCEPTION 'ASSERT FAIL: the service deleted history';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  the service cannot delete from the history';
END $$;
DO $$ BEGIN
  TRUNCATE public.model_pricing_changes;
  RAISE EXCEPTION 'ASSERT FAIL: the service emptied the history';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  the service cannot empty the history';
END $$;
RESET ROLE;

SELECT pg_temp.assert_eq('the version table is not readable by a signed-in user',
  (SELECT has_table_privilege('authenticated', 'public.model_pricing_version', 'SELECT')::text), 'false');
SELECT pg_temp.assert_eq('the service reads the version',
  (SELECT has_table_privilege('service_role', 'public.model_pricing_version', 'SELECT')::text), 'true');
SELECT pg_temp.assert_eq('the service calls the admin write',
  (SELECT has_function_privilege('service_role',
     'public.admin_write_model_pricing(text, text, uuid, jsonb, boolean, uuid, text, text, uuid, jsonb)', 'EXECUTE')::text), 'true');
SELECT pg_temp.assert_eq('no app role holds any right on the history but reading it',
  (SELECT string_agg(r || ':' || p || '=' || has_table_privilege(r, 'public.model_pricing_changes', p)::text, ',' ORDER BY r, p)
     FROM unnest(ARRAY['authenticated', 'service_role']) AS r, unnest(ARRAY['INSERT', 'REFERENCES', 'SELECT', 'TRIGGER', 'TRUNCATE', 'UPDATE', 'DELETE']) AS p),
  'authenticated:DELETE=false,authenticated:INSERT=false,authenticated:REFERENCES=false,authenticated:SELECT=true,authenticated:TRIGGER=false,authenticated:TRUNCATE=false,authenticated:UPDATE=false,'
  || 'service_role:DELETE=false,service_role:INSERT=false,service_role:REFERENCES=false,service_role:SELECT=true,service_role:TRIGGER=false,service_role:TRUNCATE=false,service_role:UPDATE=false');
SELECT pg_temp.assert_eq('the service calls what the admin write calls with its rights',
  (SELECT has_function_privilege('service_role', 'public.model_pricing_clear_attribution()', 'EXECUTE')::text), 'true');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;

ROLLBACK;
