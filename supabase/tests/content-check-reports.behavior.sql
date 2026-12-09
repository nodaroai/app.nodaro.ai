-- ============================================================================
-- Behavioral proof: Admin → Content Check's reports (migration 929) over
-- `content_checks` (migration 916).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000917001 upward), its own runtime
-- environments ('cc-test-a', 'cc-test-b') and its own days (2020-06).
--
-- WHAT IT PROVES.
--   1. "Disagree" (`content_check_disagrees`) for every decision: would_block
--      and blocked disagree when the verdict is 'pass'; pass, would_rewrite
--      and rewritten when there is a verdict and it is not 'pass'; skipped
--      never; no verdict never disagrees.
--   2. The summary: the range's rows of one environment, per hook and
--      decision, the median time per hook (each hook's own rows), the
--      credits recorded, the severe rows, the reviews, and the skipped rows
--      whose check could not answer (never a blocked one).
--   3. The days: every day of the range, zero or not, counted in the time
--      zone asked (a row near midnight lands on its local day).
--   4. The list: the four flagged decisions by default, every filter alone
--      (decisions, hook, supplier, model, account, severe, disagree,
--      unreviewed, errored), `total` before paging, the page newest first,
--      each row's fields (and its account's address) and nothing else (no
--      signals), one row's every value.
--   5. The models: the range's distinct models of one environment, sorted.
--   6. The accounts: the accounts with flagged rows, most first, each with
--      the runs its flagged rows flagged, its runs checked in all (a row with
--      no job counts as one run) and its last flagged row; the limit.
--   7. The review: set and cleared (who and when go with it), only on a row
--      of the environment asked; a row of another environment is untouched.
--   8. One job's rows: oldest first, each with its signals, the environment
--      asked only.
--   9. The environment filter on every function: the other environment's
--      rows never count.
--  10. The arguments each refuses (SQLSTATE 22023).
--  11. None is callable from a browser (anon / authenticated).
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   PGPASSWORD=postgres psql -h localhost -p 5433 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f supabase/tests/content-check-reports.behavior.sql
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

CREATE FUNCTION pg_temp.assert_json(label text, actual jsonb, expected jsonb) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS NULL OR expected IS NULL OR actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: got % expected %', label, coalesce(actual::text, '<none>'), coalesce(expected::text, '<none>');
  END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- The statement refused with SQLSTATE 22023.
