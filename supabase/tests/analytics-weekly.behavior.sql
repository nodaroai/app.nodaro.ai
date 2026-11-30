-- ============================================================================
-- Behavioral proof: what the weekly summary reads (migration 874).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000080201 upward).
--
-- What it pins:
--   a page's name   - host and path, every id in it as one and no name somebody
--                     gave an organization or an app, no address and nothing too
--                     long to be a page's own; what is the editor.
--   visits          - per account: how long, how long in the editor, the page
--                     most of the time went to, the last page; nothing from a
--                     non-production host, from before or after the range, or
--                     of somebody without an account; a page at a time.
--   failed in a row - the longest streak of attempts (never of a step of another
--                     run or of what a component runs inside; a workflow's runs
--                     are one; a message to the assistant is none), broken by one
--                     that came out well; whether they ran, by their own doing, or
--                     visited after it.
--   checkouts       - who opened one and has not paid.
--   failed runs     - newest first, only the accounts asked for or everyone a
--                     finding is about, as the model and kind they were, and how
--                     many there are in all.
--   a timeline      - everything of one account in order, a page at a time,
--                     without any title or text of its own; the last thing each
--                     did.
--   a kept week     - written again in place of itself, its people with it, the
--                    moment it was posted kept; a page of a finding's people by
--                    group and by source; the first few of every finding.
--   and that nobody but the server may ask.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/analytics-weekly.behavior.sql mig-test:/tmp/t.sql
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

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000080201', 'aw-one@aw.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000080202', 'aw-two@aw.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000080203', 'aw-three@aw.test', '{}', 'authenticated', 'authenticated');

-- ── A page's name ───────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('a page is its host and path, with every id as one',
  concat_ws(' ',
    public.analytics_page_key('app.nodaro.ai', '/projects/00000000-0000-4000-8000-0000000802aa/workflows/00000000-0000-4000-8000-0000000802bb'),
    public.analytics_page_key('app.nodaro.ai', '/projects/…/workflows/…'),
    public.analytics_page_key('nodaro.ai', '/blog/2026/'),
    public.analytics_page_key('nodaro.ai', '/')),
  'app.nodaro.ai/projects/:id/workflows/:id app.nodaro.ai/projects/:id/workflows/:id nodaro.ai/blog/:id nodaro.ai/');
SELECT pg_temp.assert_eq('a name somebody gave is left out',
  concat_ws(' ',
    public.analytics_page_key('app.nodaro.ai', '/org/acme-ltd/members'),
    public.analytics_page_key('app.nodaro.ai', '/App/my-app'),
    public.analytics_page_key('app.nodaro.ai', '/apps')),
  'app.nodaro.ai/org/:name/members app.nodaro.ai/App/:name app.nodaro.ai/apps');
SELECT pg_temp.assert_eq('and so is an address, and what is too long to be a page''s own',
  concat_ws(' ',
    public.analytics_page_key('app.nodaro.ai', '/u/dana@example.com/works'),
    public.analytics_page_key('app.nodaro.ai', '/u/dana%40example.com'),
    public.analytics_page_key('nodaro.ai', '/blog/how-to-make-a-video-of-your-product-in-a-minute-or-less'),
    public.analytics_page_key('nodaro.ai', '/join/' || repeat('k', 61) || '/now')),
  'app.nodaro.ai/u/:id/works app.nodaro.ai/u/:id nodaro.ai/blog/how-to-make-a-video-of-your-product-in-a-minute-or-less nodaro.ai/join/:id/now');
SELECT pg_temp.assert_eq('the editor is the editor',
  concat_ws(' ', public.analytics_is_editor('/projects/…/workflows/…'), public.analytics_is_editor('/editor/…'), public.analytics_is_editor('/projects/…'), public.analytics_is_editor('/pricing')),
  't t f f');

