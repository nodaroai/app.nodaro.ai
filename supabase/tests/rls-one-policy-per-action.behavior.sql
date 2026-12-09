-- ============================================================================
-- Behavioral proof: one row-security policy per role and action on nine
-- tables, each asking auth.uid() / auth.role() once per statement (migration
-- 926), and the rows each role reads and writes there.
--
-- 926 is a performance change: it rewrites the policies of cine_shots,
-- community_listings, developer_apps, developer_app_authorizations,
-- developer_app_tokens, tutorial_categories, tutorials, workflow_executions
-- and workflow_templates without changing what anyone may do. Policies are not
-- provable from SQL text, so this runs the real privilege system.
--
-- WHAT IS PROVED:
--   1. On each of the nine tables, at most one PERMISSIVE policy applies to a
--      role for each action (anon, authenticated, pg_read_all_data and a role
--      no policy names, for SELECT, INSERT, UPDATE and DELETE).
--   2. No policy on them calls auth.uid(), auth.role() or auth.jwt() bare:
--      each call is a (SELECT ...), evaluated once per statement.
--   3. What each table lets each kind of caller read and write, as before 926:
--      the owner's rows, the public or enabled rows, an admin's reach, the
--      service role's rows on the developer-app tables, and nothing else.
--
-- Own uuid range ...-000000921000 upward.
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

-- Runs one write and reports its row count, or the SQLSTATE that refused it;
-- the write itself is always rolled back.
CREATE FUNCTION pg_temp.attempt(stmt text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n bigint; r text;
BEGIN
  BEGIN
    EXECUTE stmt;
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'U0921', MESSAGE = 'rows=' || n;
  EXCEPTION
    WHEN SQLSTATE 'U0921' THEN r := SQLERRM;
    WHEN OTHERS THEN r := SQLSTATE;
  END;
  RETURN r;
END $$;

-- Sets the request's caller the way PostgREST does (both spellings of the
-- claims, so either version of auth.uid() / auth.role() reads them).
CREATE FUNCTION pg_temp.as_caller(sub text, jwt_role text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN sub IS NULL THEN json_build_object('role', jwt_role)::text
         ELSE json_build_object('sub', sub, 'role', jwt_role)::text END, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(sub, ''), true);
  PERFORM set_config('request.jwt.claim.role', jwt_role, true);
END $$;

-- ------------------------------------------------------------ 1. structure
DO $$ BEGIN
  PERFORM pg_temp.assert_eq('one permissive policy per role and action on the nine tables',
    (SELECT string_agg(t || ' ' || r || ' ' || c || ' x' || n, '; ')
       FROM (
         SELECT t, r, c, count(p.policyname) AS n
           FROM unnest(ARRAY['cine_shots', 'community_listings', 'developer_apps',
                             'developer_app_authorizations', 'developer_app_tokens',
                             'tutorial_categories', 'tutorials', 'workflow_executions',
                             'workflow_templates']) AS t
          CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'pg_read_all_data', 'dashboard_user']::name[]) AS r
          CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS c
           LEFT JOIN pg_policies p
             ON p.schemaname = 'public' AND p.tablename = t
            AND p.permissive = 'PERMISSIVE'
            AND (p.cmd = c OR p.cmd = 'ALL')
            AND p.roles && ARRAY['public', r]::name[]
          GROUP BY t, r, c
         HAVING count(p.policyname) > 1
       ) AS overlapping),
    NULL);

  PERFORM pg_temp.assert_eq('every auth call in their policies is asked once per statement',
    (SELECT string_agg(tablename || '.' || policyname, ', ')
       FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename IN ('cine_shots', 'community_listings', 'developer_apps',
                          'developer_app_authorizations', 'developer_app_tokens',
                          'tutorial_categories', 'tutorials', 'workflow_executions',
                          'workflow_templates')
        AND (regexp_count(coalesce(qual, ''), 'auth\.(uid|role|jwt)\(\)')
               <> regexp_count(coalesce(qual, ''), 'SELECT auth\.(uid|role|jwt)\(\)')
             OR regexp_count(coalesce(with_check, ''), 'auth\.(uid|role|jwt)\(\)')
               <> regexp_count(coalesce(with_check, ''), 'SELECT auth\.(uid|role|jwt)\(\)'))),
    NULL);
END $$;

-- ----------------------------------------------------------------- 3. data
-- O owns things, X is another person, A is an admin.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000921001', 'owner@rls921.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000921002', 'other@rls921.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000921003', 'admin@rls921.test', '{}', 'authenticated', 'authenticated');
UPDATE profiles SET role = 'admin' WHERE id = '00000000-0000-4000-8000-000000921003';

