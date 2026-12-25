-- ============================================================================
-- Behavioral proof: developer apps are written only through the API
-- (migration 992).
--
-- Every write of developer_apps is the backend's, with the service role; the
-- browser roles read. Privileges, policies and cascades are not provable from
-- SQL text, so this runs the real privilege system.
--
-- WHAT IS PROVED:
--   1. An owner reads their own apps and no one else's; an anonymous visitor
--      reads none; an admin reads every app.
--   2. None of the three inserts, updates (any column) or deletes an app:
--      refused by privilege, not quietly matched to no row.
--   3. anon and authenticated hold no write privilege, on the table or on any
--      column. The write policies, one per action, ask for the service role
--      alone, and hold without the privilege's help.
--   4. The service role (the backend) inserts, updates every column, deletes.
--   5. Cascades still work: a deleted app's grants and tokens go with it, and
--      so do a deleted profile's apps.
--
-- Own uuid range ...-0000000d9921 upward.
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

-- Runs one write and reports its row count, or the SQLSTATE and message that
-- refused it; the write itself is always rolled back. Row security refuses
-- with the same SQLSTATE as a missing privilege, so the message is kept.
CREATE FUNCTION pg_temp.attempt(stmt text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n bigint; r text;
BEGIN
  BEGIN
    EXECUTE stmt;
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'U0992', MESSAGE = 'rows=' || n;
  EXCEPTION
    WHEN SQLSTATE 'U0992' THEN r := SQLERRM;
    WHEN OTHERS THEN r := SQLSTATE || ' ' || SQLERRM;
  END;
  RETURN r;
END $$;

-- Sets the request's caller the way PostgREST does.
CREATE FUNCTION pg_temp.as_caller(sub text, jwt_role text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN sub IS NULL THEN json_build_object('role', jwt_role)::text
         ELSE json_build_object('sub', sub, 'role', jwt_role)::text END, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(sub, ''), true);
  PERFORM set_config('request.jwt.claim.role', jwt_role, true);
END $$;

-- What comes of the current caller inserting an app of the owner's, updating
-- every column of their first one (each to its own value; the distinct
-- outcomes) and deleting it.
CREATE FUNCTION pg_temp.writes() RETURNS text
LANGUAGE sql AS $$
  SELECT 'insert: ' || pg_temp.attempt(
           $q$INSERT INTO public.developer_apps (owner_user_id, name, redirect_uris, client_id, client_secret_hash)
              VALUES ('00000000-0000-4000-8000-0000000d9921', 'n', ARRAY['https://apps.test/cb'], 'd992-new', 'x')$q$)
      || ' | update: ' || (
           SELECT string_agg(DISTINCT pg_temp.attempt(format(
                    'UPDATE public.developer_apps SET %1$I = %1$I WHERE id = ''a0000000-0000-4000-8000-0000000d9921''', attname)), ', ')
             FROM pg_attribute
            WHERE attrelid = 'public.developer_apps'::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = '')
      || ' | delete: ' || pg_temp.attempt(
           $q$DELETE FROM public.developer_apps WHERE id = 'a0000000-0000-4000-8000-0000000d9921'$q$)
$$;
\set refused_by_privilege 'insert: 42501 permission denied for table developer_apps | update: 42501 permission denied for table developer_apps | delete: 42501 permission denied for table developer_apps'
\set refused_by_policy 'insert: 42501 new row violates row-level security policy for table "developer_apps" | update: rows=0 | delete: rows=0'
\set written 'insert: rows=1 | update: rows=1 | delete: rows=1'

-- D owns two apps, O owns one, A is an admin.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-0000000d9921', 'developer@apps.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000d9922', 'other@apps.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000d9923', 'admin@apps.test', '{}', 'authenticated', 'authenticated');
UPDATE profiles SET role = 'admin' WHERE id = '00000000-0000-4000-8000-0000000d9923';
INSERT INTO developer_apps (id, owner_user_id, name, redirect_uris, client_id, client_secret_hash) VALUES
  ('a0000000-0000-4000-8000-0000000d9921', '00000000-0000-4000-8000-0000000d9921', 'First', ARRAY['https://apps.test/cb'], 'd992-first', 'x'),
  ('a0000000-0000-4000-8000-0000000d9922', '00000000-0000-4000-8000-0000000d9921', 'Second', ARRAY['https://apps.test/cb'], 'd992-second', 'x'),
  ('a0000000-0000-4000-8000-0000000d9923', '00000000-0000-4000-8000-0000000d9922', 'Other', ARRAY['https://apps.test/cb'], 'd992-other', 'x');
-- O authorized D's first and second apps.
INSERT INTO developer_app_authorizations (id, app_id, user_id, scopes_granted) VALUES
  ('b0000000-0000-4000-8000-0000000d9921', 'a0000000-0000-4000-8000-0000000d9921', '00000000-0000-4000-8000-0000000d9922', ARRAY['jobs:read']),
  ('b0000000-0000-4000-8000-0000000d9922', 'a0000000-0000-4000-8000-0000000d9922', '00000000-0000-4000-8000-0000000d9922', ARRAY['jobs:read']);
INSERT INTO developer_app_tokens (id, authorization_id, token_hash, token_prefix) VALUES
  ('c0000000-0000-4000-8000-0000000d9921', 'b0000000-0000-4000-8000-0000000d9921', 'd992-token-first', 'p'),
  ('c0000000-0000-4000-8000-0000000d9922', 'b0000000-0000-4000-8000-0000000d9922', 'd992-token-second', 'p');

-- ---------------------------------------------------- an anonymous visitor
SET LOCAL ROLE anon;
SELECT pg_temp.as_caller(NULL, 'anon');
SELECT pg_temp.assert_eq('an anonymous visitor reads no app',
  (SELECT count(*)::text FROM public.developer_apps WHERE client_id LIKE 'd992-%'), '0');
SELECT pg_temp.assert_eq('an anonymous visitor writes no app', pg_temp.writes(), :'refused_by_privilege');
RESET ROLE;

-- --------------------------------------------------------------- the owner
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-0000000d9921', 'authenticated');
SELECT pg_temp.assert_eq('the owner reads their own apps and no one else''s',
  (SELECT string_agg(client_id, ',' ORDER BY client_id) FROM public.developer_apps), 'd992-first,d992-second');
SELECT pg_temp.assert_eq('the owner''s session writes no app', pg_temp.writes(), :'refused_by_privilege');
RESET ROLE;

-- ---------------------------------------------------------------- an admin
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-0000000d9923', 'authenticated');
SELECT pg_temp.assert_eq('an admin reads every app',
  (SELECT string_agg(client_id, ',' ORDER BY client_id) FROM public.developer_apps WHERE client_id LIKE 'd992-%'),
  'd992-first,d992-other,d992-second');
SELECT pg_temp.assert_eq('an admin''s session writes no app', pg_temp.writes(), :'refused_by_privilege');
RESET ROLE;

-- ------------------------------------------------- privileges and policies
SELECT pg_temp.assert_eq('the browser roles hold no write privilege on the table',
  (SELECT string_agg(r || ' ' || p, ', ')
     FROM unnest(ARRAY['anon', 'authenticated']) AS r
    CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS p
    WHERE has_table_privilege(r, 'public.developer_apps', p)), NULL);
SELECT pg_temp.assert_eq('the browser roles hold no write privilege on any column',
  (SELECT string_agg(r || ' ' || p, ', ')
     FROM unnest(ARRAY['anon', 'authenticated']) AS r
    CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE']) AS p
    WHERE has_any_column_privilege(r, 'public.developer_apps', p)), NULL);
SELECT pg_temp.assert_eq('authenticated still reads the table',
  has_table_privilege('authenticated', 'public.developer_apps', 'SELECT')::text, 'true');
-- The write policies apply to every role, so each expression they hold (USING,
-- WITH CHECK) must ask for the service role and nothing else.
SELECT pg_temp.assert_eq('one write policy per action, each asking for the service role alone',
  (SELECT string_agg(concat_ws(' ', cmd, qual, with_check), ', ' ORDER BY cmd) FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'developer_apps' AND cmd <> 'SELECT'),
  format('DELETE %1$s, INSERT %1$s, UPDATE %1$s %1$s', $e$(( SELECT auth.role() AS role) = 'service_role'::text)$e$));
-- And what they do by themselves: the privilege is given back here (this
-- transaction is rolled back), so only the policies are left to answer.
GRANT INSERT, UPDATE, DELETE ON public.developer_apps TO authenticated;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-0000000d9921', 'authenticated');
SELECT pg_temp.assert_eq('the policies alone let the owner write no app', pg_temp.writes(), :'refused_by_policy');
SELECT pg_temp.as_caller('00000000-0000-4000-8000-0000000d9923', 'authenticated');
SELECT pg_temp.assert_eq('the policies alone let an admin write no app', pg_temp.writes(), :'refused_by_policy');
SELECT pg_temp.as_caller(NULL, 'service_role');
SELECT pg_temp.assert_eq('the policies alone let the service role write', pg_temp.writes(), :'written');
RESET ROLE;
REVOKE INSERT, UPDATE, DELETE ON public.developer_apps FROM authenticated;

-- -------------------------------------------------------- the service role
SET LOCAL ROLE service_role;
SELECT pg_temp.as_caller(NULL, 'service_role');
SELECT pg_temp.assert_eq('the service role inserts, updates every column and deletes', pg_temp.writes(), :'written');
UPDATE public.developer_apps SET name = 'Renamed' WHERE id = 'a0000000-0000-4000-8000-0000000d9921';
SELECT pg_temp.assert_eq('the service role''s update lands',
  (SELECT name FROM public.developer_apps WHERE id = 'a0000000-0000-4000-8000-0000000d9921'), 'Renamed');

-- Deleting an app, as the API's delete route does.
DELETE FROM public.developer_apps WHERE id = 'a0000000-0000-4000-8000-0000000d9922';
RESET ROLE;
SELECT pg_temp.assert_eq('a deleted app''s grants and tokens are gone with it, the other app''s stay',
  (SELECT string_agg(client_id, ',' ORDER BY client_id) FROM public.developer_apps WHERE client_id LIKE 'd992-%')
  || ' | ' || (SELECT string_agg(right(id::text, 5), ',' ORDER BY id) FROM public.developer_app_authorizations WHERE id::text LIKE 'b0000000-0000-4000-8000-0000000d992_')
  || ' | ' || (SELECT string_agg(token_hash, ',' ORDER BY token_hash) FROM public.developer_app_tokens WHERE token_hash LIKE 'd992-%'),
  'd992-first,d992-other | d9921 | d992-token-first');

-- Deleting the owner's profile.
DELETE FROM public.profiles WHERE id = '00000000-0000-4000-8000-0000000d9921';
SELECT pg_temp.assert_eq('a deleted profile''s apps are gone with it, with their grants',
  (SELECT string_agg(client_id, ',' ORDER BY client_id) FROM public.developer_apps WHERE client_id LIKE 'd992-%')
  || ' | ' || (SELECT count(*) FROM public.developer_app_authorizations WHERE id::text LIKE 'b0000000-0000-4000-8000-0000000d992_'),
  'd992-other | 0');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