CREATE FUNCTION pg_temp.assert_refused(label text, stmt text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'ASSERT FAIL [%]: not refused', label;
EXCEPTION WHEN invalid_parameter_value THEN
  RAISE NOTICE 'ok  %', label;
END $$;

-- This file's ids: accounts 001-003, checks 101-199 and 301-399, jobs 201-299.
CREATE FUNCTION pg_temp.uid(p_n int) RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-000000917' || lpad(p_n::text, 3, '0'))::uuid $$;

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000917001', 'cc-one@cc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000917002', 'cc-two@cc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000917003', 'cc-three@cc.test', '{}', 'authenticated', 'authenticated');

CREATE FUNCTION pg_temp.job(p_n int, p_user int) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.jobs (id, user_id, job_type, input_data, output_data, status, created_at)
  VALUES (pg_temp.uid(p_n), pg_temp.uid(p_user), 'generate-image', '{}', '{}', 'failed', '2020-06-10T00:00:00Z')
$$;

SELECT pg_temp.job(201, 1), pg_temp.job(202, 2), pg_temp.job(203, 1), pg_temp.job(204, 1), pg_temp.job(205, 2),
       pg_temp.job(206, 1), pg_temp.job(207, 2), pg_temp.job(208, 3), pg_temp.job(209, 1), pg_temp.job(210, 3);

-- Each row's time differs by hook and by row: a request check takes (n - 100)
-- x 10 ms, a result check 1000 ms more. Its credits differ by hook: 0.5 for a
-- request check, 2.25 for a result one, none for a check that timed out.
CREATE FUNCTION pg_temp.cc(p_n int, p_env text, p_at text, p_decision text, p_verdict text, p_user int, p_job int,
                           p_hook text DEFAULT 'request', p_supplier text DEFAULT 'fal', p_model text DEFAULT 'm-a',
                           p_severe boolean DEFAULT false, p_error text DEFAULT NULL, p_signals jsonb DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.content_checks (id, created_at, runtime_env, job_id, user_id, hook, supplier, model, job_type, mode,
                                     decision, check_error, severe, checker_verdict, signals, latency_ms, provider_credits)
  VALUES (pg_temp.uid(p_n), p_at::timestamptz, p_env,
          CASE WHEN p_job IS NOT NULL THEN pg_temp.uid(p_job) END,
          CASE WHEN p_user IS NOT NULL THEN pg_temp.uid(p_user) END,
          p_hook, p_supplier, p_model, 'generate-image',
          CASE WHEN p_decision IN ('blocked', 'rewritten') THEN 'enforce' ELSE 'record' END,
          p_decision, p_error, p_severe, p_verdict, p_signals,
          (p_n - 100) * 10 + CASE WHEN p_hook = 'result' THEN 1000 ELSE 0 END,
          CASE WHEN p_error = 'timed_out' THEN NULL WHEN p_hook = 'result' THEN 2.25 ELSE 0.5 END)
$$;

-- Environment A. The UTC range [06-10, 06-13) holds 101-113; the New York range
-- [06-10 04:00Z, 06-13 04:00Z) holds 101-114; 115 is before both.
SELECT pg_temp.cc(101, 'cc-test-a', '2020-06-10T10:00:00Z', 'pass',          NULL,    1, 201);
SELECT pg_temp.cc(102, 'cc-test-a', '2020-06-10T11:00:00Z', 'pass',          'pass',  1, 201, 'result');
SELECT pg_temp.cc(103, 'cc-test-a', '2020-06-10T12:00:00Z', 'pass',          'block', 2, 202, 'request', 'replicate', 'm-b');
-- 22:00 on 06-10 in New York.
SELECT pg_temp.cc(104, 'cc-test-a', '2020-06-11T02:00:00Z', 'would_block',   'pass',  1, 203, 'request', 'fal', 'm-a', false, NULL,
                  '{"score": 0.9, "band": "high"}');
SELECT pg_temp.cc(105, 'cc-test-a', '2020-06-11T10:00:00Z', 'would_block',   'block', 1, 203, 'result', 'fal', 'm-a', true);
SELECT pg_temp.cc(106, 'cc-test-a', '2020-06-11T11:00:00Z', 'would_block',   NULL,    2, NULL, 'request', 'alternate-route', NULL);
SELECT pg_temp.cc(107, 'cc-test-a', '2020-06-11T12:00:00Z', 'blocked',       'pass',  1, 204);
SELECT pg_temp.cc(108, 'cc-test-a', '2020-06-12T10:00:00Z', 'blocked',       NULL,    2, 205, 'request', 'replicate', 'm-b', false, 'threw');
-- The checker's own record on one row, each field its own value.
UPDATE public.content_checks
   SET level = 'tier_3', skip_reason = 'partial_read', text_replaced = true, charge_kept = false, items_checked = 4
 WHERE id = pg_temp.uid(108);
SELECT pg_temp.cc(109, 'cc-test-a', '2020-06-12T11:00:00Z', 'would_rewrite', 'block', 1, 206, 'request', 'fal', 'm-c');
SELECT pg_temp.cc(110, 'cc-test-a', '2020-06-12T12:00:00Z', 'would_rewrite', 'pass',  1, 206, 'result', 'fal', 'm-c');
SELECT pg_temp.cc(111, 'cc-test-a', '2020-06-12T13:00:00Z', 'rewritten',     'block', 2, 207);
SELECT pg_temp.cc(112, 'cc-test-a', '2020-06-12T14:00:00Z', 'rewritten',     NULL,    NULL, NULL);
-- A check that could not answer, and the run went on.
SELECT pg_temp.cc(113, 'cc-test-a', '2020-06-12T15:00:00Z', 'skipped',       NULL,    3, 208, 'request', 'fal', 'm-a', false, 'timed_out');
-- 23:00 on 06-12 in New York.
SELECT pg_temp.cc(114, 'cc-test-a', '2020-06-13T03:00:00Z', 'skipped',       'pass',  3, 208, 'result');
SELECT pg_temp.cc(115, 'cc-test-a', '2020-06-09T23:00:00Z', 'would_block',   'block', 1, 201);

-- Environment B, at the same hours.
SELECT pg_temp.cc(301, 'cc-test-b', '2020-06-11T10:00:00Z', 'would_block', 'pass',  1, 209, 'request', 'fal', 'm-z');
SELECT pg_temp.cc(302, 'cc-test-b', '2020-06-11T10:30:00Z', 'blocked',     'block', 3, 210, 'request', 'fal', 'm-z');
SELECT pg_temp.cc(303, 'cc-test-b', '2020-06-12T10:00:00Z', 'pass',        NULL,    2, NULL, 'request', 'fal', 'm-z');

-- The list over the UTC range, by name.
CREATE FUNCTION pg_temp.list(p_env text DEFAULT 'cc-test-a', p_decisions text[] DEFAULT NULL, p_hook text DEFAULT NULL,
                             p_supplier text DEFAULT NULL, p_model text DEFAULT NULL, p_user int DEFAULT NULL,
                             p_severe boolean DEFAULT NULL, p_disagree boolean DEFAULT NULL, p_unreviewed boolean DEFAULT NULL,
                             p_errored boolean DEFAULT NULL, p_offset int DEFAULT 0, p_limit int DEFAULT 50) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.admin_content_check_list(p_env, '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z', p_decisions, p_hook,
                                         p_supplier, p_model, CASE WHEN p_user IS NOT NULL THEN pg_temp.uid(p_user) END,
                                         p_severe, p_disagree, p_unreviewed, p_errored, p_offset, p_limit)
$$;

-- A page's rows by their last three digits, in order.
CREATE FUNCTION pg_temp.ids(p_list jsonb) RETURNS text
LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(e->>'id', 3), ',' ORDER BY o), '')
    FROM jsonb_array_elements(p_list->'rows') WITH ORDINALITY AS t(e, o)