-- ── Visits ──────────────────────────────────────────────────────────────────
INSERT INTO public.visitor_sessions (id, visitor_id, user_id, started_at, last_seen_at, site, landing_path, channel) VALUES
  -- Ten minutes on the pricing page, then forty in the editor.
  ('00000000-0000-4000-8000-000000080211', '00000000-0000-4000-8000-000000080251', '00000000-0000-4000-8000-000000080201', '2026-11-17T10:00:00Z', '2026-11-17T10:50:00Z', 'app.nodaro.ai', '/pricing', 'direct'),
  ('00000000-0000-4000-8000-000000080212', '00000000-0000-4000-8000-000000080251', '00000000-0000-4000-8000-000000080201', '2026-11-19T10:00:00Z', '2026-11-19T10:05:00Z', 'app.nodaro.ai', '/', 'direct'),
  -- Before the range, after it, on the staging host, and of nobody.
  ('00000000-0000-4000-8000-000000080213', '00000000-0000-4000-8000-000000080251', '00000000-0000-4000-8000-000000080201', '2026-11-15T10:00:00Z', '2026-11-15T12:00:00Z', 'app.nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000080214', '00000000-0000-4000-8000-000000080251', '00000000-0000-4000-8000-000000080201', '2026-11-23T00:00:00Z', '2026-11-23T02:00:00Z', 'app.nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000080215', '00000000-0000-4000-8000-000000080251', '00000000-0000-4000-8000-000000080201', '2026-11-18T10:00:00Z', '2026-11-18T12:00:00Z', 'next.app.nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000080216', '00000000-0000-4000-8000-000000080252', NULL, '2026-11-18T10:00:00Z', '2026-11-18T12:00:00Z', 'nodaro.ai', '/', 'direct'),
  -- A browser whose clock says it stayed for days.
  ('00000000-0000-4000-8000-000000080217', '00000000-0000-4000-8000-000000080253', '00000000-0000-4000-8000-000000080202', '2026-11-18T10:00:00Z', '2026-11-21T10:00:00Z', 'nodaro.ai', '/', 'direct');
INSERT INTO public.pageviews (session_id, visitor_id, user_id, at, site, path, title) VALUES
  ('00000000-0000-4000-8000-000000080211', '00000000-0000-4000-8000-000000080251', '00000000-0000-4000-8000-000000080201', '2026-11-17T10:00:00Z', 'app.nodaro.ai', '/pricing', 'Pricing'),
  ('00000000-0000-4000-8000-000000080211', '00000000-0000-4000-8000-000000080251', '00000000-0000-4000-8000-000000080201', '2026-11-17T10:10:00Z', 'app.nodaro.ai', '/projects/…/workflows/…', 'a private name'),
  ('00000000-0000-4000-8000-000000080212', '00000000-0000-4000-8000-000000080251', '00000000-0000-4000-8000-000000080201', '2026-11-19T10:00:00Z', 'app.nodaro.ai', '/gallery', NULL);

CREATE FUNCTION pg_temp.visits() RETURNS text
LANGUAGE sql AS $$
  SELECT string_agg(concat_ws(',', right(v.user_id::text, 3), v.visits, v.seconds, v.editor_seconds, v.opened_editor, v.top_page, v.top_page_seconds, v.last_page), ' ' ORDER BY v.user_id)
  FROM public.analytics_week_visits('2026-11-16T00:00:00Z', '2026-11-23T00:00:00Z') v
  WHERE v.user_id::text LIKE '00000000-0000-4000-8000-0000000802%'
$$;
SELECT pg_temp.assert_eq('per account: how long, how long in the editor, where most of it went, the last page',
  pg_temp.visits(),
  '201,2,3300,2400,t,app.nodaro.ai/projects/:id/workflows/:id,2400,app.nodaro.ai/gallery 202,1,43200,0,f,0');
SELECT pg_temp.assert_eq('a page of accounts at a time, after the last one',
  (SELECT string_agg(right(v.user_id::text, 3), ' ') FROM public.analytics_week_visits('2026-11-16T00:00:00Z', '2026-11-23T00:00:00Z', '00000000-0000-4000-8000-000000080201', 1) v
   WHERE v.user_id::text LIKE '00000000-0000-4000-8000-0000000802%'), '202');

