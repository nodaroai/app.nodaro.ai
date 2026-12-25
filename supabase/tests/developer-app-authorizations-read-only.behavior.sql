-- ============================================================================
-- Behavioral proof: a person's own database session reads their app grants
-- and writes none (migration 914, decided 2026-12-08).
--
-- `developer_app_authorizations.scopes_granted` is what every token of an app
-- may do for a person. 093 let the person's own session write their rows
-- (FOR ALL); every real write is the backend's, with the service role. Grants,
-- policies and cascades are not provable from SQL text, so this runs the real
-- privilege system.
--
-- WHAT IS PROVED:
--   1. The person reads their own grants and no one else's.
--   2. The person's session cannot insert a grant, change one's scopes,
--      revocation or spend cap, or delete one: refused by privilege, not
--      quietly matched to no row.
--   3. An app's owner still reads who authorized their app (093).
--   4. The service role (the backend) still writes every column.
--   5. A cascade still removes grants: the service role (the API's delete
--      route) deleting an app.
--   6. The person reads their app token and cannot change its grant type, so
--      an exchanged token never reads as a consent's (093's read-only policy
--      on the token table, unchanged).
--
-- Own uuid range ...-0000000d9141 upward.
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

-- P is the person; D develops the two apps; O is another person.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-0000000d9141', 'person@grants.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000d9142', 'developer@grants.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000d9143', 'other@grants.test', '{}', 'authenticated', 'authenticated');
INSERT INTO developer_apps (id, owner_user_id, name, redirect_uris, client_id, client_secret_hash) VALUES
  ('a0000000-0000-4000-8000-0000000d9141', '00000000-0000-4000-8000-0000000d9142', 'Grants app', ARRAY['https://grants.test/cb'], 'app_grants_one', 'x'),
  ('a0000000-0000-4000-8000-0000000d9142', '00000000-0000-4000-8000-0000000d9142', 'Second app', ARRAY['https://grants.test/cb2'], 'app_grants_two', 'x');
INSERT INTO developer_app_authorizations (id, app_id, user_id, scopes_granted) VALUES
  ('b0000000-0000-4000-8000-0000000d9141', 'a0000000-0000-4000-8000-0000000d9141', '00000000-0000-4000-8000-0000000d9141', ARRAY['jobs:read']),
  ('b0000000-0000-4000-8000-0000000d9142', 'a0000000-0000-4000-8000-0000000d9141', '00000000-0000-4000-8000-0000000d9143', ARRAY['jobs:read']),
  ('b0000000-0000-4000-8000-0000000d9143', 'a0000000-0000-4000-8000-0000000d9142', '00000000-0000-4000-8000-0000000d9141', ARRAY['jobs:read']);
-- A token the assertion exchange issued on the person's grant (migration 651).
INSERT INTO developer_app_tokens (id, authorization_id, token_hash, token_prefix, grant_type) VALUES
  ('c0000000-0000-4000-8000-0000000d9141', 'b0000000-0000-4000-8000-0000000d9141', 'hash-d9141', 'ndr_app_', 'urn:ietf:params:oauth:grant-type:jwt-bearer');

-- ------------------------------------------------------------ the person
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000d9141","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-0000000d9141';

-- 1. Reads their own grants, and only theirs.
SELECT pg_temp.assert_eq('the person reads their own grants',
  (SELECT string_agg(id::text, ',' ORDER BY id) FROM public.developer_app_authorizations),
  'b0000000-0000-4000-8000-0000000d9141,b0000000-0000-4000-8000-0000000d9143');

-- 2. Writes none.
DO $$ BEGIN
  UPDATE public.developer_app_authorizations SET scopes_granted = ARRAY['jobs:read', 'editor:read', 'editor:write']
   WHERE id = 'b0000000-0000-4000-8000-0000000d9141';
  RAISE EXCEPTION 'ASSERT FAIL: the person widened their own grant''s scopes';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  the person cannot change their grant''s scopes';