INSERT INTO projects (id, name, user_id) VALUES
  ('00000000-0000-4000-8000-000000921901', 'p-o', '00000000-0000-4000-8000-000000921001'),
  ('00000000-0000-4000-8000-000000921902', 'p-x', '00000000-0000-4000-8000-000000921002');
INSERT INTO workflows (id, name, project_id, user_id) VALUES
  ('00000000-0000-4000-8000-000000921903', 'w-o1', '00000000-0000-4000-8000-000000921901', '00000000-0000-4000-8000-000000921001'),
  ('00000000-0000-4000-8000-000000921904', 'w-o2', '00000000-0000-4000-8000-000000921901', '00000000-0000-4000-8000-000000921001'),
  ('00000000-0000-4000-8000-000000921905', 'w-x1', '00000000-0000-4000-8000-000000921902', '00000000-0000-4000-8000-000000921002');

INSERT INTO cine_shots (id, owner_id, visibility) VALUES
  ('rls921-o-public', '00000000-0000-4000-8000-000000921001', 'public'),
  ('rls921-o-private', '00000000-0000-4000-8000-000000921001', 'private'),
  ('rls921-x-private', '00000000-0000-4000-8000-000000921002', 'private');
INSERT INTO community_listings (id, creator_id, entity_type, slug, title, is_active) VALUES
  ('00000000-0000-4000-8000-000000921910', '00000000-0000-4000-8000-000000921001', 'location', 'rls921-active', 'a', true),
  ('00000000-0000-4000-8000-000000921911', '00000000-0000-4000-8000-000000921001', 'location', 'rls921-inactive', 'i', false);
INSERT INTO developer_apps (id, owner_user_id, name, redirect_uris, client_id, client_secret_hash) VALUES
  ('00000000-0000-4000-8000-000000921920', '00000000-0000-4000-8000-000000921001', 'o-app', ARRAY['https://o.test/cb'], 'rls921-o-app', 'x'),
  ('00000000-0000-4000-8000-000000921921', '00000000-0000-4000-8000-000000921002', 'x-app', ARRAY['https://x.test/cb'], 'rls921-x-app', 'x');
-- X authorized O's app; O authorized X's app.
INSERT INTO developer_app_authorizations (id, app_id, user_id, scopes_granted) VALUES
  ('00000000-0000-4000-8000-000000921930', '00000000-0000-4000-8000-000000921920', '00000000-0000-4000-8000-000000921002', ARRAY['jobs:read']),
  ('00000000-0000-4000-8000-000000921931', '00000000-0000-4000-8000-000000921921', '00000000-0000-4000-8000-000000921001', ARRAY['jobs:read']);
INSERT INTO developer_app_tokens (id, authorization_id, token_hash, token_prefix) VALUES
  ('00000000-0000-4000-8000-000000921940', '00000000-0000-4000-8000-000000921930', 'rls921-x-token', 'p'),
  ('00000000-0000-4000-8000-000000921941', '00000000-0000-4000-8000-000000921931', 'rls921-o-token', 'p');
INSERT INTO tutorial_categories (id, name, slug, is_enabled) VALUES
  ('00000000-0000-4000-8000-000000921950', 'on', 'rls921-on', true),
  ('00000000-0000-4000-8000-000000921951', 'off', 'rls921-off', false);
INSERT INTO tutorials (id, category_id, title, video_url, is_enabled) VALUES
  ('00000000-0000-4000-8000-000000921960', '00000000-0000-4000-8000-000000921950', 'rls921-on', 'https://v.test/1', true),
  ('00000000-0000-4000-8000-000000921961', '00000000-0000-4000-8000-000000921950', 'rls921-off', 'https://v.test/2', false);
INSERT INTO workflow_executions (id, workflow_id, user_id) VALUES
  ('00000000-0000-4000-8000-000000921970', '00000000-0000-4000-8000-000000921903', '00000000-0000-4000-8000-000000921001'),
  ('00000000-0000-4000-8000-000000921971', '00000000-0000-4000-8000-000000921905', '00000000-0000-4000-8000-000000921002');
INSERT INTO workflow_templates (id, creator_id, name, workflow_id, is_active) VALUES
  ('00000000-0000-4000-8000-000000921980', '00000000-0000-4000-8000-000000921001', 'rls921-o-active', '00000000-0000-4000-8000-000000921903', true),
  ('00000000-0000-4000-8000-000000921981', '00000000-0000-4000-8000-000000921001', 'rls921-o-inactive', '00000000-0000-4000-8000-000000921904', false),
  ('00000000-0000-4000-8000-000000921982', '00000000-0000-4000-8000-000000921002', 'rls921-x-inactive', '00000000-0000-4000-8000-000000921905', false);