-- ── Failed in a row ─────────────────────────────────────────────────────────
INSERT INTO public.jobs (id, user_id, parent_job_id, status, job_type, provider, input_data, created_at, error_message) VALUES
  -- Two failed, one came out well, three failed: the longest streak is three.
  ('00000000-0000-4000-8000-000000080221', '00000000-0000-4000-8000-000000080201', NULL, 'failed', 'image-to-video', 'kie', '{"type": "generate-video", "resolvedModel": "model-a"}', '2026-11-17T10:20:00Z', 'the provider timed out'),
  ('00000000-0000-4000-8000-000000080222', '00000000-0000-4000-8000-000000080201', NULL, 'failed', 'image-to-video', 'kie', '{"type": "generate-video", "provider": "model-a"}', '2026-11-17T10:21:00Z', 'x'),
  ('00000000-0000-4000-8000-000000080223', '00000000-0000-4000-8000-000000080201', NULL, 'completed', 'generate-image', 'kie', '{"type": "generate-image"}', '2026-11-17T10:22:00Z', NULL),
  ('00000000-0000-4000-8000-000000080224', '00000000-0000-4000-8000-000000080201', NULL, 'failed', 'image-to-video', 'kie', '{"type": "generate-video", "resolvedModel": "model-a"}', '2026-11-17T10:23:00Z', 'x'),
  ('00000000-0000-4000-8000-000000080225', '00000000-0000-4000-8000-000000080201', NULL, 'failed', 'image-to-video', 'kie', '{"type": "generate-video", "resolvedModel": "model-a"}', '2026-11-17T10:24:00Z', 'x'),
  ('00000000-0000-4000-8000-000000080226', '00000000-0000-4000-8000-000000080201', NULL, 'failed', 'text-to-speech', NULL, '{}', '2026-11-17T10:25:00Z', repeat('e', 900)),
  -- Three failed steps of one run are one thing that failed, not three in a row.
  ('00000000-0000-4000-8000-000000080227', '00000000-0000-4000-8000-000000080202', NULL, 'failed', 'workflow', NULL, '{}', '2026-11-18T10:00:00Z', 'x'),
  ('00000000-0000-4000-8000-000000080228', '00000000-0000-4000-8000-000000080202', '00000000-0000-4000-8000-000000080227', 'failed', 'generate-image', NULL, '{}', '2026-11-18T10:00:01Z', 'x'),
  ('00000000-0000-4000-8000-000000080229', '00000000-0000-4000-8000-000000080202', '00000000-0000-4000-8000-000000080227', 'failed', 'generate-image', NULL, '{}', '2026-11-18T10:00:02Z', 'x'),
  -- Three in a row, and then nothing.
  ('00000000-0000-4000-8000-00000008022a', '00000000-0000-4000-8000-000000080203', NULL, 'failed', 'generate-image', NULL, '{}', '2026-11-18T11:00:00Z', 'x'),
  ('00000000-0000-4000-8000-00000008022b', '00000000-0000-4000-8000-000000080203', NULL, 'failed', 'generate-image', NULL, '{}', '2026-11-18T11:01:00Z', 'x'),
  ('00000000-0000-4000-8000-00000008022c', '00000000-0000-4000-8000-000000080203', NULL, 'failed', 'generate-image', NULL, '{}', '2026-11-18T11:02:00Z', 'x');

-- A workflow whose three runs failed is one attempt that failed.
INSERT INTO public.projects (id, user_id, name) VALUES ('00000000-0000-4000-8000-000000080241', '00000000-0000-4000-8000-000000080202', 'aw');
INSERT INTO public.workflows (id, project_id, user_id, name, created_at) VALUES
  ('00000000-0000-4000-8000-000000080242', '00000000-0000-4000-8000-000000080241', '00000000-0000-4000-8000-000000080202', 'aw', '2026-10-01T00:00:00Z');
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status) VALUES
  ('00000000-0000-4000-8000-000000080243', '00000000-0000-4000-8000-000000080242', '00000000-0000-4000-8000-000000080202', 'failed');
