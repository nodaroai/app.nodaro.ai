-- ============================================================================
-- Behavioral proof: the database side of HIDE_PROVIDER_DETAILS (migration 947).
--
-- A deployment that hides its provider details keeps them out of every API
-- answer. 947 closes the other door: the policies that let a browser session
-- read provider names, platform costs or a provider's own words straight from
-- the database now ask the database's copy of the setting
-- (public.provider_details_setting, read through
-- public.provider_details_hidden()). Policies are not provable from SQL text,
-- so this runs the real privilege system.
--
-- WHAT IS PROVED:
--   1. The copy is the service role's alone: row security on, no policy, no
--      privilege for anon or authenticated, so no one, an admin included, can
--      read it or turn it off from a browser. It holds one row at most, and no
--      row reads as not hidden. Every browser role can run the reader, which
--      the policies ask for them.
--   2. Shown: an admin reads every closed table and writes the anomalies and
--      alerts as before, and the admin usage read names each row's provider;
--      the owner of a copilot turn reads it.
--   3. Hidden: the same admin reads no row of any of them, changes none and
--      adds none; the usage read answers each row's provider as NULL and every
--      other figure as before; the owner reads no copilot turn.
--   4. Either way, a signed-in person who is not an admin and an anonymous
--      visitor read none of the admin tables, and their reads succeed.
--   5. Shown again: the copy turns it back off, and everything reads as in 2.
--
-- Own uuid range ...-000000947000 upward.
-- Run against the migrated disposable database, never the shared cloud project.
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

-- Runs one statement and reports its row count, or the SQLSTATE that refused
-- it; whatever it wrote is always rolled back.
CREATE FUNCTION pg_temp.attempt(stmt text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n bigint; r text;
BEGIN
  BEGIN
    EXECUTE stmt;
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'U0947', MESSAGE = 'rows=' || n;
  EXCEPTION
    WHEN SQLSTATE 'U0947' THEN r := SQLERRM;
    WHEN OTHERS THEN r := SQLSTATE;
  END;
  RETURN r;
END $$;

-- Sets the request's caller the way PostgREST does (both spellings of the
-- claims, so either version of auth.uid() reads them).
CREATE FUNCTION pg_temp.as_caller(sub text, jwt_role text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN sub IS NULL THEN json_build_object('role', jwt_role)::text
         ELSE json_build_object('sub', sub, 'role', jwt_role)::text END, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(sub, ''), true);
  PERFORM set_config('request.jwt.claim.role', jwt_role, true);
END $$;

-- The closed tables in which the current caller reads its probe row, or '-'.
-- A table the caller holds no privilege on reads as nothing; any other
-- failure (a policy that cannot run for this caller) stops the proof.
CREATE FUNCTION pg_temp.reads() RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  t record;
  n bigint;
  seen text[] := '{}';
BEGIN
  FOR t IN
    SELECT * FROM (VALUES
      (1, 'settings',  'public.app_settings',           $c$key = 'pdh947_probe'$c$),
      (2, 'pricing',   'public.model_pricing',          $c$model_identifier = 'pdh947-probe'$c$),
      (3, 'changes',   'public.model_pricing_changes',  $c$model_identifier = 'pdh947-probe'$c$),
      (4, 'anomalies', 'public.credit_anomalies',       $c$model_identifier = 'pdh947-probe'$c$),
      (5, 'audit',     'public.credit_cost_audit',      $c$model_key = 'pdh947-probe'$c$),
      (6, 'reports',   'public.app_reports',            $c$node = 'pdh947-probe'$c$),
      (7, 'alerts',    'public.admin_alerts',           $c$message = 'pdh947-probe'$c$),
      (8, 'turns',     'public.copilot_turns',          $c$model_id = 'pdh947-probe'$c$)
    ) AS v(ord, label, tbl, cond)
    ORDER BY ord
  LOOP
    CONTINUE WHEN NOT has_any_column_privilege(current_user, t.tbl, 'SELECT');
    EXECUTE format('SELECT count(*) FROM %s WHERE %s', t.tbl, t.cond) INTO n;
    IF n > 0 THEN seen := seen || t.label; END IF;
  END LOOP;
  RETURN coalesce(nullif(array_to_string(seen, ' '), ''), '-');