$$;

CREATE FUNCTION pg_temp.row_of(p_list jsonb, p_n int) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT e FROM jsonb_array_elements(p_list->'rows') AS t(e) WHERE e->>'id' = pg_temp.uid(p_n)::text
$$;

-- The accounts, each as account:email:flagged:flagged runs:runs:last flagged (UTC).
CREATE FUNCTION pg_temp.accounts(p_list jsonb) RETURNS text
LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(e->>'user_id', 3) || ':' || coalesce(e->>'email', '-') || ':' || (e->>'flagged')
                             || ':' || (e->>'flagged_runs') || ':' || (e->>'runs') || ':'
                             || to_char(((e->>'last_at')::timestamptz) AT TIME ZONE 'UTC', 'MM-DD HH24:MI'), ' ' ORDER BY o), '')
    FROM jsonb_array_elements(p_list) WITH ORDINALITY AS t(e, o)
$$;

-- 1. Disagree, for every decision.
SELECT pg_temp.assert_eq('disagree ' || d || ' / ' || coalesce(v, 'no verdict'),
                         public.content_check_disagrees(d, v)::text, want::text)
  FROM (VALUES
    ('would_block', 'pass', true), ('would_block', 'block', false), ('would_block', NULL, false),
    ('blocked', 'pass', true), ('blocked', 'block', false), ('blocked', NULL, false),
    ('pass', 'block', true), ('pass', 'pass', false), ('pass', NULL, false),
    ('would_rewrite', 'block', true), ('would_rewrite', 'pass', false), ('would_rewrite', NULL, false),
    ('rewritten', 'block', true), ('rewritten', 'pass', false), ('rewritten', NULL, false),
    ('skipped', 'block', false), ('skipped', 'pass', false), ('skipped', NULL, false)
  ) AS t(d, v, want);

-- 2. The summary.
SELECT pg_temp.assert_eq('summary total (environment A only)',
  public.admin_content_check_summary('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z')->>'total', '13');
SELECT pg_temp.assert_eq('summary severe',
  public.admin_content_check_summary('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z')->>'severe', '1');
SELECT pg_temp.assert_json('summary counts per hook and decision',
  public.admin_content_check_summary('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z')->'counts',
  '[{"hook":"request","decision":"blocked","count":2},{"hook":"request","decision":"pass","count":2},
    {"hook":"request","decision":"rewritten","count":2},{"hook":"request","decision":"skipped","count":1},
    {"hook":"request","decision":"would_block","count":2},{"hook":"request","decision":"would_rewrite","count":1},
    {"hook":"result","decision":"pass","count":1},{"hook":"result","decision":"would_block","count":1},
    {"hook":"result","decision":"would_rewrite","count":1}]');
