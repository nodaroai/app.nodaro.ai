-- ============================================================================
-- Behavioral proof: the texts a content check sent in place of a request's
-- own (migration 933, `content_check_sent_texts`).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000933001 upward).
--
-- WHAT IT PROVES.
--   1. The table is the server's alone: RLS on, no policy, no privilege for
--      anon or authenticated (not even SELECT), every privilege for the
--      service role; a signed-in browser reading it is refused.
--   2. Its shape: one row per check (the check's id is the key), a job named,
--      an environment named, 1 to 8 texts in an array, nothing else.
--   3. It goes with what it belongs to: deleting the job deletes its rows,
--      and so does deleting the check's own row (which a job's deletion
--      itself leaves, with no job).
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/content-check-sent-texts.behavior.sql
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

-- The statement refused by a CHECK (or a NOT NULL, or a missing parent row).
CREATE FUNCTION pg_temp.assert_refused(label text, stmt text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'ASSERT FAIL [%]: not refused', label;
EXCEPTION WHEN check_violation OR not_null_violation OR foreign_key_violation OR unique_violation THEN
  RAISE NOTICE 'ok  %', label;
END $$;

-- This file's ids: the account 001, jobs 101-199, checks 201-299.
CREATE FUNCTION pg_temp.uid(p_n int) RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-000000933' || lpad(p_n::text, 3, '0'))::uuid $$;

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000933001', 'sent-texts@cc.test', '{}', 'authenticated', 'authenticated');

CREATE FUNCTION pg_temp.job(p_n int) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.jobs (id, user_id, job_type, input_data, output_data, status, created_at)
  VALUES (pg_temp.uid(p_n), pg_temp.uid(1), 'generate-image', '{"prompt": "a storm at sea"}', '{}', 'completed', '2020-06-10T00:00:00Z')
$$;

CREATE FUNCTION pg_temp.check_row(p_n int, p_job int) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.content_checks (id, runtime_env, job_id, user_id, hook, supplier, mode, decision, text_replaced)
  VALUES (pg_temp.uid(p_n), 'sent-test', pg_temp.uid(p_job), pg_temp.uid(1), 'request', 'fal', 'enforce', 'rewritten', true)
$$;

CREATE FUNCTION pg_temp.sent(p_check int, p_job int) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.content_check_sent_texts (check_id, job_id, runtime_env, texts)
  VALUES (pg_temp.uid(p_check), pg_temp.uid(p_job), 'sent-test',
          '[{"role": "prompt", "text": "a breeze at sea", "replaced": true, "cut": false}]')
$$;

SELECT pg_temp.job(101), pg_temp.job(102), pg_temp.job(103);
SELECT pg_temp.check_row(201, 101), pg_temp.check_row(202, 102), pg_temp.check_row(203, 103), pg_temp.check_row(204, 103);

-- ---------------------------------------------------------------------------
-- 1. The server's alone.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('RLS is on',
  (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.content_check_sent_texts'::regclass), 'true');
SELECT pg_temp.assert_eq('no policy opens it',
  (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public' AND tablename = 'content_check_sent_texts'), '0');
SELECT pg_temp.assert_eq('no privilege of any kind for anon or authenticated',
  (SELECT string_agg(r || ':' || p, ', ' ORDER BY r, p)
     FROM unnest(ARRAY['anon', 'authenticated']) AS r,
          unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) AS p
    WHERE has_table_privilege(r, 'public.content_check_sent_texts', p)),
  NULL);
SELECT pg_temp.assert_eq('no column of it is granted to a browser role either',
  (SELECT count(*)::text FROM information_schema.column_privileges
    WHERE table_schema = 'public' AND table_name = 'content_check_sent_texts' AND grantee IN ('anon', 'authenticated', 'PUBLIC')),
  '0');
SELECT pg_temp.assert_eq('the service role reads and writes it',
  (SELECT string_agg(p, ', ' ORDER BY p)
     FROM unnest(ARRAY['SELECT', 'INSERT', 'DELETE']) AS p
    WHERE has_table_privilege('service_role', 'public.content_check_sent_texts', p)),
  'DELETE, INSERT, SELECT');

SELECT pg_temp.sent(201, 101);

-- A signed-in browser asking for them, its own job's included, is refused.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000933001","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-000000933001';
DO $$ BEGIN
  PERFORM 1 FROM public.content_check_sent_texts;
  RAISE EXCEPTION 'ASSERT FAIL: a signed-in browser read the texts as sent';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  a signed-in browser cannot read the texts as sent, even of its own job';
END $$;
DO $$ BEGIN
  INSERT INTO public.content_check_sent_texts (check_id, job_id, runtime_env, texts)
    VALUES ('00000000-0000-4000-8000-000000933202', '00000000-0000-4000-8000-000000933102', 'sent-test', '[{"text": "x"}]');
  RAISE EXCEPTION 'ASSERT FAIL: a signed-in browser wrote a text as sent';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  a signed-in browser cannot write one either';
END $$;
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 2. Its shape.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_eq('the columns, and nothing else',
  (SELECT string_agg(column_name::text, ',' ORDER BY ordinal_position) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'content_check_sent_texts'),
  'check_id,job_id,created_at,runtime_env,texts');
SELECT pg_temp.assert_refused('one row per check',
  $s$SELECT pg_temp.sent(201, 101)$s$);
SELECT pg_temp.assert_refused('a check that is not recorded',
  $s$INSERT INTO public.content_check_sent_texts (check_id, job_id, runtime_env, texts)
     VALUES (pg_temp.uid(299), pg_temp.uid(101), 'sent-test', '[{"text": "x"}]')$s$);
SELECT pg_temp.assert_refused('a job that does not exist',
  $s$INSERT INTO public.content_check_sent_texts (check_id, job_id, runtime_env, texts)
     VALUES (pg_temp.uid(202), pg_temp.uid(199), 'sent-test', '[{"text": "x"}]')$s$);
SELECT pg_temp.assert_refused('no job',
  $s$INSERT INTO public.content_check_sent_texts (check_id, runtime_env, texts) VALUES (pg_temp.uid(202), 'sent-test', '[{"text": "x"}]')$s$);
SELECT pg_temp.assert_refused('no environment',
  $s$INSERT INTO public.content_check_sent_texts (check_id, job_id, runtime_env, texts) VALUES (pg_temp.uid(202), pg_temp.uid(102), '', '[{"text": "x"}]')$s$);
SELECT pg_temp.assert_refused('texts that are not a list',
  $s$INSERT INTO public.content_check_sent_texts (check_id, job_id, runtime_env, texts) VALUES (pg_temp.uid(202), pg_temp.uid(102), 'sent-test', '{"text": "x"}')$s$);
SELECT pg_temp.assert_refused('an empty list',
  $s$INSERT INTO public.content_check_sent_texts (check_id, job_id, runtime_env, texts) VALUES (pg_temp.uid(202), pg_temp.uid(102), 'sent-test', '[]')$s$);
SELECT pg_temp.assert_refused('more than 8 texts',
  $s$INSERT INTO public.content_check_sent_texts (check_id, job_id, runtime_env, texts)
     VALUES (pg_temp.uid(202), pg_temp.uid(102), 'sent-test', (SELECT jsonb_agg(jsonb_build_object('text', g)) FROM generate_series(1, 9) AS g))$s$);
INSERT INTO public.content_check_sent_texts (check_id, job_id, runtime_env, texts)
  VALUES (pg_temp.uid(202), pg_temp.uid(102), 'sent-test', (SELECT jsonb_agg(jsonb_build_object('text', g)) FROM generate_series(1, 8) AS g));
SELECT pg_temp.assert_eq('8 texts are kept',
  (SELECT jsonb_array_length(texts)::text FROM public.content_check_sent_texts WHERE check_id = pg_temp.uid(202)), '8');

-- ---------------------------------------------------------------------------
-- 3. It goes with what it belongs to.
-- ---------------------------------------------------------------------------
SELECT pg_temp.sent(203, 103), pg_temp.sent(204, 103);
DELETE FROM public.jobs WHERE id = pg_temp.uid(103);
SELECT pg_temp.assert_eq('a job deleted for good takes its texts as sent with it',
  (SELECT count(*)::text FROM public.content_check_sent_texts WHERE job_id = pg_temp.uid(103)), '0');
SELECT pg_temp.assert_eq('...while its checks stay, with no job (their own rule)',
  (SELECT string_agg(coalesce(job_id::text, '<none>'), ',') FROM public.content_checks WHERE id IN (pg_temp.uid(203), pg_temp.uid(204))),
  '<none>,<none>');

DELETE FROM public.content_checks WHERE id = pg_temp.uid(201);
SELECT pg_temp.assert_eq('a check''s row deleted takes the texts it sent with it',
  (SELECT count(*)::text FROM public.content_check_sent_texts WHERE check_id = pg_temp.uid(201)), '0');
SELECT pg_temp.assert_eq('...and nothing of another check',
  (SELECT count(*)::text FROM public.content_check_sent_texts WHERE check_id = pg_temp.uid(202)), '1');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