END $$;

-- The admin usage read of the probe's own row: its provider and its charge.
CREATE FUNCTION pg_temp.usage_row() RETURNS text
LANGUAGE sql AS $$
  SELECT coalesce(provider, '<none>') || ' ' || credits_used || '/' || credits_charged
    FROM public.get_admin_usage_logs('none', 'created_at', 'desc', 200, 0)
   WHERE id = '00000000-0000-4000-8000-000000947301'
$$;

-- The admin usage read of the lane probe: its own row's action, then the actions it is
-- grouped under. A price id named for the lane a call ran on (:premium-direct).
CREATE FUNCTION pg_temp.lane_actions() RETURNS text
LANGUAGE sql AS $$
  SELECT (SELECT action FROM public.get_admin_usage_logs('none', 'created_at', 'desc', 200, 0)
           WHERE id = '00000000-0000-4000-8000-000000947302')
    || ' ' || coalesce((SELECT string_agg(action, ',' ORDER BY action)
                          FROM public.get_admin_usage_logs('action', 'credits_charged', 'desc', 200, 0)
                         WHERE action LIKE 'pdh947-lane%'), '-')
$$;

-- ------------------------------------------------------------- 1. the copy
SELECT pg_temp.assert_eq('the copy has row security on and no policy',
  (SELECT c.relrowsecurity::text || ' ' || (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid)
     FROM pg_class c WHERE c.oid = 'public.provider_details_setting'::regclass),
  'true 0');

SELECT pg_temp.assert_eq('no browser role holds any privilege on the copy',
  (SELECT string_agg(r || ' ' || p, ', ' ORDER BY r, p)
     FROM unnest(ARRAY['anon', 'authenticated']) r,
          unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
    WHERE has_table_privilege(r, 'public.provider_details_setting', p)
       OR (p IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
           AND has_any_column_privilege(r, 'public.provider_details_setting', p))),
  NULL);

SELECT pg_temp.assert_eq('the service role reads and writes the copy (the API''s start writes it)',
  (has_table_privilege('service_role', 'public.provider_details_setting', 'SELECT')
   AND has_table_privilege('service_role', 'public.provider_details_setting', 'INSERT')
   AND has_table_privilege('service_role', 'public.provider_details_setting', 'UPDATE'))::text,
  'true');

SELECT pg_temp.assert_eq('the reader is SECURITY DEFINER and STABLE, on an empty search_path, with no input',
  (SELECT prosecdef::text || ' ' || provolatile::text || ' ' || array_to_string(proconfig, ',') || ' ' || pronargs
     FROM pg_proc WHERE oid = 'public.provider_details_hidden()'::regprocedure),
  'true s search_path="" 0');

SELECT pg_temp.assert_eq('every browser role can run the reader (the policies ask it for them)',
  (has_function_privilege('public', 'public.provider_details_hidden()', 'EXECUTE')
   AND has_function_privilege('anon', 'public.provider_details_hidden()', 'EXECUTE')
   AND has_function_privilege('authenticated', 'public.provider_details_hidden()', 'EXECUTE'))::text,
  'true');

SELECT pg_temp.assert_eq('get_admin_usage_logs keeps its security and grants',
  (SELECT prosecdef::text || ' ' || array_to_string(proconfig, ',')
     FROM pg_proc WHERE oid = 'public.get_admin_usage_logs(text,text,text,integer,integer)'::regprocedure)
  || ' anon=' || has_function_privilege('anon', 'public.get_admin_usage_logs(text,text,text,integer,integer)', 'EXECUTE')
  || ' authenticated=' || has_function_privilege('authenticated', 'public.get_admin_usage_logs(text,text,text,integer,integer)', 'EXECUTE'),
  'true search_path=public anon=false authenticated=true');

DELETE FROM public.provider_details_setting;
SELECT pg_temp.assert_eq('no row reads as not hidden', public.provider_details_hidden()::text, 'false');
SELECT pg_temp.assert_eq('the copy holds one row at most',
  pg_temp.attempt($q$INSERT INTO public.provider_details_setting (id, hidden) VALUES (2, true)$q$), '23514');