END $$;
DO $$ BEGIN
  UPDATE public.developer_app_authorizations SET revoked_at = now()
   WHERE id = 'b0000000-0000-4000-8000-0000000d9141';
  RAISE EXCEPTION 'ASSERT FAIL: the person revoked a grant through the database API';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  the person cannot revoke a grant directly (Connected apps does it through the API)';
END $$;
DO $$ BEGIN
  UPDATE public.developer_app_authorizations SET monthly_spend_cap_credits = 1
   WHERE id = 'b0000000-0000-4000-8000-0000000d9141';
  RAISE EXCEPTION 'ASSERT FAIL: the person set a spend cap through the database API';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  the person cannot set a spend cap directly (Connected instances does it through the API)';
END $$;
DO $$ BEGIN
  INSERT INTO public.developer_app_authorizations (app_id, user_id, scopes_granted)
  VALUES ('a0000000-0000-4000-8000-0000000d9142', '00000000-0000-4000-8000-0000000d9141', ARRAY['editor:read']);
  RAISE EXCEPTION 'ASSERT FAIL: the person inserted a grant';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  the person cannot insert a grant';
END $$;
DO $$ BEGIN
  DELETE FROM public.developer_app_authorizations WHERE id = 'b0000000-0000-4000-8000-0000000d9143';
  RAISE EXCEPTION 'ASSERT FAIL: the person deleted a grant';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  the person cannot delete a grant';
END $$;

-- 6. A token's grant type decides its consent-only scopes; the person reads
--    their token and cannot make an exchanged one read as a consent's (093
--    gives the token table a read policy only).
SELECT pg_temp.assert_eq('the person reads their token',
  (SELECT grant_type FROM public.developer_app_tokens WHERE id = 'c0000000-0000-4000-8000-0000000d9141'),
  'urn:ietf:params:oauth:grant-type:jwt-bearer');
DO $$ DECLARE changed integer; BEGIN
  UPDATE public.developer_app_tokens SET grant_type = NULL WHERE id = 'c0000000-0000-4000-8000-0000000d9141';
  GET DIAGNOSTICS changed = ROW_COUNT;
  PERFORM pg_temp.assert_eq('the person''s update of their token''s grant type matches no row', changed::text, '0');
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  the person''s update of their token''s grant type is refused by privilege';
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq('an exchanged token stays an exchanged token',
  (SELECT grant_type FROM public.developer_app_tokens WHERE id = 'c0000000-0000-4000-8000-0000000d9141'),
  'urn:ietf:params:oauth:grant-type:jwt-bearer');

SELECT pg_temp.assert_eq('the grant the person tried to change is as the backend wrote it',
  (SELECT array_to_string(scopes_granted, ' ') || '|' || (revoked_at IS NULL)::text || '|' || coalesce(monthly_spend_cap_credits::text, 'none')
     FROM public.developer_app_authorizations WHERE id = 'b0000000-0000-4000-8000-0000000d9141'),
  'jobs:read|true|none');

