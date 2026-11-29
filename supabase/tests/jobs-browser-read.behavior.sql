-- ============================================================================
-- Behavioral proof: what a browser role reads of `jobs` (migration 867).
--
-- Browser roles read only a job's id, owner and status, and only the jobs that
-- are theirs (an admin: every job's). A job's result comes through the API.
-- This runs the real privilege system and the real policies as each role, with
-- the JWT claims a signed-in browser carries:
--   - the owner reads id, user_id and status of their own job;
--   - any statement that names another column (a select, a filter, `*`) is
--     refused with 42501, for the owner and for an admin alike;
--   - another user's job is not visible at all, published or not;
--   - the restrictive policies still hide a deleted job from its owner;
--   - anon is refused outright;
--   - the service role still reads every column of every job.
--
-- Own uuid range ...-000000086701 upward.
--
-- Run locally: same recipe as supabase/tests/model-pricing-privacy.behavior.sql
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

-- Runs `stmt` as the current role and passes only when Postgres refuses it for
-- want of a privilege (SQLSTATE 42501). Anything else, including success, fails.
CREATE FUNCTION pg_temp.assert_refused(label text, stmt text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok  %', label;
    RETURN;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: the statement was not refused', label;
END $$;

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000086701', 'jbr-owner@jbr.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000086702', 'jbr-other@jbr.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000086703', 'jbr-admin@jbr.test', '{}', 'authenticated', 'authenticated');
SELECT pg_temp.assert_eq('profiles created by the auth trigger',
  (SELECT count(*)::text FROM profiles WHERE email LIKE '%@jbr.test'), '3');
UPDATE profiles SET role = 'admin' WHERE id = '00000000-0000-4000-8000-000000086703';

INSERT INTO projects (id, user_id, name) VALUES
  ('c0000000-0000-4000-8000-000000086701', '00000000-0000-4000-8000-000000086701', 'jbr owner project'),
  ('c0000000-0000-4000-8000-000000086702', '00000000-0000-4000-8000-000000086702', 'jbr other project');
INSERT INTO workflows (id, project_id, user_id, name) VALUES
  ('d0000000-0000-4000-8000-000000086701', 'c0000000-0000-4000-8000-000000086701', '00000000-0000-4000-8000-000000086701', 'jbr owner wf'),
  ('d0000000-0000-4000-8000-000000086702', 'c0000000-0000-4000-8000-000000086702', '00000000-0000-4000-8000-000000086702', 'jbr other wf');

-- 01: the owner's finished job. 02: another user's published, finished job.
-- 03: another user's private job. 04: the owner's job, deleted (in the Trash).
INSERT INTO jobs (id, workflow_id, user_id, status, is_public, job_type, output_data) VALUES
  ('f0000000-0000-4000-8000-000000086701', 'd0000000-0000-4000-8000-000000086701',
   '00000000-0000-4000-8000-000000086701', 'completed', false, 'generate-image', '{"imageUrl":"https://cdn.test/own.png"}'),
  ('f0000000-0000-4000-8000-000000086702', 'd0000000-0000-4000-8000-000000086702',
   '00000000-0000-4000-8000-000000086702', 'completed', true, 'generate-image', '{"imageUrl":"https://cdn.test/published.png"}'),
  ('f0000000-0000-4000-8000-000000086703', 'd0000000-0000-4000-8000-000000086702',
   '00000000-0000-4000-8000-000000086702', 'processing', false, 'generate-image', NULL);
INSERT INTO jobs (id, workflow_id, user_id, status, is_public, job_type, output_data, deleted_at) VALUES
  ('f0000000-0000-4000-8000-000000086704', 'd0000000-0000-4000-8000-000000086701',
   '00000000-0000-4000-8000-000000086701', 'completed', false, 'generate-image', '{"imageUrl":"https://cdn.test/trashed.png"}', now());

-- ------------------------------------------------------------------ the grant
SELECT pg_temp.assert_eq('authenticated may SELECT exactly {id, status, user_id} on jobs',
  (SELECT coalesce(string_agg(column_name, ',' ORDER BY column_name), '<none>')
     FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'jobs'
      AND has_column_privilege('authenticated', 'public.jobs', column_name, 'SELECT')),
  'id,status,user_id');
SELECT pg_temp.assert_eq('authenticated cannot SELECT jobs.output_data',
  has_column_privilege('authenticated', 'public.jobs', 'output_data', 'SELECT')::text, 'false');
SELECT pg_temp.assert_eq('anon may SELECT no column of jobs',
  (SELECT count(*)::text FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'jobs'
      AND has_column_privilege('anon', 'public.jobs', column_name, 'SELECT')), '0');

-- --------------------------------------------------------------- the policies
-- Permissive policies OR together, so a second permissive SELECT policy would
-- widen what a browser sees. The two restrictive ones are untouched.
SELECT pg_temp.assert_eq('jobs has exactly one permissive SELECT policy',
  (SELECT count(*)::text FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'jobs' AND cmd = 'SELECT' AND permissive = 'PERMISSIVE'), '1');
SELECT pg_temp.assert_eq('the deleted-job and restricted-job policies are still restrictive SELECT policies',
  (SELECT string_agg(policyname, ' | ' ORDER BY policyname) FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'jobs' AND cmd = 'SELECT' AND permissive = 'RESTRICTIVE'),
  'A deleted job is hidden | A restricted job is hidden');

-- ------------------------------------------------------------- as the owner
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000086701","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-000000086701';

SELECT pg_temp.assert_eq('the owner reads id, user_id and status of their own job',
  (SELECT id::text || '/' || user_id::text || '/' || status FROM jobs
    WHERE id = 'f0000000-0000-4000-8000-000000086701'),
  'f0000000-0000-4000-8000-000000086701/00000000-0000-4000-8000-000000086701/completed');
SELECT pg_temp.assert_eq('the owner sees only their own live job',
  (SELECT string_agg(id::text, ',' ORDER BY id) FROM jobs),
  'f0000000-0000-4000-8000-000000086701');
SELECT pg_temp.assert_eq('another user''s published, finished job is not visible',
  (SELECT count(*)::text FROM jobs WHERE id = 'f0000000-0000-4000-8000-000000086702'), '0');
SELECT pg_temp.assert_eq('another user''s private job is not visible',
  (SELECT count(*)::text FROM jobs WHERE id = 'f0000000-0000-4000-8000-000000086703'), '0');
SELECT pg_temp.assert_eq('the owner''s deleted job stays hidden (restrictive policy)',
  (SELECT count(*)::text FROM jobs WHERE id = 'f0000000-0000-4000-8000-000000086704'), '0');

SELECT pg_temp.assert_refused('the owner reading output_data of their own job is refused',
  $q$SELECT output_data FROM jobs WHERE id = 'f0000000-0000-4000-8000-000000086701'$q$);
SELECT pg_temp.assert_refused('a filter on output_data is refused',
  $q$SELECT id FROM jobs WHERE output_data IS NOT NULL$q$);
SELECT pg_temp.assert_refused('select * is refused',
  $q$SELECT * FROM jobs WHERE id = 'f0000000-0000-4000-8000-000000086701'$q$);
SELECT pg_temp.assert_refused('another column (input_data) is refused',
  $q$SELECT input_data FROM jobs WHERE id = 'f0000000-0000-4000-8000-000000086701'$q$);
RESET ROLE;

-- ------------------------------------------------------------- as an admin
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000086703","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-000000086703';

SELECT pg_temp.assert_eq('an admin still sees another user''s job (id and status)',
  (SELECT status FROM jobs WHERE id = 'f0000000-0000-4000-8000-000000086703'), 'processing');
SELECT pg_temp.assert_refused('an admin reading output_data is refused too',
  $q$SELECT output_data FROM jobs WHERE id = 'f0000000-0000-4000-8000-000000086703'$q$);
RESET ROLE;

-- ------------------------------------------------------------------ as anon
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claims = '{"role":"anon"}';
SET LOCAL request.jwt.claim.sub = '';
SELECT pg_temp.assert_refused('anon reading any column of jobs is refused',
  $q$SELECT id FROM jobs$q$);
RESET ROLE;

-- ------------------------------------------------------- as the service role
SET LOCAL ROLE service_role;
SELECT pg_temp.assert_eq('the service role reads output_data of every job',
  (SELECT string_agg(output_data->>'imageUrl', ',' ORDER BY id) FROM jobs
    WHERE id IN ('f0000000-0000-4000-8000-000000086701', 'f0000000-0000-4000-8000-000000086702',
                 'f0000000-0000-4000-8000-000000086704')),
  'https://cdn.test/own.png,https://cdn.test/published.png,https://cdn.test/trashed.png');
SELECT pg_temp.assert_eq('the service role sees all four jobs',
  (SELECT count(*)::text FROM jobs WHERE id::text LIKE 'f0000000-0000-4000-8000-00000008670_'), '4');
RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;

ROLLBACK;