INSERT INTO public.jobs (id, user_id, status, job_type, input_data, created_at, error_message, workflow_execution_id) VALUES
  ('00000000-0000-4000-8000-00000008022d', '00000000-0000-4000-8000-000000080202', 'failed', 'generate-image', '{}', '2026-11-18T12:00:00Z', 'x', '00000000-0000-4000-8000-000000080243'),
  ('00000000-0000-4000-8000-00000008022e', '00000000-0000-4000-8000-000000080202', 'failed', 'generate-image', '{}', '2026-11-18T12:00:01Z', 'x', '00000000-0000-4000-8000-000000080243'),
  ('00000000-0000-4000-8000-00000008022f', '00000000-0000-4000-8000-000000080202', 'failed', 'generate-image', '{}', '2026-11-18T12:00:02Z', 'x', '00000000-0000-4000-8000-000000080243');

-- A fourth account: a component that failed three times, with a step inside each that worked, and three messages to the
-- assistant between them; after that, only what a schedule ran.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000080204', 'aw-four@aw.test', '{}', 'authenticated', 'authenticated');
INSERT INTO public.projects (id, user_id, name) VALUES ('00000000-0000-4000-8000-000000080261', '00000000-0000-4000-8000-000000080204', 'aw');
INSERT INTO public.workflows (id, project_id, user_id, name, created_at, settings) VALUES
  ('00000000-0000-4000-8000-000000080262', '00000000-0000-4000-8000-000000080261', '00000000-0000-4000-8000-000000080204', 'aw', '2026-11-18T13:30:00Z', '{}'),
  ('00000000-0000-4000-8000-000000080263', '00000000-0000-4000-8000-000000080261', '00000000-0000-4000-8000-000000080204', 'the demo', '2026-11-18T13:31:00Z', '{"demoSeed":true}');
INSERT INTO public.copilot_threads (id, user_id, workflow_id, user_turn_count) VALUES
  ('00000000-0000-4000-8000-000000080264', '00000000-0000-4000-8000-000000080204', '00000000-0000-4000-8000-000000080262', 3);
INSERT INTO public.jobs (id, user_id, status, job_type, source, provider_kind, input_data, created_at)
SELECT ('00000000-0000-4000-8000-0000000802' || k || n)::uuid, '00000000-0000-4000-8000-000000080204', CASE k WHEN 'a' THEN 'failed' ELSE 'completed' END,
       CASE k WHEN 'a' THEN 'component' END, 'web', CASE k WHEN 'b' THEN 'copilot-turn' END,
       CASE k WHEN 'a' THEN '{"type":"component"}' ELSE '{"feature":"workflow-copilot"}' END::jsonb,
       '2026-11-18T14:00:00Z'::timestamptz + make_interval(mins => 10 * n + CASE k WHEN 'a' THEN 0 ELSE 5 END)
FROM generate_series(1, 3) n, unnest(ARRAY['a', 'b']) k;
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status, created_at, trigger_type, is_component_execution)
SELECT ('00000000-0000-4000-8000-0000000802c' || n)::uuid, '00000000-0000-4000-8000-000000080262', '00000000-0000-4000-8000-000000080204', 'failed',
       '2026-11-18T14:00:01Z'::timestamptz + make_interval(mins => 10 * n), 'app_run', true
FROM generate_series(1, 3) n;
INSERT INTO public.jobs (id, user_id, status, job_type, source, workflow_execution_id, input_data, created_at)
SELECT ('00000000-0000-4000-8000-0000000802d' || n)::uuid, '00000000-0000-4000-8000-000000080204', 'completed', 'generate-image', 'internal', ('00000000-0000-4000-8000-0000000802c' || n)::uuid, '{"type":"generate-image"}',
       '2026-11-18T14:00:02Z'::timestamptz + make_interval(mins => 10 * n)