-- A view of what the current caller reads, one line per table.
CREATE FUNCTION pg_temp.reads() RETURNS text
LANGUAGE sql AS $$
  SELECT concat_ws(' | ',
    'shots:'      || coalesce((SELECT string_agg(id, ',' ORDER BY id) FROM public.cine_shots WHERE id LIKE 'rls921-%'), '-'),
    'listings:'   || coalesce((SELECT string_agg(slug, ',' ORDER BY slug) FROM public.community_listings WHERE slug LIKE 'rls921-%'), '-'),
    'apps:'       || coalesce((SELECT string_agg(client_id, ',' ORDER BY client_id) FROM public.developer_apps WHERE client_id LIKE 'rls921-%'), '-'),
    'grants:'     || coalesce((SELECT string_agg(right(id::text, 3), ',' ORDER BY id) FROM public.developer_app_authorizations
                                WHERE id::text LIKE '00000000-0000-4000-8000-00000092193_'), '-'),
    'tokens:'     || coalesce((SELECT string_agg(token_hash, ',' ORDER BY token_hash) FROM public.developer_app_tokens WHERE token_hash LIKE 'rls921-%'), '-'),
    'categories:' || coalesce((SELECT string_agg(slug, ',' ORDER BY slug) FROM public.tutorial_categories WHERE slug LIKE 'rls921-%'), '-'),
    'tutorials:'  || coalesce((SELECT string_agg(title, ',' ORDER BY title) FROM public.tutorials WHERE title LIKE 'rls921-%'), '-'),
    'runs:'       || coalesce((SELECT string_agg(right(id::text, 3), ',' ORDER BY id) FROM public.workflow_executions
                                WHERE id::text LIKE '00000000-0000-4000-8000-00000092197_'), '-'),
    'templates:'  || coalesce((SELECT string_agg(name, ',' ORDER BY name) FROM public.workflow_templates WHERE name LIKE 'rls921-%'), '-'))
$$;

-- ---------------------------------------------------- an anonymous visitor
SET LOCAL ROLE anon;
SELECT pg_temp.as_caller(NULL, 'anon');
SELECT pg_temp.assert_eq('an anonymous visitor reads the public shot and the enabled and active rows only',
  pg_temp.reads(),
  'shots:rls921-o-public | listings:- | apps:- | grants:- | tokens:- | categories:rls921-on | tutorials:rls921-on | runs:- | templates:rls921-o-active');
SELECT pg_temp.assert_eq('an anonymous visitor cannot add a shot',
  pg_temp.attempt($q$INSERT INTO public.cine_shots (id, owner_id) VALUES ('rls921-new', '00000000-0000-4000-8000-000000921001')$q$), '42501');
SELECT pg_temp.assert_eq('an anonymous visitor changes no tutorial',
  pg_temp.attempt($q$UPDATE public.tutorials SET title = 'changed'$q$), 'rows=0');
RESET ROLE;

-- --------------------------------------------------------------- the owner
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-000000921001', 'authenticated');
SELECT pg_temp.assert_eq('the owner reads their own rows, the public ones, and the grants of their app',
  pg_temp.reads(),
  'shots:rls921-o-private,rls921-o-public | listings:rls921-active | apps:rls921-o-app | grants:930,931 | tokens:rls921-o-token | categories:rls921-on | tutorials:rls921-on | runs:970 | templates:rls921-o-active,rls921-o-inactive');
SELECT pg_temp.assert_eq('the owner adds a shot of their own',
  pg_temp.attempt($q$INSERT INTO public.cine_shots (id, owner_id) VALUES ('rls921-new', '00000000-0000-4000-8000-000000921001')$q$), 'rows=1');
SELECT pg_temp.assert_eq('the owner cannot add a shot as someone else',
  pg_temp.attempt($q$INSERT INTO public.cine_shots (id, owner_id) VALUES ('rls921-new', '00000000-0000-4000-8000-000000921002')$q$), '42501');
SELECT pg_temp.assert_eq('the owner cannot hand their shot to someone else',
  pg_temp.attempt($q$UPDATE public.cine_shots SET owner_id = '00000000-0000-4000-8000-000000921002' WHERE id = 'rls921-o-private'$q$), '42501');
SELECT pg_temp.assert_eq('the owner deletes their own shot',
  pg_temp.attempt($q$DELETE FROM public.cine_shots WHERE id = 'rls921-o-private'$q$), 'rows=1');
SELECT pg_temp.assert_eq('the owner renames their app',
  pg_temp.attempt($q$UPDATE public.developer_apps SET name = 'renamed' WHERE client_id = 'rls921-o-app'$q$), 'rows=1');