-- ------------------------------------------------------------------ people
-- A is an admin; U is not, and owns a copilot turn and a usage row.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000947001', 'pdh-admin@pdh947.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000947002', 'pdh-user@pdh947.test',  '{}', 'authenticated', 'authenticated');
SELECT pg_temp.assert_eq('profiles created by the auth trigger',
  (SELECT count(*)::text FROM profiles WHERE email LIKE '%@pdh947.test'), '2');
UPDATE profiles SET role = 'admin' WHERE id = '00000000-0000-4000-8000-000000947001';

-- Neither the admin nor anyone else can read or write the copy from a browser.
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-000000947001', 'authenticated');
SELECT pg_temp.assert_eq('an admin cannot read the copy, nor add, change or delete it',
  pg_temp.attempt($q$SELECT hidden FROM public.provider_details_setting$q$)
  || ' ' || pg_temp.attempt($q$INSERT INTO public.provider_details_setting (id, hidden) VALUES (1, false)$q$)
  || ' ' || pg_temp.attempt($q$UPDATE public.provider_details_setting SET hidden = false$q$)
  || ' ' || pg_temp.attempt($q$DELETE FROM public.provider_details_setting$q$),
  '42501 42501 42501 42501');
RESET ROLE;

SET LOCAL ROLE anon;
SELECT pg_temp.as_caller(NULL, 'anon');
SELECT pg_temp.assert_eq('an anonymous visitor cannot read the copy, nor add, change or delete it',
  pg_temp.attempt($q$SELECT hidden FROM public.provider_details_setting$q$)
  || ' ' || pg_temp.attempt($q$INSERT INTO public.provider_details_setting (id, hidden) VALUES (1, false)$q$)
  || ' ' || pg_temp.attempt($q$UPDATE public.provider_details_setting SET hidden = false$q$)
  || ' ' || pg_temp.attempt($q$DELETE FROM public.provider_details_setting$q$),
  '42501 42501 42501 42501');
RESET ROLE;

-- ------------------------------------------------------------- probe rows
INSERT INTO public.app_settings (key, value) VALUES ('pdh947_probe', '1'::jsonb);
-- Its change row is written by the price list's own trigger.
INSERT INTO public.model_pricing (model_identifier, credit_cost) VALUES ('pdh947-probe', 1);
INSERT INTO public.credit_anomalies (user_id, model_identifier, credits_estimated, credits_actual, diff, anomaly_type)
  VALUES ('00000000-0000-4000-8000-000000947002', 'pdh947-probe', 10, 12, 2, 'undercharge');
INSERT INTO public.credit_cost_audit (model_key) VALUES ('pdh947-probe');
INSERT INTO public.app_reports (node, kind, title) VALUES ('pdh947-probe', 'pdh947-probe', 'probe');
INSERT INTO public.admin_alerts (alert_type, severity, message) VALUES ('cost_overrun', 'warning', 'pdh947-probe');
INSERT INTO public.projects (id, name, user_id) VALUES
  ('00000000-0000-4000-8000-000000947101', 'pdh947-p', '00000000-0000-4000-8000-000000947002');
INSERT INTO public.workflows (id, name, project_id, user_id) VALUES
  ('00000000-0000-4000-8000-000000947102', 'pdh947-w', '00000000-0000-4000-8000-000000947101', '00000000-0000-4000-8000-000000947002');
INSERT INTO public.copilot_threads (id, user_id, workflow_id) VALUES
  ('00000000-0000-4000-8000-000000947201', '00000000-0000-4000-8000-000000947002', '00000000-0000-4000-8000-000000947102');
INSERT INTO public.copilot_turns (thread_id, user_id, status, model_id) VALUES
  ('00000000-0000-4000-8000-000000947201', '00000000-0000-4000-8000-000000947002', 'completed', 'pdh947-probe');
INSERT INTO public.usage_logs (id, user_id, action, provider, credits_used, credits_charged, status) VALUES
  ('00000000-0000-4000-8000-000000947301', '00000000-0000-4000-8000-000000947002', 'pdh947-probe', 'pdh947-provider', 30, 30, 'committed'),
  ('00000000-0000-4000-8000-000000947302', '00000000-0000-4000-8000-000000947001', 'pdh947-lane:premium-direct', 'pdh947-provider', 7, 7, 'committed');