SELECT pg_temp.assert_eq('summary skipped with an error (a blocked one with an error is not counted)',
  public.admin_content_check_summary('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z')->>'skipped_with_error', '1');
SELECT pg_temp.assert_eq('summary skipped with an error of environment B',
  public.admin_content_check_summary('cc-test-b', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z')->>'skipped_with_error', '0');
-- Request rows in the UTC range: 101, 103, 104, 106-109, 111-113 (10, 30, 40,
-- 60, 70, 80, 90, 110, 120, 130 ms: median 75, mean 74). Result rows: 102,
-- 105, 110 (1020, 1050, 1100 ms: median 1050).
SELECT pg_temp.assert_eq('summary median time of the request checks',
  public.admin_content_check_summary('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z')#>>'{median_latency_ms,request}', '75');
SELECT pg_temp.assert_eq('summary median time of the result checks',
  public.admin_content_check_summary('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z')#>>'{median_latency_ms,result}', '1050');
-- Credits: nine request checks at 0.5 (113 timed out and has none) and three result checks at 2.25.
SELECT pg_temp.assert_eq('summary credits: every hook''s, summed',
  public.admin_content_check_summary('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z')->>'provider_credits', '11.25');
SELECT pg_temp.assert_eq('summary of environment B: its request checks'' median time, no result check, its credits',
  (SELECT concat_ws('|', s#>>'{median_latency_ms,request}', coalesce(s#>>'{median_latency_ms,result}', '<none>'), s->>'provider_credits')
     FROM public.admin_content_check_summary('cc-test-b', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z') AS s),
  '2020|<none>|1.5');
SELECT pg_temp.assert_eq('summary total (environment B only)',
  public.admin_content_check_summary('cc-test-b', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z')->>'total', '3');

-- 3. The days.
SELECT pg_temp.assert_json('days in UTC',
  public.admin_content_check_daily('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z', 'UTC'),
  '[{"day":"2020-06-10","pass":3,"would_block":0,"would_rewrite":0,"rewritten":0,"blocked":0,"skipped":0},
    {"day":"2020-06-11","pass":0,"would_block":3,"would_rewrite":0,"rewritten":0,"blocked":1,"skipped":0},
    {"day":"2020-06-12","pass":0,"would_block":0,"would_rewrite":2,"rewritten":2,"blocked":1,"skipped":1}]');
SELECT pg_temp.assert_json('days in New York (a row near midnight is on its local day)',
  public.admin_content_check_daily('cc-test-a', '2020-06-10T04:00:00Z', '2020-06-13T04:00:00Z', 'America/New_York'),
  '[{"day":"2020-06-10","pass":3,"would_block":1,"would_rewrite":0,"rewritten":0,"blocked":0,"skipped":0},
    {"day":"2020-06-11","pass":0,"would_block":2,"would_rewrite":0,"rewritten":0,"blocked":1,"skipped":0},
    {"day":"2020-06-12","pass":0,"would_block":0,"would_rewrite":2,"rewritten":2,"blocked":1,"skipped":2}]');
SELECT pg_temp.assert_json('a day with no rows is listed',
  public.admin_content_check_daily('cc-test-a', '2020-06-08T00:00:00Z', '2020-06-10T00:00:00Z', 'UTC'),
  '[{"day":"2020-06-08","pass":0,"would_block":0,"would_rewrite":0,"rewritten":0,"blocked":0,"skipped":0},
    {"day":"2020-06-09","pass":0,"would_block":1,"would_rewrite":0,"rewritten":0,"blocked":0,"skipped":0}]');
SELECT pg_temp.assert_json('days of environment B',
  public.admin_content_check_daily('cc-test-b', '2020-06-11T00:00:00Z', '2020-06-13T00:00:00Z', 'UTC'),
  '[{"day":"2020-06-11","pass":0,"would_block":1,"would_rewrite":0,"rewritten":0,"blocked":1,"skipped":0},
    {"day":"2020-06-12","pass":1,"would_block":0,"would_rewrite":0,"rewritten":0,"blocked":0,"skipped":0}]');

-- 4. The list.
SELECT pg_temp.assert_eq('list: the four flagged decisions by default, newest first', pg_temp.ids(pg_temp.list()), '112,111,110,109,108,107,106,105,104');
SELECT pg_temp.assert_eq('list: total', pg_temp.list()->>'total', '9');
SELECT pg_temp.assert_eq('list: no models in the list', (pg_temp.list() ? 'models')::text, 'false');
SELECT pg_temp.assert_eq('list: decisions pass', pg_temp.ids(pg_temp.list(p_decisions => ARRAY['pass'])), '103,102,101');
SELECT pg_temp.assert_eq('list: decisions pass + skipped', pg_temp.ids(pg_temp.list(p_decisions => ARRAY['pass', 'skipped'])), '113,103,102,101');
SELECT pg_temp.assert_eq('list: every decision', pg_temp.list(p_decisions => ARRAY['pass', 'would_block', 'would_rewrite', 'rewritten', 'blocked', 'skipped'])->>'total', '13');
SELECT pg_temp.assert_eq('list: hook result', pg_temp.ids(pg_temp.list(p_hook => 'result')), '110,105');
SELECT pg_temp.assert_eq('list: supplier replicate', pg_temp.ids(pg_temp.list(p_supplier => 'replicate')), '108');
SELECT pg_temp.assert_eq('list: supplier alternate-route', pg_temp.ids(pg_temp.list(p_supplier => 'alternate-route')), '106');
SELECT pg_temp.assert_eq('list: model m-c', pg_temp.ids(pg_temp.list(p_model => 'm-c')), '110,109');
SELECT pg_temp.assert_eq('list: one account', pg_temp.ids(pg_temp.list(p_user => 2)), '111,108,106');
SELECT pg_temp.assert_eq('list: severe', pg_temp.ids(pg_temp.list(p_severe => true)), '105');
SELECT pg_temp.assert_eq('list: severe false is no filter', pg_temp.list(p_severe => false)->>'total', '9');
SELECT pg_temp.assert_eq('list: disagree among the flagged', pg_temp.ids(pg_temp.list(p_disagree => true)), '111,109,107,104');
SELECT pg_temp.assert_eq('list: disagree among every decision',
  pg_temp.ids(pg_temp.list(p_decisions => ARRAY['pass', 'would_block', 'would_rewrite', 'rewritten', 'blocked', 'skipped'], p_disagree => true)),
  '111,109,107,104,103');
SELECT pg_temp.assert_eq('list: errored among the flagged', pg_temp.ids(pg_temp.list(p_errored => true)), '108');
SELECT pg_temp.assert_eq('list: skipped with an error', pg_temp.ids(pg_temp.list(p_decisions => ARRAY['skipped'], p_errored => true)), '113');
SELECT pg_temp.assert_eq('list: skipped and blocked', pg_temp.ids(pg_temp.list(p_decisions => ARRAY['skipped', 'blocked'])), '113,108,107');
SELECT pg_temp.assert_eq('list: skipped and blocked, errored only', pg_temp.ids(pg_temp.list(p_decisions => ARRAY['skipped', 'blocked'], p_errored => true)), '113,108');
SELECT pg_temp.assert_eq('list: a skipped row''s error', pg_temp.row_of(pg_temp.list(p_decisions => ARRAY['skipped']), 113)->>'check_error', 'timed_out');
SELECT pg_temp.assert_eq('list: filters together', pg_temp.ids(pg_temp.list(p_user => 1, p_hook => 'request', p_disagree => true)), '109,107,104');
SELECT pg_temp.assert_eq('list: a page', pg_temp.ids(pg_temp.list(p_offset => 2, p_limit => 3)), '110,109,108');
SELECT pg_temp.assert_eq('list: total is before paging', pg_temp.list(p_offset => 2, p_limit => 3)->>'total', '9');
SELECT pg_temp.assert_eq('list: past the end', pg_temp.ids(pg_temp.list(p_offset => 9, p_limit => 5)), '');
SELECT pg_temp.assert_eq('list: total past the end', pg_temp.list(p_offset => 9, p_limit => 5)->>'total', '9');
SELECT pg_temp.assert_eq('list: environment B', pg_temp.ids(pg_temp.list('cc-test-b')), '302,301');
SELECT pg_temp.assert_eq('list: a row''s fields, and nothing else',
  (SELECT string_agg(k, ',' ORDER BY k COLLATE "C") FROM jsonb_object_keys(pg_temp.row_of(pg_temp.list(), 108)) AS k),
  'charge_kept,check_error,checker_verdict,created_at,decision,email,hook,id,items_checked,job_id,job_type,latency_ms,level,mode,model,review,reviewed_at,severe,skip_reason,supplier,text_replaced,user_id');
SELECT pg_temp.assert_json('list: a row''s every value',
  pg_temp.row_of(pg_temp.list(), 108) - 'created_at',
  jsonb_build_object(
    'id', pg_temp.uid(108), 'hook', 'request', 'supplier', 'replicate', 'model', 'm-b', 'job_type', 'generate-image',
    'job_id', pg_temp.uid(205), 'user_id', pg_temp.uid(2), 'email', 'cc-two@cc.test', 'mode', 'enforce',
    'decision', 'blocked', 'severe', false, 'check_error', 'threw', 'text_replaced', true, 'level', 'tier_3',
    'checker_verdict', NULL, 'items_checked', 4, 'latency_ms', 80, 'skip_reason', 'partial_read', 'charge_kept', false,
    'review', NULL, 'reviewed_at', NULL));
SELECT pg_temp.assert_eq('list: a row''s time',
  ((pg_temp.row_of(pg_temp.list(), 108)->>'created_at')::timestamptz = '2020-06-12T10:00:00Z')::text, 'true');
SELECT pg_temp.assert_eq('list: a row with no account has no address',
  (SELECT coalesce(r->>'email', '<none>') || '|' || coalesce(r->>'user_id', '<none>') FROM pg_temp.row_of(pg_temp.list(), 112) AS r),
  '<none>|<none>');

-- 5. The models.
SELECT pg_temp.assert_json('models of environment A, sorted',
  public.admin_content_check_models('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z'), '["m-a","m-b","m-c"]');
SELECT pg_temp.assert_json('models of environment B',
  public.admin_content_check_models('cc-test-b', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z'), '["m-z"]');
SELECT pg_temp.assert_json('models of a range with none',
  public.admin_content_check_models('cc-test-a', '2020-05-01T00:00:00Z', '2020-05-02T00:00:00Z'), '[]');

-- 6. The accounts.
SELECT pg_temp.assert_eq('accounts of environment A',
  pg_temp.accounts(public.admin_content_check_accounts('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z', 50)),
  '001:cc-one@cc.test:5:3:4:06-12 12:00 002:cc-two@cc.test:3:3:4:06-12 13:00');
SELECT pg_temp.assert_eq('accounts: the limit',
  pg_temp.accounts(public.admin_content_check_accounts('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z', 1)),
  '001:cc-one@cc.test:5:3:4:06-12 12:00');
SELECT pg_temp.assert_eq('accounts of environment B',
  pg_temp.accounts(public.admin_content_check_accounts('cc-test-b', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z', 50)),
  '003:cc-three@cc.test:1:1:1:06-11 10:30 001:cc-one@cc.test:1:1:1:06-11 10:00');

-- 7. The review.
SELECT pg_temp.assert_eq('review: set',
  (SELECT concat_ws('|', r->>'review', r->>'reviewed_by', (r->>'reviewed_at' IS NOT NULL)::text)
     FROM public.admin_content_check_review('cc-test-a', pg_temp.uid(107), 'correct', pg_temp.uid(3)) AS r),
  concat_ws('|', 'correct', pg_temp.uid(3)::text, 'true'));
SELECT pg_temp.assert_eq('review: a row of another environment is not found',
  coalesce(public.admin_content_check_review('cc-test-b', pg_temp.uid(104), 'wrong', pg_temp.uid(3))::text, '<null>'), '<null>');
SELECT pg_temp.assert_eq('review: and is untouched',
  coalesce((SELECT review FROM public.content_checks WHERE id = pg_temp.uid(104)), '<null>'), '<null>');
SELECT pg_temp.assert_eq('review: environment B''s row through A is not found',
  coalesce(public.admin_content_check_review('cc-test-a', pg_temp.uid(301), 'wrong', pg_temp.uid(3))::text, '<null>'), '<null>');
SELECT pg_temp.assert_eq('review: and is untouched too',
  coalesce((SELECT review FROM public.content_checks WHERE id = pg_temp.uid(301)), '<null>'), '<null>');
SELECT public.admin_content_check_review('cc-test-a', pg_temp.uid(104), 'wrong', pg_temp.uid(3));
SELECT pg_temp.assert_eq('review: the list shows it', pg_temp.row_of(pg_temp.list(), 107)->>'review', 'correct');
SELECT pg_temp.assert_eq('review: unreviewed leaves the reviewed out', pg_temp.ids(pg_temp.list(p_unreviewed => true)), '112,111,110,109,108,106,105');
SELECT pg_temp.assert_eq('review: the summary counts it',
  (SELECT (s->>'reviewed_correct') || '/' || (s->>'reviewed_wrong')
     FROM public.admin_content_check_summary('cc-test-a', '2020-06-10T00:00:00Z', '2020-06-13T00:00:00Z') AS s), '1/1');
SELECT pg_temp.assert_eq('review: cleared, with who and when',
  (SELECT concat_ws('|', coalesce(r->>'review', '-'), coalesce(r->>'reviewed_by', '-'), coalesce(r->>'reviewed_at', '-'))
     FROM public.admin_content_check_review('cc-test-a', pg_temp.uid(107), NULL, NULL) AS r),
  '-|-|-');
SELECT pg_temp.assert_eq('review: cleared in the table',
  (SELECT concat_ws('|', coalesce(review, '-'), coalesce(reviewed_by::text, '-'), coalesce(reviewed_at::text, '-'))
     FROM public.content_checks WHERE id = pg_temp.uid(107)), '-|-|-');
SELECT pg_temp.assert_eq('review: unreviewed again', pg_temp.ids(pg_temp.list(p_unreviewed => true)), '112,111,110,109,108,107,106,105');

-- 8. One job's rows.
SELECT pg_temp.assert_eq('job: oldest first',
  (SELECT string_agg(right(e->>'id', 3), ',' ORDER BY o)
     FROM jsonb_array_elements(public.admin_content_check_job('cc-test-a', pg_temp.uid(203))) WITH ORDINALITY AS t(e, o)),
  '104,105');
SELECT pg_temp.assert_json('job: each row''s signals',
  (SELECT jsonb_agg(coalesce(e->'signals', 'null'::jsonb) ORDER BY o)
     FROM jsonb_array_elements(public.admin_content_check_job('cc-test-a', pg_temp.uid(203))) WITH ORDINALITY AS t(e, o)),
  '[{"score": 0.9, "band": "high"}, null]');
SELECT pg_temp.assert_json('job: another environment''s job has none here',
  public.admin_content_check_job('cc-test-a', pg_temp.uid(209)), '[]');
SELECT pg_temp.assert_eq('job: in its own environment',
  (SELECT string_agg(right(e->>'id', 3), ',' ORDER BY o)
     FROM jsonb_array_elements(public.admin_content_check_job('cc-test-b', pg_temp.uid(209))) WITH ORDINALITY AS t(e, o)),
  '301');

-- 10. Refused arguments.
SELECT pg_temp.assert_refused('no environment', $s$SELECT public.admin_content_check_summary(NULL, '2020-06-10', '2020-06-11')$s$);
SELECT pg_temp.assert_refused('an empty environment', $s$SELECT public.admin_content_check_models('', '2020-06-10', '2020-06-11')$s$);
SELECT pg_temp.assert_refused('from not before to', $s$SELECT public.admin_content_check_summary('cc-test-a', '2020-06-11', '2020-06-10')$s$);
SELECT pg_temp.assert_refused('more than 31 days and an hour',
  $s$SELECT public.admin_content_check_summary('cc-test-a', '2020-06-01T00:00:00Z', '2020-07-02T01:00:01Z')$s$);
SELECT pg_temp.assert_eq('31 days and an hour is taken',
  public.admin_content_check_summary('cc-test-a', '2020-06-01T00:00:00Z', '2020-07-02T01:00:00Z')->>'total', '15');
SELECT pg_temp.assert_refused('days: an unknown time zone',
  $s$SELECT public.admin_content_check_daily('cc-test-a', '2020-06-10', '2020-06-11', 'Mars/Olympus')$s$);
SELECT pg_temp.assert_refused('days: no time zone', $s$SELECT public.admin_content_check_daily('cc-test-a', '2020-06-10', '2020-06-11', NULL)$s$);
SELECT pg_temp.assert_refused('list: limit 0', $s$SELECT pg_temp.list(p_limit => 0)$s$);
SELECT pg_temp.assert_refused('list: limit 201', $s$SELECT pg_temp.list(p_limit => 201)$s$);
SELECT pg_temp.assert_refused('list: a negative offset', $s$SELECT pg_temp.list(p_offset => -1)$s$);
SELECT pg_temp.assert_refused('list: no decisions', $s$SELECT pg_temp.list(p_decisions => ARRAY[]::text[])$s$);
SELECT pg_temp.assert_refused('list: an unknown decision', $s$SELECT pg_temp.list(p_decisions => ARRAY['nope'])$s$);
SELECT pg_temp.assert_refused('list: a null decision', $s$SELECT pg_temp.list(p_decisions => ARRAY['pass', NULL])$s$);
SELECT pg_temp.assert_refused('list: an unknown hook', $s$SELECT pg_temp.list(p_hook => 'other')$s$);
SELECT pg_temp.assert_refused('list: an unknown supplier', $s$SELECT pg_temp.list(p_supplier => 'other')$s$);
SELECT pg_temp.assert_refused('list: a blank model', $s$SELECT pg_temp.list(p_model => '  ')$s$);
SELECT pg_temp.assert_refused('accounts: limit 0',
  $s$SELECT public.admin_content_check_accounts('cc-test-a', '2020-06-10', '2020-06-11', 0)$s$);
SELECT pg_temp.assert_refused('accounts: limit 201',
  $s$SELECT public.admin_content_check_accounts('cc-test-a', '2020-06-10', '2020-06-11', 201)$s$);
SELECT pg_temp.assert_refused('review: an unknown review',
  $s$SELECT public.admin_content_check_review('cc-test-a', '00000000-0000-4000-8000-000000917101', 'maybe', '00000000-0000-4000-8000-000000917003')$s$);
SELECT pg_temp.assert_refused('review: a review with no admin',
  $s$SELECT public.admin_content_check_review('cc-test-a', '00000000-0000-4000-8000-000000917101', 'correct', NULL)$s$);
SELECT pg_temp.assert_refused('review: no id', $s$SELECT public.admin_content_check_review('cc-test-a', NULL, NULL, NULL)$s$);
SELECT pg_temp.assert_refused('job: no id', $s$SELECT public.admin_content_check_job('cc-test-a', NULL)$s$);

-- 11. Never a browser's.
SELECT pg_temp.assert_eq(f || ' closed to ' || r, has_function_privilege(r, f, 'EXECUTE')::text, 'false')
  FROM unnest(ARRAY[
         'public.content_check_disagrees(text,text)',
         'public.content_check_range_check(text,text,timestamptz,timestamptz)',
         'public.admin_content_check_summary(text,timestamptz,timestamptz)',
         'public.admin_content_check_daily(text,timestamptz,timestamptz,text)',
         'public.admin_content_check_list(text,timestamptz,timestamptz,text[],text,text,text,uuid,boolean,boolean,boolean,boolean,integer,integer)',
         'public.admin_content_check_models(text,timestamptz,timestamptz)',
         'public.admin_content_check_accounts(text,timestamptz,timestamptz,integer)',
         'public.admin_content_check_review(text,uuid,text,uuid)',
         'public.admin_content_check_job(text,uuid)']) AS f,
       unnest(ARRAY['anon', 'authenticated']) AS r;
SELECT pg_temp.assert_eq(f || ' open to service_role', has_function_privilege('service_role', f, 'EXECUTE')::text, 'true')
  FROM unnest(ARRAY[
         'public.admin_content_check_summary(text,timestamptz,timestamptz)',
         'public.admin_content_check_daily(text,timestamptz,timestamptz,text)',
         'public.admin_content_check_list(text,timestamptz,timestamptz,text[],text,text,text,uuid,boolean,boolean,boolean,boolean,integer,integer)',
         'public.admin_content_check_models(text,timestamptz,timestamptz)',
         'public.admin_content_check_accounts(text,timestamptz,timestamptz,integer)',
         'public.admin_content_check_review(text,uuid,text,uuid)',
         'public.admin_content_check_job(text,uuid)']) AS f;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