FROM generate_series(1, 3) n;
INSERT INTO public.copilot_turns (id, thread_id, user_id, status, model_id, job_id, started_at)
SELECT ('00000000-0000-4000-8000-0000000802e' || n)::uuid, '00000000-0000-4000-8000-000000080264', '00000000-0000-4000-8000-000000080204', CASE n WHEN 3 THEN 'failed' ELSE 'completed' END, 'model-a', ('00000000-0000-4000-8000-0000000802b' || n)::uuid,
       '2026-11-18T14:05:00Z'::timestamptz + make_interval(mins => 10 * n)
FROM generate_series(1, 3) n;
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status, created_at, trigger_type) VALUES
  ('00000000-0000-4000-8000-000000080265', '00000000-0000-4000-8000-000000080262', '00000000-0000-4000-8000-000000080204', 'failed', '2026-11-19T08:00:00Z', 'schedule');
INSERT INTO public.jobs (id, user_id, status, job_type, source, workflow_execution_id, input_data, created_at) VALUES
  ('00000000-0000-4000-8000-000000080266', '00000000-0000-4000-8000-000000080204', 'completed', 'generate-image', 'internal', '00000000-0000-4000-8000-000000080265', '{"type":"generate-image"}', '2026-11-19T08:00:01Z');

-- And a text of each component, which worked and says no run: only the component names it.
UPDATE public.workflow_executions e SET node_states = jsonb_build_object('n1', jsonb_build_object('jobId', ('00000000-0000-4000-8000-0000000802f' || right(e.id::text, 1))))
WHERE e.id::text LIKE '00000000-0000-4000-8000-0000000802c_';
INSERT INTO public.jobs (id, user_id, status, job_type, source, input_data, created_at)
SELECT ('00000000-0000-4000-8000-0000000802f' || n)::uuid, '00000000-0000-4000-8000-000000080204', 'completed', 'llm-chat', 'internal', '{"type":"llm-chat","node_id":"n1"}',
       '2026-11-18T14:00:03Z'::timestamptz + make_interval(mins => 10 * n)
FROM generate_series(1, 3) n;

SELECT pg_temp.assert_eq('the longest streak of attempts, and whether they came back after it',
  (SELECT string_agg(concat_ws(',', right(s ->> 'user_id', 3), s ->> 'failures', s ->> 'ran_again', s ->> 'came_back'), ' ' ORDER BY s ->> 'user_id')
   FROM jsonb_array_elements(public.analytics_week_streaks('2026-11-16T00:00:00Z', '2026-11-23T00:00:00Z')) s WHERE s ->> 'user_id' LIKE '00000000-0000-4000-8000-0000000802%'),
  '201,3,false,true 203,3,false,false 204,3,false,false');
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status, created_at, trigger_type) VALUES
  ('00000000-0000-4000-8000-000000080267', '00000000-0000-4000-8000-000000080262', '00000000-0000-4000-8000-000000080204', 'failed', '2026-11-20T08:00:00Z', 'manual');
SAVEPOINT by_hand;
DELETE FROM public.workflow_executions WHERE id = '00000000-0000-4000-8000-000000080267';
INSERT INTO public.pipelines (user_id, root_node_id, pipeline_type, activation_mode, mode, input_prompt, target_duration_seconds, format, created_at) VALUES
  ('00000000-0000-4000-8000-000000080204', 'n', 'story_to_video', 'interactive', 'auto', 'x', 10, 'short_film', '2026-11-20T08:00:00Z');
SELECT pg_temp.assert_eq('a film after it is running again',
  (SELECT string_agg(concat_ws(',', s ->> 'failures', s ->> 'ran_again'), ' ')
   FROM jsonb_array_elements(public.analytics_week_streaks('2026-11-16T00:00:00Z', '2026-11-23T00:00:00Z')) s WHERE s ->> 'user_id' = '00000000-0000-4000-8000-000000080204'),
  '3,true');
ROLLBACK TO SAVEPOINT by_hand;
SELECT pg_temp.assert_eq('a workflow run by hand after it is running again',
  (SELECT string_agg(concat_ws(',', s ->> 'failures', s ->> 'ran_again'), ' ')
   FROM jsonb_array_elements(public.analytics_week_streaks('2026-11-16T00:00:00Z', '2026-11-23T00:00:00Z')) s WHERE s ->> 'user_id' = '00000000-0000-4000-8000-000000080204'),
  '3,true');