-- 0. Not vacuous: as postgres (no row security), every probe row is there.
SELECT pg_temp.assert_eq('every probe row is there (as postgres)', pg_temp.reads(),
  'settings pricing changes anomalies audit reports alerts turns');

-- ---------------------------------------------------------------- 2. shown
SET LOCAL ROLE service_role;
INSERT INTO public.provider_details_setting (id, hidden, updated_at) VALUES (1, false, now())
  ON CONFLICT (id) DO UPDATE SET hidden = EXCLUDED.hidden, updated_at = EXCLUDED.updated_at;
RESET ROLE;
SELECT pg_temp.assert_eq('the copy says shown', public.provider_details_hidden()::text, 'false');

SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-000000947001', 'authenticated');
SELECT pg_temp.assert_eq('shown: an admin reads every closed table (and no one else''s copilot turn)',
  pg_temp.reads(), 'settings pricing changes anomalies audit reports alerts');
SELECT pg_temp.assert_eq('shown: an admin still changes, adds and deletes anomalies and alerts',
  pg_temp.attempt($q$UPDATE public.credit_anomalies SET admin_notes = 'pdh947' WHERE model_identifier = 'pdh947-probe'$q$)
  || ' ' || pg_temp.attempt($q$INSERT INTO public.credit_anomalies (user_id, model_identifier, credits_estimated, credits_actual, diff, anomaly_type)
                               VALUES ('00000000-0000-4000-8000-000000947002', 'pdh947-probe', 1, 2, 1, 'undercharge')$q$)
  || ' ' || pg_temp.attempt($q$DELETE FROM public.credit_anomalies WHERE model_identifier = 'pdh947-probe'$q$)
  || ' ' || pg_temp.attempt($q$UPDATE public.admin_alerts SET is_resolved = true WHERE message = 'pdh947-probe'$q$)
  || ' ' || pg_temp.attempt($q$INSERT INTO public.admin_alerts (alert_type, severity, message) VALUES ('credit_low', 'info', 'pdh947-probe')$q$)
  || ' ' || pg_temp.attempt($q$DELETE FROM public.admin_alerts WHERE message = 'pdh947-probe'$q$),
  'rows=1 rows=1 rows=1 rows=1 rows=1 rows=1');
SELECT pg_temp.assert_eq('shown: the admin usage read names the row''s provider', pg_temp.usage_row(), 'pdh947-provider 30/30');
SELECT pg_temp.assert_eq('shown: the admin usage read names the lane in a price id, alone and grouped',
  pg_temp.lane_actions(), 'pdh947-lane:premium-direct pdh947-lane:premium-direct');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-000000947002', 'authenticated');
SELECT pg_temp.assert_eq('shown: a person who is not an admin reads only their own copilot turn',
  pg_temp.reads(), 'turns');
SELECT pg_temp.assert_eq('shown: a person who is not an admin cannot run the admin usage read',
  pg_temp.attempt($q$SELECT * FROM public.get_admin_usage_logs('none', 'created_at', 'desc', 200, 0)$q$), 'P0001');
RESET ROLE;

SET LOCAL ROLE anon;
SELECT pg_temp.as_caller(NULL, 'anon');
SELECT pg_temp.assert_eq('shown: an anonymous visitor reads nothing, and its reads succeed', pg_temp.reads(), '-');
RESET ROLE;

-- --------------------------------------------------------------- 3. hidden
-- Written as the API's start writes it: an upsert by the service role.
SET LOCAL ROLE service_role;
INSERT INTO public.provider_details_setting (id, hidden, updated_at) VALUES (1, true, now())
  ON CONFLICT (id) DO UPDATE SET hidden = EXCLUDED.hidden, updated_at = EXCLUDED.updated_at;
RESET ROLE;
SELECT pg_temp.assert_eq('the copy says hidden', public.provider_details_hidden()::text, 'true');

SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-000000947001', 'authenticated');
SELECT pg_temp.assert_eq('hidden: an admin reads no row of any closed table', pg_temp.reads(), '-');
-- No WHERE, so only the write's own policy is asked: a write policy left open
-- would change every row, the probe's included.
SELECT pg_temp.assert_eq('hidden: an admin changes, deletes and adds no anomaly and no alert',
  pg_temp.attempt($q$UPDATE public.credit_anomalies SET admin_notes = 'pdh947'$q$)
  || ' ' || pg_temp.attempt($q$DELETE FROM public.credit_anomalies$q$)
  || ' ' || pg_temp.attempt($q$INSERT INTO public.credit_anomalies (user_id, model_identifier, credits_estimated, credits_actual, diff, anomaly_type)
                               VALUES ('00000000-0000-4000-8000-000000947002', 'pdh947-probe', 1, 2, 1, 'undercharge')$q$)
  || ' ' || pg_temp.attempt($q$UPDATE public.admin_alerts SET is_resolved = true$q$)
  || ' ' || pg_temp.attempt($q$DELETE FROM public.admin_alerts$q$)
  || ' ' || pg_temp.attempt($q$INSERT INTO public.admin_alerts (alert_type, severity, message) VALUES ('credit_low', 'info', 'pdh947-probe')$q$),
  'rows=0 rows=0 42501 rows=0 rows=0 42501');
SELECT pg_temp.assert_eq('hidden: the admin usage read keeps the row and its charge, and names no provider',
  pg_temp.usage_row(), '<none> 30/30');
SELECT pg_temp.assert_eq('hidden: a price id named for a lane reads as its model''s rung, alone and grouped',
  pg_temp.lane_actions(), 'pdh947-lane:premium pdh947-lane:premium');
SELECT pg_temp.assert_eq('hidden: the grouped usage reads are as before',
  (SELECT credits_used || '/' || credits_charged || '/' || log_count
     FROM public.get_admin_usage_logs('user', 'credits_charged', 'desc', 200, 0)
    WHERE user_id = '00000000-0000-4000-8000-000000947002')
  || ' ' || (SELECT credits_charged::text
               FROM public.get_admin_usage_logs('action', 'credits_charged', 'desc', 200, 0)
              WHERE action = 'pdh947-probe'),
  '30/30/1 30');
RESET ROLE;

SELECT pg_temp.assert_eq('hidden: no probe row was changed or removed (as postgres)',
  (SELECT count(*)::text FROM public.credit_anomalies WHERE model_identifier = 'pdh947-probe' AND admin_notes IS NULL)
  || ' ' || (SELECT count(*)::text FROM public.admin_alerts WHERE message = 'pdh947-probe' AND is_resolved IS NOT TRUE),
  '1 1');

SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-000000947002', 'authenticated');
SELECT pg_temp.assert_eq('hidden: the owner reads no copilot turn, and no admin table',
  pg_temp.reads(), '-');
SELECT pg_temp.assert_eq('hidden: a person who is not an admin still cannot run the admin usage read',
  pg_temp.attempt($q$SELECT * FROM public.get_admin_usage_logs('none', 'created_at', 'desc', 200, 0)$q$), 'P0001');
RESET ROLE;

SET LOCAL ROLE anon;
SELECT pg_temp.as_caller(NULL, 'anon');
SELECT pg_temp.assert_eq('hidden: an anonymous visitor reads nothing, and its reads succeed', pg_temp.reads(), '-');
RESET ROLE;

-- ---------------------------------------------------------- 5. shown again
SET LOCAL ROLE service_role;
INSERT INTO public.provider_details_setting (id, hidden, updated_at) VALUES (1, false, now())
  ON CONFLICT (id) DO UPDATE SET hidden = EXCLUDED.hidden, updated_at = EXCLUDED.updated_at;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-000000947001', 'authenticated');
SELECT pg_temp.assert_eq('shown again: an admin reads every closed table',
  pg_temp.reads(), 'settings pricing changes anomalies audit reports alerts');
SELECT pg_temp.assert_eq('shown again: the admin usage read names the row''s provider', pg_temp.usage_row(), 'pdh947-provider 30/30');
SELECT pg_temp.assert_eq('shown again: the lane in a price id is named again', pg_temp.lane_actions(), 'pdh947-lane:premium-direct pdh947-lane:premium-direct');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-000000947002', 'authenticated');
SELECT pg_temp.assert_eq('shown again: the owner reads their copilot turn', pg_temp.reads(), 'turns');
RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;

ROLLBACK;