SELECT pg_temp.assert_eq('the owner cannot hand their app to someone else',
  pg_temp.attempt($q$UPDATE public.developer_apps SET owner_user_id = '00000000-0000-4000-8000-000000921002' WHERE client_id = 'rls921-o-app'$q$), '42501');
SELECT pg_temp.assert_eq('the owner adds an app of their own',
  pg_temp.attempt($q$INSERT INTO public.developer_apps (owner_user_id, name, redirect_uris, client_id, client_secret_hash)
                     VALUES ('00000000-0000-4000-8000-000000921001', 'n', ARRAY['https://n.test/cb'], 'rls921-new-app', 'x')$q$), 'rows=1');
SELECT pg_temp.assert_eq('the owner cannot change a token',
  pg_temp.attempt($q$UPDATE public.developer_app_tokens SET token_prefix = 'q'$q$), 'rows=0');
SELECT pg_temp.assert_eq('the owner deactivates their own template',
  pg_temp.attempt($q$UPDATE public.workflow_templates SET is_active = false WHERE name = 'rls921-o-active'$q$), 'rows=1');
SELECT pg_temp.assert_eq('the owner adds a template of their own',
  pg_temp.attempt($q$INSERT INTO public.workflow_templates (creator_id, name, workflow_id)
                     VALUES ('00000000-0000-4000-8000-000000921001', 'rls921-new', '00000000-0000-4000-8000-000000921904')$q$), 'rows=1');
SELECT pg_temp.assert_eq('a person cannot add a listing',
  pg_temp.attempt($q$INSERT INTO public.community_listings (creator_id, entity_type, slug, title)
                     VALUES ('00000000-0000-4000-8000-000000921001', 'location', 'rls921-new', 'n')$q$), '42501');
SELECT pg_temp.assert_eq('a person cannot add a tutorial category',
  pg_temp.attempt($q$INSERT INTO public.tutorial_categories (name, slug) VALUES ('n', 'rls921-new')$q$), '42501');
RESET ROLE;

-- -------------------------------------------------------- another person
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-000000921002', 'authenticated');
SELECT pg_temp.assert_eq('another person reads only their own rows and the public ones',
  pg_temp.reads(),
  'shots:rls921-o-public,rls921-x-private | listings:rls921-active | apps:rls921-x-app | grants:930,931 | tokens:rls921-x-token | categories:rls921-on | tutorials:rls921-on | runs:971 | templates:rls921-o-active,rls921-x-inactive');
SELECT pg_temp.assert_eq('another person changes nothing of the owner''s',
  pg_temp.attempt($q$UPDATE public.cine_shots SET visibility = 'private' WHERE id = 'rls921-o-public'$q$)
  || ' ' || pg_temp.attempt($q$DELETE FROM public.developer_apps WHERE client_id = 'rls921-o-app'$q$)
  || ' ' || pg_temp.attempt($q$UPDATE public.workflow_templates SET name = 'taken' WHERE name = 'rls921-o-active'$q$),
  'rows=0 rows=0 rows=0');
RESET ROLE;

-- ---------------------------------------------------------------- an admin
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller('00000000-0000-4000-8000-000000921003', 'authenticated');
SELECT pg_temp.assert_eq('an admin also reads every listing, app, category, tutorial and run',
  pg_temp.reads(),
  'shots:rls921-o-public | listings:rls921-active,rls921-inactive | apps:rls921-o-app,rls921-x-app | grants:- | tokens:- | categories:rls921-off,rls921-on | tutorials:rls921-off,rls921-on | runs:970,971 | templates:rls921-o-active');
SELECT pg_temp.assert_eq('an admin adds a listing and a tutorial category',
  pg_temp.attempt($q$INSERT INTO public.community_listings (creator_id, entity_type, slug, title)
                     VALUES ('00000000-0000-4000-8000-000000921001', 'location', 'rls921-new', 'n')$q$)
  || ' ' || pg_temp.attempt($q$INSERT INTO public.tutorial_categories (name, slug) VALUES ('n', 'rls921-new')$q$),
  'rows=1 rows=1');
SELECT pg_temp.assert_eq('an admin changes no app (admins only read them)',
  pg_temp.attempt($q$UPDATE public.developer_apps SET name = 'admin'$q$), 'rows=0');
RESET ROLE;

-- ---------------------------- a request whose claims name the service role
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_caller(NULL, 'service_role');
SELECT pg_temp.assert_eq('the service-role claim reads every app, grant and token',
  pg_temp.reads(),
  'shots:rls921-o-public | listings:- | apps:rls921-o-app,rls921-x-app | grants:930,931 | tokens:rls921-o-token,rls921-x-token | categories:rls921-on | tutorials:rls921-on | runs:- | templates:rls921-o-active');
RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