-- ── Checkouts ───────────────────────────────────────────────────────────────
INSERT INTO public.journey_events (user_id, at, name, props) VALUES
  ('00000000-0000-4000-8000-000000080201', '2026-11-18T09:00:00Z', 'checkout_started', '{"variant": "pro"}'),
  ('00000000-0000-4000-8000-000000080202', '2026-11-18T09:00:00Z', 'checkout_started', '{}'),
  ('00000000-0000-4000-8000-000000080202', '2026-11-18T09:05:00Z', 'paid', '{"amount": "12", "currency": "usd"}'),
  ('00000000-0000-4000-8000-000000080203', '2026-11-10T09:00:00Z', 'checkout_started', '{}');
CREATE FUNCTION pg_temp.checkouts(p_until timestamptz) RETURNS text
LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(c ->> 'user_id', 3), ' '), '') FROM jsonb_array_elements(public.analytics_week_checkouts('2026-11-16T00:00:00Z', '2026-11-23T00:00:00Z', p_until)) c
  WHERE c ->> 'user_id' LIKE '00000000-0000-4000-8000-0000000802%'
$$;
SELECT pg_temp.assert_eq('who opened a checkout in the range and has not paid', pg_temp.checkouts('2026-11-23T00:00:00Z'), '201');
INSERT INTO public.journey_events (user_id, at, name, props) VALUES ('00000000-0000-4000-8000-000000080201', '2026-11-23T04:00:00Z', 'paid', '{}');
SELECT pg_temp.assert_eq('who paid since is not one of them', concat_ws('|', pg_temp.checkouts('2026-11-23T05:00:00Z'), pg_temp.checkouts('2026-11-23T00:00:00Z')), '|201');

-- ── Failed runs ─────────────────────────────────────────────────────────────
CREATE FUNCTION pg_temp.failed(p_limit integer) RETURNS jsonb
LANGUAGE sql AS $$ SELECT public.analytics_failed_runs('2026-11-16T00:00:00Z', '2026-11-23T00:00:00Z', ARRAY['00000000-0000-4000-8000-000000080201'::uuid], p_limit => p_limit) $$;
SELECT pg_temp.assert_eq('newest first, as the kind and model they were, steps of a run as well',
  (SELECT string_agg(concat_ws(',', right(r ->> 'id', 3), r ->> 'kind', r ->> 'model'), ' ' ORDER BY n) FROM jsonb_array_elements(pg_temp.failed(3) -> 'runs') WITH ORDINALITY x(r, n)),
  '226,text-to-speech,unknown 225,generate-video,model-a 224,generate-video,model-a');