DO $$ BEGIN
  PERFORM pg_temp.assert_eq('authenticated holds no INSERT on the grants', has_table_privilege('authenticated', 'public.developer_app_authorizations', 'INSERT')::text, 'false');
  PERFORM pg_temp.assert_eq('authenticated holds no UPDATE on the grants', has_table_privilege('authenticated', 'public.developer_app_authorizations', 'UPDATE')::text, 'false');
  PERFORM pg_temp.assert_eq('authenticated holds no DELETE on the grants', has_table_privilege('authenticated', 'public.developer_app_authorizations', 'DELETE')::text, 'false');
  PERFORM pg_temp.assert_eq('anon holds no INSERT on the grants', has_table_privilege('anon', 'public.developer_app_authorizations', 'INSERT')::text, 'false');
  PERFORM pg_temp.assert_eq('anon holds no UPDATE on the grants', has_table_privilege('anon', 'public.developer_app_authorizations', 'UPDATE')::text, 'false');
  PERFORM pg_temp.assert_eq('anon holds no DELETE on the grants', has_table_privilege('anon', 'public.developer_app_authorizations', 'DELETE')::text, 'false');
  PERFORM pg_temp.assert_eq('authenticated still reads the grants', has_table_privilege('authenticated', 'public.developer_app_authorizations', 'SELECT')::text, 'true');
  -- A write policy that names a browser role may only be the service role's:
  -- each of its expressions (USING, and WITH CHECK where it has one; an
  -- INSERT policy has only WITH CHECK, since 926 writes one per action) asks
  -- for the service role.
  PERFORM pg_temp.assert_eq('no write policy on the grants names a browser role',
    (SELECT count(*)::text FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'developer_app_authorizations'
        AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
        AND (roles && ARRAY['authenticated', 'anon', 'public']::name[])
        AND (coalesce(qual, with_check) IS NULL
             OR coalesce(qual, '') NOT LIKE '%service_role%' AND qual IS NOT NULL
             OR coalesce(with_check, '') NOT LIKE '%service_role%' AND with_check IS NOT NULL)), '0');
END $$;

-- ------------------------------------------------------- the app's owner
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000d9142","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-0000000d9142';

-- 3. Still reads who authorized their app.
SELECT pg_temp.assert_eq('the app''s owner reads who authorized the first app',
  (SELECT count(*)::text FROM public.developer_app_authorizations WHERE app_id = 'a0000000-0000-4000-8000-0000000d9141'), '2');
DO $$ BEGIN
  UPDATE public.developer_app_authorizations SET scopes_granted = ARRAY['jobs:read', 'editor:write']
   WHERE app_id = 'a0000000-0000-4000-8000-0000000d9141';
  RAISE EXCEPTION 'ASSERT FAIL: the app''s owner widened grants of their app';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  the app''s owner cannot change a grant of their app';
END $$;
RESET ROLE;

-- 5. Deleting an app still removes its grants. The API's delete route does it
--    with the service role; people hold no write on the apps (992).
SET LOCAL ROLE service_role;
DELETE FROM public.developer_apps WHERE id = 'a0000000-0000-4000-8000-0000000d9142';
RESET ROLE;
SELECT pg_temp.assert_eq('a deleted app''s grants are gone with it',
  (SELECT count(*)::text FROM public.developer_app_authorizations WHERE app_id = 'a0000000-0000-4000-8000-0000000d9142'), '0');

-- ------------------------------------------------------- the service role
SET LOCAL ROLE service_role;

-- 4. The backend writes every column, as before.
INSERT INTO public.developer_app_authorizations (id, app_id, user_id, scopes_granted)
VALUES ('b0000000-0000-4000-8000-0000000d9144', 'a0000000-0000-4000-8000-0000000d9141', '00000000-0000-4000-8000-0000000d9142', ARRAY['jobs:read']);
UPDATE public.developer_app_authorizations
   SET scopes_granted = ARRAY['jobs:read', 'editor:read'], monthly_spend_cap_credits = 500
 WHERE id = 'b0000000-0000-4000-8000-0000000d9141';
UPDATE public.developer_app_authorizations SET revoked_at = now()
 WHERE id = 'b0000000-0000-4000-8000-0000000d9142';
DELETE FROM public.developer_app_authorizations WHERE id = 'b0000000-0000-4000-8000-0000000d9144';
RESET ROLE;

SELECT pg_temp.assert_eq('the service role''s writes landed',
  (SELECT string_agg(id::text || '=' || array_to_string(scopes_granted, ' ') || '/' || coalesce(monthly_spend_cap_credits::text, '-') || '/' || (revoked_at IS NOT NULL)::text, ',' ORDER BY id)
     FROM public.developer_app_authorizations WHERE app_id = 'a0000000-0000-4000-8000-0000000d9141'),
  'b0000000-0000-4000-8000-0000000d9141=jobs:read editor:read/500/false,b0000000-0000-4000-8000-0000000d9142=jobs:read/-/true');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