SELECT pg_temp.assert_eq('how many there are in all, and no long error',
  concat_ws(' ', pg_temp.failed(3) ->> 'total', length(pg_temp.failed(1) #>> '{runs,0,error}')), '5 500');

-- ── A timeline ──────────────────────────────────────────────────────────────
-- As the night does, before it counts the days.
SELECT public.analytics_place_steps('2026-11-16', '2026-11-23');
CREATE FUNCTION pg_temp.timeline() RETURNS jsonb
LANGUAGE sql AS $$ SELECT public.analytics_person_timeline('00000000-0000-4000-8000-000000080201', '2026-11-17T00:00:00Z', '2026-11-18T10:00:00Z') $$;
SELECT pg_temp.assert_eq('everything of one account, in order',
  (SELECT string_agg(concat_ws(',', t ->> 'what', coalesce(t ->> 'name', t ->> 'kind'), t ->> 'status'), ' ' ORDER BY n) FROM jsonb_array_elements(pg_temp.timeline() -> 'things') WITH ORDINALITY x(t, n)),
  'page,app.nodaro.ai/pricing page,app.nodaro.ai/projects/:id/workflows/:id run,generate-video,failed run,generate-video,failed run,generate-image,completed run,generate-video,failed run,generate-video,failed run,text-to-speech,failed step,checkout_started');
SELECT pg_temp.assert_eq('a page of it at a time, the first one first',
  (SELECT concat_ws(' ', string_agg(concat_ws(',', t ->> 'what', t ->> 'status'), ' ' ORDER BY n), (SELECT x ->> 'total' FROM (SELECT public.analytics_person_timeline('00000000-0000-4000-8000-000000080201', '2026-11-17T00:00:00Z', '2026-11-18T10:00:00Z', 2, 1) AS x) y))
   FROM jsonb_array_elements(public.analytics_person_timeline('00000000-0000-4000-8000-000000080201', '2026-11-17T00:00:00Z', '2026-11-18T10:00:00Z', 2, 1) -> 'things') WITH ORDINALITY z(t, n)),
  'page run,failed 9');
SELECT pg_temp.assert_eq('without a title or anything it wrote',
  (pg_temp.timeline()::text LIKE '%private name%')::text, 'false');
SELECT pg_temp.assert_eq('a component as one run, a message to the assistant as itself, and no workflow the app made',
  (SELECT string_agg(concat_ws(',', t ->> 'what', t ->> 'kind', t ->> 'status', right(t ->> 'run', 2)), ' ' ORDER BY n)
   FROM jsonb_array_elements(public.analytics_person_timeline('00000000-0000-4000-8000-000000080204', '2026-11-18T13:00:00Z', '2026-11-18T14:20:00Z') -> 'things') WITH ORDINALITY x(t, n)),
  'workflow run,component,failed,a1 run,copilot-turn,completed,b1');
SELECT pg_temp.assert_eq('a message can be the last thing somebody did',
  (SELECT concat_ws(',', v ->> 'what', v ->> 'kind', v ->> 'status', right(v ->> 'run', 2)) FROM jsonb_each(public.analytics_last_things(ARRAY['00000000-0000-4000-8000-000000080204']::uuid[], '2026-11-18T00:00:00Z', '2026-11-18T23:00:00Z')) e(k, v)),
  'run,copilot-turn,failed,b3');
SELECT pg_temp.assert_eq('the last thing each did, and nothing for one that did nothing',
  (SELECT string_agg(concat_ws(',', right(k, 3), v ->> 'what', coalesce(v ->> 'name', v ->> 'kind')), ' ' ORDER BY k)
   FROM jsonb_each(public.analytics_last_things(ARRAY['00000000-0000-4000-8000-000000080201', '00000000-0000-4000-8000-000000080203', '00000000-0000-4000-8000-0000000802ff']::uuid[], '2026-11-16T00:00:00Z', '2026-11-19T00:00:00Z')) e(k, v)),
  '201,step,checkout_started 203,run,generate-image');

-- ── A kept week ─────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('a week is kept with the people of its findings',
  public.analytics_save_week('2026-11-16', '{"a": 1}', '{"en": {}}', 'model-a', '[
    {"finding": "left", "user_id": "00000000-0000-4000-8000-000000080201", "position": 1, "pattern": null, "detail": {"source": "direct"}},
    {"finding": "left", "user_id": "00000000-0000-4000-8000-000000080202", "position": 0, "pattern": "not-back", "detail": {"source": "direct"}},
    {"finding": "left", "user_id": "00000000-0000-4000-8000-000000080203", "position": 2, "pattern": "not-back", "detail": {"source": "organic-search:google"}},
    {"finding": "left", "user_id": "00000000-0000-4000-8000-0000000802ff", "position": 3, "detail": null},
    {"finding": "checkout", "user_id": "00000000-0000-4000-8000-000000080201", "position": 0, "detail": {}}
  ]')::text, '4');
SELECT pg_temp.assert_eq('the failed runs of everyone a finding is about',
  (SELECT concat_ws(' ', f ->> 'total', (SELECT string_agg(DISTINCT right(r ->> 'user_id', 3), ',') FROM jsonb_array_elements(f -> 'runs') r))
   FROM (SELECT public.analytics_failed_runs('2026-11-16T00:00:00Z', '2026-11-23T00:00:00Z', NULL, '2026-11-16', 'checkout') AS f) x),
  '5 201');
CREATE FUNCTION pg_temp.people(p jsonb) RETURNS text
LANGUAGE sql AS $$ SELECT concat_ws(' ', p ->> 'total', (SELECT string_agg(x ->> 'email', ' ' ORDER BY n) FROM jsonb_array_elements(p -> 'people') WITH ORDINALITY e(x, n))) $$;
SELECT pg_temp.assert_eq('in their order, a page at a time',
  pg_temp.people(public.analytics_week_people('2026-11-16', 'left', NULL, NULL, 2, 0)), '3 aw-two@aw.test aw-one@aw.test');
INSERT INTO public.user_consents (user_id, kind, status) VALUES
  ('00000000-0000-4000-8000-000000080202', 'marketing_email', 'granted'), ('00000000-0000-4000-8000-000000080201', 'marketing_email', 'withdrawn')
  ON CONFLICT (user_id, kind) DO UPDATE SET status = EXCLUDED.status;
SELECT pg_temp.assert_eq('whether each may be written to: only who said yes, and has not taken it back',
  (SELECT string_agg(concat_ws(' ', x ->> 'email', x ->> 'may_write'), ', ' ORDER BY n) FROM jsonb_array_elements(public.analytics_week_people('2026-11-16', 'left') -> 'people') WITH ORDINALITY e(x, n)),
  'aw-two@aw.test true, aw-one@aw.test false, aw-three@aw.test false');
SELECT pg_temp.assert_eq('only those of a group, or of a source',
  concat_ws(' | ', pg_temp.people(public.analytics_week_people('2026-11-16', 'left', 'not-back')), pg_temp.people(public.analytics_week_people('2026-11-16', 'left', NULL, 'direct'))),
  '2 aw-two@aw.test aw-three@aw.test | 2 aw-two@aw.test aw-one@aw.test');
SELECT pg_temp.assert_eq('with the sources there are',
  (public.analytics_week_people('2026-11-16', 'left') -> 'sources')::text, '[{"people": 2, "source": "direct"}, {"people": 1, "source": "organic-search:google"}]');
SELECT pg_temp.assert_eq('the first few of every finding',
  (SELECT string_agg(concat_ws(',', e ->> 'finding', e ->> 'email'), ' ' ORDER BY n) FROM jsonb_array_elements(public.analytics_week_examples('2026-11-16', 1)) WITH ORDINALITY x(e, n)),
  'checkout,aw-one@aw.test left,aw-two@aw.test');
UPDATE public.weekly_summaries SET posted_at = '2026-11-23T06:00:00Z' WHERE week = '2026-11-16';
SELECT public.analytics_save_week('2026-11-16', '{"a": 2}', NULL, NULL, '[{"finding": "left", "user_id": "00000000-0000-4000-8000-000000080202", "position": 0}]');
SELECT pg_temp.assert_eq('written again in place of itself, still posted',
  (SELECT concat_ws(' ', w.data ->> 'a', w.words IS NULL, w.posted_at IS NOT NULL, (SELECT count(*) FROM public.weekly_people p WHERE p.week = w.week)) FROM public.weekly_summaries w WHERE w.week = '2026-11-16'),
  '2 t t 1');
DELETE FROM public.profiles WHERE id = '00000000-0000-4000-8000-000000080202';
SELECT pg_temp.assert_eq('a person goes with the account',
  (SELECT count(*)::text FROM public.weekly_people WHERE week = '2026-11-16'), '0');

-- ── Who may ─────────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('only the server may ask',
  (SELECT concat_ws(' ', bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')), bool_or(has_function_privilege('authenticated', p.oid, 'EXECUTE')), bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE')))
   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname IN ('analytics_page_key', 'analytics_is_editor', 'analytics_week_visits', 'analytics_week_streaks', 'analytics_week_checkouts', 'analytics_failed_runs', 'analytics_person_timeline', 'analytics_last_things', 'analytics_save_week', 'analytics_week_people', 'analytics_week_examples')),
  'f f t');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
