-- ============================================================================
-- Behavioral proof: a customer's day and a model's day (migrations 870, 871, 875-879 and 993).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000079901 upward) and days of its own
-- (June 2019), so nothing that is there already is counted.
--
-- What it pins:
--   a result          - a run that is not a step of another run; a step's cost
--                       counts, the step does not. Nor is what a component or an
--                       episode tool runs inside, nor a message to the assistant.
--   asking            - what the account asked for itself: a run, a workflow or a
--                       film; not what a schedule started, nor a step the server
--                       made, nor a message. Also when what it asked for was
--                       deleted before its day was counted.
--   a server's step   - that says no run: a result where it says which step it was,
--                       is a component or an episode tool, or was made at its time,
--                       not where the inside of another run names it, and never an
--                       attempt. What says none of it is a step of something else.
--                       Asked for where an app of ours says so.
--   the streak        - how many of the day's last attempts failed in a row:
--                       one that worked ends it, one that was cancelled does not;
--                       all the runs of a workflow are one attempt.
--   the wait          - the queue's own figure where there is one, else until
--                       it started; a start two hours later is no wait.
--   credits           - what settled, never what was only held or given back;
--                       and of them, what no organization paid for.
--   cost              - runs, the assistant's messages (once, also when the run
--                       that holds their credits says it too) and the films' calls.
--   early steps       - a share, a workflow, one from a template, an invitation;
--                       not a workflow the app made by itself.
--   visits            - each with how long it lasted, to its last activity; not
--                       to a non-production host, and not somebody else's.
--   counting again    - the same numbers, new ones for a run that ended since,
--                       and a day that is gone from the source stays, while what
--                       is not of its runs goes on being counted.
--   a deleted run     - is still counted, by its customer's day and its model's:
--                       with what it was counted as and nothing of what was in
--                       it; with its account gone, without it and by its day;
--                       where days are not counted, it is not kept at all. A
--                       request that was refused is no run and is not kept; what
--                       may still be refused is not counted either. A film is
--                       the same.
--   a pack of tools   - is asked for and no result: its tools are.
--   what is added up  - only what a row can have cost: no negative, no "NaN", and
--                       no sum that a day cannot hold, of costs or of visits, so
--                       nobody can stop the count; and no signed-in account writes
--                       a model call.
--   a deleted workflow, - and a film: their runs are counted as before, and the
--                       messages and model calls that went with them too.
--   a deleted account - its days go; the address of one the mailing tool was told
--                       something of waits until it is taken back there, and no
--                       longer than 30 days.
--   a model's day     - per lane, kind, model and kind of account, and a run
--                       filed again under the model it was resolved to; what the
--                       app does not have is "other"; a month's cost, by kind of
--                       account.
--   and that nobody but the server may read or count them.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/analytics-facts.behavior.sql mig-test:/tmp/t.sql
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

CREATE FUNCTION pg_temp.count_days() RETURNS integer
LANGUAGE sql AS $$
  SELECT public.analytics_place_steps('2019-06-01', '2019-06-10');
  SELECT public.analytics_refresh_customer_days('2019-06-01', '2019-06-10', ARRAY['generate-image'], ARRAY['image-to-video'], ARRAY['text-to-speech'])
$$;

CREATE FUNCTION pg_temp.day_of(p_user text, p_day date) RETURNS public.customer_days
LANGUAGE sql AS $$ SELECT c FROM public.customer_days c WHERE c.user_id = p_user::uuid AND c.day = p_day $$;

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000079901', 'af-a@af.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000079902', 'af-b@af.test', '{}', 'authenticated', 'authenticated');

-- 3 June: an image, a video, then two failures around a cancelled run; a step of another run.
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, started_at, lane_wait_ms, provider_cost, provider_kind, parent_job_id, input_data) VALUES
  ('00000000-0000-4000-8000-000000079911', '00000000-0000-4000-8000-000000079901', 'completed', 'generate-image', '2019-06-03T08:00:00Z', '2019-06-03T08:00:05Z', 2000, 0.10, 'kie-standard', NULL, '{"type":"generate-image","provider":"flux"}'),
  ('00000000-0000-4000-8000-000000079912', '00000000-0000-4000-8000-000000079901', 'completed', 'image-to-video', '2019-06-03T09:00:00Z', '2019-06-03T09:00:10Z', 0, 0.50, 'kie-standard', NULL, '{"type":"image-to-video","provider":"kling"}'),
  ('00000000-0000-4000-8000-000000079913', '00000000-0000-4000-8000-000000079901', 'failed', 'generate-image', '2019-06-03T10:00:00Z', NULL, 0, NULL, 'pre-task', NULL, '{"type":"generate-image","provider":"flux"}'),
  ('00000000-0000-4000-8000-000000079914', '00000000-0000-4000-8000-000000079901', 'cancelled', 'generate-image', '2019-06-03T11:00:00Z', NULL, 0, NULL, 'pre-task', NULL, '{"type":"generate-image","provider":"flux"}'),
  ('00000000-0000-4000-8000-000000079915', '00000000-0000-4000-8000-000000079901', 'failed', 'generate-image', '2019-06-03T12:00:00Z', '2019-06-03T18:00:00Z', 0, 0.02, 'fal-request', NULL, '{"type":"generate-image","provider":"flux"}'),
  ('00000000-0000-4000-8000-000000079916', '00000000-0000-4000-8000-000000079901', 'completed', 'generate-image', '2019-06-03T08:30:00Z', NULL, 0, 0.05, 'kie-standard', '00000000-0000-4000-8000-000000079912', '{"type":"generate-image","provider":"flux"}'),
  -- The last minute of the day, and the first of the next.
  ('00000000-0000-4000-8000-000000079917', '00000000-0000-4000-8000-000000079902', 'completed', 'text-to-speech', '2019-06-04T23:59:59Z', NULL, 0, 0, 'elevenlabs-async', NULL, '{"type":"text-to-speech"}'),
  ('00000000-0000-4000-8000-000000079918', '00000000-0000-4000-8000-000000079902', 'processing', 'text-to-speech', '2019-06-05T00:00:00Z', NULL, 0, NULL, 'elevenlabs-async', NULL, '{"type":"text-to-speech"}');

INSERT INTO public.usage_logs (user_id, action, provider, credits_used, credits_charged, status, created_at, org_id) VALUES
  ('00000000-0000-4000-8000-000000079901', 'generate', 'kie', 50, 30, 'committed', '2019-06-03T08:00:00Z', NULL),
  ('00000000-0000-4000-8000-000000079901', 'generate', 'kie', 40, NULL, 'committed', '2019-06-03T09:00:00Z', '00000000-0000-4000-8000-000000079950'),
  ('00000000-0000-4000-8000-000000079901', 'generate', 'kie', 70, NULL, 'refunded', '2019-06-03T10:00:00Z', NULL),
  ('00000000-0000-4000-8000-000000079901', 'generate', 'kie', 90, NULL, 'reserved', '2019-06-03T11:00:00Z', NULL);

INSERT INTO public.projects (id, user_id, name) VALUES
  ('00000000-0000-4000-8000-000000079921', '00000000-0000-4000-8000-000000079901', 'af');
INSERT INTO public.workflows (id, project_id, user_id, name, created_at, template_id) VALUES
  ('00000000-0000-4000-8000-000000079922', '00000000-0000-4000-8000-000000079921', '00000000-0000-4000-8000-000000079901', 'one', '2019-06-03T13:00:00Z', NULL),
  ('00000000-0000-4000-8000-000000079923', '00000000-0000-4000-8000-000000079921', '00000000-0000-4000-8000-000000079901', 'two', '2019-06-03T14:00:00Z', NULL);

-- 2 June: a workflow that made one of its two results, one that made none of its three, and a run on its own.
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status, created_at) VALUES
  ('00000000-0000-4000-8000-000000079924', '00000000-0000-4000-8000-000000079922', '00000000-0000-4000-8000-000000079901', 'completed', '2019-06-02T08:00:00Z'),
  ('00000000-0000-4000-8000-000000079925', '00000000-0000-4000-8000-000000079922', '00000000-0000-4000-8000-000000079901', 'failed', '2019-06-02T09:00:00Z');
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, provider_kind, workflow_execution_id, input_data) VALUES
  ('00000000-0000-4000-8000-000000079a01', '00000000-0000-4000-8000-000000079901', 'completed', 'generate-image', '2019-06-02T08:00:00Z', 'kie-standard', '00000000-0000-4000-8000-000000079924', '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000079a02', '00000000-0000-4000-8000-000000079901', 'failed', 'image-to-video', '2019-06-02T08:10:00Z', 'kie-standard', '00000000-0000-4000-8000-000000079924', '{"type":"image-to-video"}'),
  ('00000000-0000-4000-8000-000000079a03', '00000000-0000-4000-8000-000000079901', 'failed', 'generate-image', '2019-06-02T09:00:00Z', 'kie-standard', '00000000-0000-4000-8000-000000079925', '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000079a04', '00000000-0000-4000-8000-000000079901', 'failed', 'generate-image', '2019-06-02T09:00:01Z', 'kie-standard', '00000000-0000-4000-8000-000000079925', '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000079a05', '00000000-0000-4000-8000-000000079901', 'failed', 'generate-image', '2019-06-02T09:00:02Z', 'kie-standard', '00000000-0000-4000-8000-000000079925', '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000079a06', '00000000-0000-4000-8000-000000079901', 'failed', 'generate-image', '2019-06-02T10:00:00Z', 'kie-standard', NULL, '{"type":"generate-image"}');
-- The second workflow's text, which worked: a step of it that does not say of which run it is.
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, input_data) VALUES
  ('00000000-0000-4000-8000-000000079a07', '00000000-0000-4000-8000-000000079901', 'completed', 'llm-chat', '2019-06-02T09:00:03Z', 'internal', '{"type":"llm-chat","node_id":"n2"}');

-- What the app made by itself: the demo, an assistant's hub and a conversation, and one the assistant was opened with and nothing was written to it.
INSERT INTO public.workflows (id, project_id, user_id, name, created_at, settings) VALUES
  ('00000000-0000-4000-8000-000000079926', '00000000-0000-4000-8000-000000079921', '00000000-0000-4000-8000-000000079901', 'demo', '2019-06-03T14:10:00Z', '{"demoSeed":true}'),
  ('00000000-0000-4000-8000-000000079927', '00000000-0000-4000-8000-000000079921', '00000000-0000-4000-8000-000000079901', 'hub', '2019-06-03T14:20:00Z', '{"mcpHub":{"month":"2019-06"}}'),
  ('00000000-0000-4000-8000-000000079928', '00000000-0000-4000-8000-000000079921', '00000000-0000-4000-8000-000000079901', 'chat', '2019-06-03T14:30:00Z', '{"mcpConversation":{},"viewport":{}}'),
  ('00000000-0000-4000-8000-000000079929', '00000000-0000-4000-8000-000000079921', '00000000-0000-4000-8000-000000079901', 'opened', '2019-06-03T14:40:00Z', '{}');
INSERT INTO public.copilot_threads (id, user_id, workflow_id, created_workflow) VALUES
  ('00000000-0000-4000-8000-00000007992a', '00000000-0000-4000-8000-000000079901', '00000000-0000-4000-8000-000000079929', true);

-- 1 June: a component and an episode tool that failed, each with a step inside it that worked and one that did not.
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, input_data) VALUES
  ('00000000-0000-4000-8000-000000079d01', '00000000-0000-4000-8000-000000079901', 'failed', 'component', '2019-06-01T08:00:00Z', 'web', '{"type":"component"}'),
  ('00000000-0000-4000-8000-000000079d02', '00000000-0000-4000-8000-000000079901', 'failed', 'tighten-episode', '2019-06-01T09:00:00Z', 'web', '{"type":"tighten-episode"}');
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status, created_at, trigger_type, is_component_execution, inline_graph, wrapper_job_id) VALUES
  ('00000000-0000-4000-8000-000000079d03', '00000000-0000-4000-8000-000000079922', '00000000-0000-4000-8000-000000079901', 'failed', '2019-06-01T08:00:01Z', 'app_run', true, NULL, '00000000-0000-4000-8000-000000079d01'),
  ('00000000-0000-4000-8000-000000079d04', NULL, '00000000-0000-4000-8000-000000079901', 'failed', '2019-06-01T09:00:01Z', 'use_case', false, '{}', '00000000-0000-4000-8000-000000079d02');
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, provider_cost, workflow_execution_id, input_data) VALUES
  ('00000000-0000-4000-8000-000000079d05', '00000000-0000-4000-8000-000000079901', 'completed', 'generate-image', '2019-06-01T08:00:02Z', 'internal', 0.01, '00000000-0000-4000-8000-000000079d03', '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000079d06', '00000000-0000-4000-8000-000000079901', 'failed', 'image-to-video', '2019-06-01T08:00:03Z', 'internal', 0, '00000000-0000-4000-8000-000000079d03', '{"type":"image-to-video"}'),
  ('00000000-0000-4000-8000-000000079d07', '00000000-0000-4000-8000-000000079901', 'completed', 'transcribe', '2019-06-01T09:00:02Z', 'internal', 0.02, '00000000-0000-4000-8000-000000079d04', '{"type":"transcribe"}');

-- And steps that say no run: one the component names, one of a list the episode tool names, and one the server passed on, which no run holds.
UPDATE public.workflow_executions SET node_states = '{"n9":{"status":"completed","jobId":"00000000-0000-4000-8000-000000079d08"}}' WHERE id = '00000000-0000-4000-8000-000000079d03';
UPDATE public.workflow_executions SET node_states = '{"n8":{"status":"completed","jobIds":["00000000-0000-4000-8000-000000079d0a","00000000-0000-4000-8000-000000079d09"]}}' WHERE id = '00000000-0000-4000-8000-000000079d04';
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, input_data) VALUES
  ('00000000-0000-4000-8000-000000079d08', '00000000-0000-4000-8000-000000079901', 'completed', 'llm-chat', '2019-06-01T08:00:04Z', 'internal', '{"type":"llm-chat","node_id":"n9"}'),
  ('00000000-0000-4000-8000-000000079d09', '00000000-0000-4000-8000-000000079901', 'completed', 'llm-chat', '2019-06-01T09:00:04Z', 'internal', '{"type":"llm-chat","node_id":"n8"}'),
  ('00000000-0000-4000-8000-000000079d0b', '00000000-0000-4000-8000-000000079901', 'completed', 'text-to-speech', '2019-06-01T09:30:00Z', 'internal', '{"type":"text-to-speech"}');

-- 9 June: what a schedule ran, a step the server made for it, and what an assistant ran in the time its runs said the server.
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status, created_at, trigger_type) VALUES
  ('00000000-0000-4000-8000-000000079e01', '00000000-0000-4000-8000-000000079922', '00000000-0000-4000-8000-000000079902', 'completed', '2019-06-09T08:00:00Z', 'schedule');
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, mcp_client, workflow_execution_id, input_data) VALUES
  ('00000000-0000-4000-8000-000000079e02', '00000000-0000-4000-8000-000000079902', 'completed', 'generate-image', '2019-06-09T08:00:01Z', 'internal', NULL, '00000000-0000-4000-8000-000000079e01', '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000079e03', '00000000-0000-4000-8000-000000079902', 'completed', 'llm-chat', '2019-06-09T08:00:02Z', 'internal', NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  ('00000000-0000-4000-8000-000000079e04', '00000000-0000-4000-8000-000000079901', 'completed', 'generate-image', '2019-06-09T09:00:00Z', 'internal', 'Claude', NULL, '{"type":"generate-image"}');
-- And one a workflow's run made that was deleted before anything of it was kept.
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, source_detail, input_data) VALUES
  ('00000000-0000-4000-8000-000000079e05', '00000000-0000-4000-8000-000000079902', 'completed', 'generate-image', '2019-06-09T10:00:00Z', 'internal', 'orchestrator', '{"type":"generate-image","node_id":"n1"}'),
  -- One from before a run said where it came from.
  ('00000000-0000-4000-8000-000000079e06', '00000000-0000-4000-8000-000000079902', 'completed', 'generate-image', '2019-06-09T11:00:00Z', NULL, NULL, '{"type":"generate-image","node_id":"n1"}');

-- The assistant: a message whose run says nothing of the cost, and one whose run says it too.
INSERT INTO public.copilot_threads (id, user_id, workflow_id) VALUES
  ('00000000-0000-4000-8000-000000079931', '00000000-0000-4000-8000-000000079901', '00000000-0000-4000-8000-000000079922');
INSERT INTO public.copilot_turns (id, thread_id, user_id, status, model_id, job_id, cost_usd, started_at, lane) VALUES
  ('00000000-0000-4000-8000-000000079932', '00000000-0000-4000-8000-000000079931', '00000000-0000-4000-8000-000000079901', 'completed', 'claude-opus', NULL, 0.20, '2019-06-03T15:00:00Z', 'direct');
INSERT INTO public.jobs (id, user_id, status, created_at, provider_cost, provider_kind, source, input_data) VALUES
  ('00000000-0000-4000-8000-000000079a10', '00000000-0000-4000-8000-000000079901', 'completed', '2019-06-03T16:00:00Z', 0.10, 'copilot-turn', 'web', '{"feature":"workflow-copilot"}');
INSERT INTO public.copilot_turns (id, thread_id, user_id, status, model_id, job_id, cost_usd, started_at, lane) VALUES
  ('00000000-0000-4000-8000-000000079933', '00000000-0000-4000-8000-000000079931', '00000000-0000-4000-8000-000000079901', 'completed', 'claude-opus', '00000000-0000-4000-8000-000000079a10', 0.10, '2019-06-03T16:00:00Z', 'direct');
INSERT INTO public.llm_calls (user_id, role, task, model_id, cost_usd, success, created_at) VALUES
  ('00000000-0000-4000-8000-000000079901', 'writer', 'script', 'claude-sonnet', 0.03, true, '2019-06-03T17:00:00Z');

INSERT INTO public.share_links (token, owner_id, kind, target_id, created_at) VALUES
  (repeat('A', 43), '00000000-0000-4000-8000-000000079901', 'job', '00000000-0000-4000-8000-000000079911', '2019-06-06T10:00:00Z');

-- Visits: one of ten minutes, one nobody moved in, one whose clock ran wild; a visit to a
-- non-production host and one of a browser without an account do not count.
INSERT INTO public.visitor_sessions (id, visitor_id, user_id, started_at, last_seen_at, site, landing_path, channel) VALUES
  ('00000000-0000-4000-8000-000000079941', '00000000-0000-4000-8000-000000079940', '00000000-0000-4000-8000-000000079901', '2019-06-07T10:00:00Z', '2019-06-07T10:10:00Z', 'app.nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000079942', '00000000-0000-4000-8000-000000079940', '00000000-0000-4000-8000-000000079901', '2019-06-07T15:00:00Z', '2019-06-07T15:00:00Z', 'app.nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000079943', '00000000-0000-4000-8000-000000079940', '00000000-0000-4000-8000-000000079901', '2019-06-07T16:00:00Z', '2019-06-09T16:00:00Z', 'app.nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000079944', '00000000-0000-4000-8000-000000079940', '00000000-0000-4000-8000-000000079901', '2019-06-07T17:00:00Z', '2019-06-07T18:00:00Z', 'next.app.nodaro.ai', '/', 'direct'),
  ('00000000-0000-4000-8000-000000079945', '00000000-0000-4000-8000-000000079940', NULL, '2019-06-07T17:00:00Z', '2019-06-07T18:00:00Z', 'app.nodaro.ai', '/', 'direct');

SELECT pg_temp.assert_eq('nine customer days: seven of runs, a share and a visit of their own', pg_temp.count_days()::text, '9');

-- ── A customer's day ────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('a result is a run that is not a step of another',
  (SELECT concat_ws(' ', (d).runs, (d).succeeded, (d).failed) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-03') AS d) x), '5 2 2');
SELECT pg_temp.assert_eq('what a component or an episode tool runs inside is no result and no attempt, also where only it says so; what it cost counts; nor is what says nothing of what it is',
  (SELECT concat_ws(' ', (d).runs, (d).succeeded, (d).failed, (d).failed_in_a_row, (d).cost_usd) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-01') AS d) x), '2 0 2 2 0.030000');
SELECT pg_temp.assert_eq('asked for: runs of its own and no message; workflows; a component and an episode tool',
  (SELECT concat_ws(' ', (a).asked, (b).asked, (c).asked) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-03') AS a, pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-02') AS b, pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-01') AS c) x), '5 3 2');
SELECT pg_temp.assert_eq('what a schedule ran, and a step the server made, is a result nobody asked for; a run that was deleted before that was kept is taken as asked for',
  (SELECT concat_ws(' ', (d).runs, (d).succeeded, (d).asked) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079902', '2019-06-09') AS d) x), '4 4 2');
SELECT pg_temp.assert_eq('what an assistant ran was asked for, also while it said the server',
  (SELECT concat_ws(' ', (d).runs, (d).asked) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-09') AS d) x), '1 1');
SELECT pg_temp.assert_eq('what it made, by medium',
  (SELECT concat_ws(' ', (d).images, (d).videos, (d).audio) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-03') AS d) x), '1 1 0');
SELECT pg_temp.assert_eq('two in a row failed: a cancelled run does not end it',
  (SELECT (d).failed_in_a_row::text FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-03') AS d) x), '2');
SELECT pg_temp.assert_eq('a workflow''s runs are one attempt, which worked when anything came out of it; a text of it that says no run is a result and no attempt',
  (SELECT concat_ws(' ', (d).runs, (d).failed, (d).failed_in_a_row) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-02') AS d) x), '7 5 2');
SELECT pg_temp.assert_eq('the queue''s wait and the wait until it started; one that started six hours later was picked up again',
  (SELECT concat_ws(' ', (d).waited_runs, (d).wait_ms) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-03') AS d) x), '2 12000');
SELECT pg_temp.assert_eq('credits that settled, never held or given back',
  (SELECT (d).credits_used::text FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-03') AS d) x), '70');
SELECT pg_temp.assert_eq('and of them, what no organization paid for',
  (SELECT (d).own_credits_used::text FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-03') AS d) x), '30');
SELECT pg_temp.assert_eq('runs, steps, the assistant once and the films'' calls',
  (SELECT (d).cost_usd::text FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-03') AS d) x), '1.000000');
SELECT pg_temp.assert_eq('workflows saved, none from a template, and none the app made',
  (SELECT concat_ws(' ', (d).workflows, (d).from_template, (d).shares, (d).invites) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-03') AS d) x), '2 0 0 0');
SELECT pg_temp.assert_eq('a share is a day of its own',
  (SELECT concat_ws(' ', (d).runs, (d).shares) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-06') AS d) x), '0 1');
SELECT pg_temp.assert_eq('visits and how long they lasted: ten minutes, none, and never more than twelve hours',
  (SELECT concat_ws(' ', (d).runs, (d).visits, (d).visit_seconds) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-07') AS d) x), '0 3 43800');
SELECT pg_temp.assert_eq('a day ends at midnight UTC',
  (SELECT concat_ws(' ', (a).runs, (a).audio, (b).runs, (b).audio) FROM (
    SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079902', '2019-06-04') AS a, pg_temp.day_of('00000000-0000-4000-8000-000000079902', '2019-06-05') AS b) x), '1 1 1 0');

-- Counting again: a run that ended since, and the same numbers for the rest.
UPDATE public.jobs SET status = 'completed' WHERE id = '00000000-0000-4000-8000-000000079918';
SELECT pg_temp.assert_eq('counting again counts the same days', pg_temp.count_days()::text, '9');
SELECT pg_temp.assert_eq('a run that ended since is counted as it ended',
  (SELECT (d).succeeded::text FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079902', '2019-06-05') AS d) x), '1');
SELECT pg_temp.assert_eq('nothing is counted twice',
  (SELECT concat_ws(' ', (d).runs, (d).credits_used, (d).cost_usd) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079901', '2019-06-03') AS d) x), '5 70 1.000000');

-- A day whose runs are gone stays as it was counted.
DELETE FROM public.jobs WHERE id IN ('00000000-0000-4000-8000-000000079917');
SELECT pg_temp.count_days();
SELECT pg_temp.assert_eq('a day that is gone from the source stays',
  (SELECT (d).runs::text FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079902', '2019-06-04') AS d) x), '1');
-- What else happened on it goes on being counted.
INSERT INTO public.usage_logs (user_id, action, provider, credits_used, status, created_at) VALUES
  ('00000000-0000-4000-8000-000000079902', 'generate', 'kie', 20, 'committed', '2019-06-04T23:59:59Z');
INSERT INTO public.visitor_sessions (id, visitor_id, user_id, started_at, last_seen_at, site, landing_path, channel) VALUES
  ('00000000-0000-4000-8000-000000079946', '00000000-0000-4000-8000-000000079947', '00000000-0000-4000-8000-000000079902', '2019-06-04T10:00:00Z', '2019-06-04T10:01:00Z', 'app.nodaro.ai', '/', 'direct');
SELECT pg_temp.count_days();
SELECT pg_temp.assert_eq('and what is not of its runs is counted as it is now',
  (SELECT concat_ws(' ', (d).runs, (d).succeeded, (d).audio, (d).credits_used, (d).visits, (d).visit_seconds) FROM (SELECT pg_temp.day_of('00000000-0000-4000-8000-000000079902', '2019-06-04') AS d) x), '1 1 1 20 1 60');

-- One account's days only.
INSERT INTO public.jobs (id, user_id, status, job_type, created_at) VALUES
  ('00000000-0000-4000-8000-000000079919', '00000000-0000-4000-8000-000000079901', 'completed', 'generate-image', '2019-06-08T08:00:00Z'),
  ('00000000-0000-4000-8000-00000007991a', '00000000-0000-4000-8000-000000079902', 'completed', 'generate-image', '2019-06-08T08:00:00Z');
SELECT public.analytics_refresh_customer_days('2019-06-08', '2019-06-09', ARRAY['generate-image'], '{}', '{}', '00000000-0000-4000-8000-000000079901');
SELECT pg_temp.assert_eq('one account''s days can be counted alone',
  (SELECT string_agg(right(user_id::text, 2) || ' ' || runs, ', ') FROM public.customer_days WHERE day = '2019-06-08'), '01 1');

SELECT pg_temp.assert_eq('an empty range counts nothing',
  public.analytics_refresh_customer_days('2019-06-10', '2019-06-10', '{}', '{}', '{}')::text, '0');

-- ── A model's day ───────────────────────────────────────────────────────────
-- The second account is the company's own.
CREATE FUNCTION pg_temp.count_models() RETURNS integer
LANGUAGE sql AS $$ SELECT public.analytics_refresh_model_days('2019-06-01', '2019-06-10', ARRAY['00000000-0000-4000-8000-000000079902'::uuid]) $$;
SELECT pg_temp.count_models();
SELECT pg_temp.assert_eq('a model''s day, steps of other runs included',
  (SELECT concat_ws(' ', runs, succeeded, failed, cost_usd) FROM public.model_days WHERE day = '2019-06-03' AND lane = 'kie' AND kind = 'generate-image' AND model = 'flux'), '2 2 0 0.150000');
SELECT pg_temp.assert_eq('the provider''s own task says which lane it was',
  (SELECT concat_ws(' ', runs, failed, cost_usd) FROM public.model_days WHERE day = '2019-06-03' AND lane = 'fal' AND model = 'flux'), '1 1 0.020000');
SELECT pg_temp.assert_eq('the assistant''s messages have a day too, and the run that holds their credits is not counted beside them',
  (SELECT string_agg(concat_ws(' ', kind, runs, cost_usd), ', ') FROM public.model_days WHERE day = '2019-06-03' AND (kind IN ('copilot-turn', 'unknown'))), 'copilot-turn 2 0.300000');
SELECT pg_temp.assert_eq('a call the maker of the model served itself is its lane',
  concat_ws(' ', public.analytics_run_lane('anthropic-sync', 'direct-gemini'), public.analytics_run_lane('anthropic-sync', 'direct-anthropic'), public.analytics_run_lane('anthropic-sync', 'kie'), public.analytics_run_lane('anthropic-sync', NULL)),
  'google anthropic kie text-models');
SELECT pg_temp.assert_eq('a streamed call the stream heartbeat watched is filed as its plain kind is (993)',
  concat_ws(' ', public.analytics_run_lane('anthropic-sync-heartbeat', 'direct-gemini'), public.analytics_run_lane('anthropic-sync-heartbeat', 'direct-anthropic'), public.analytics_run_lane('anthropic-sync-heartbeat', 'kie'), public.analytics_run_lane('anthropic-sync-heartbeat', NULL)),
  'google anthropic kie text-models');
SELECT pg_temp.assert_eq('and every other kind keeps its lane (993 changes one WHEN only)',
  concat_ws(' ', public.analytics_run_lane('kie-llm', NULL), public.analytics_run_lane('alternate-route', NULL), public.analytics_run_lane('house-model', NULL), public.analytics_run_lane('copilot-turn', NULL), public.analytics_run_lane('pre-task', NULL)),
  'kie alternate own unknown unknown');
SELECT pg_temp.assert_eq('and the films'' calls',
  (SELECT concat_ws(' ', lane, runs, cost_usd) FROM public.model_days WHERE day = '2019-06-03' AND kind = 'pipeline-call'), 'text-models 1 0.030000');
SELECT pg_temp.assert_eq('whose runs they were: a customer''s, or the company''s own',
  (SELECT string_agg(account || ' ' || runs, ', ' ORDER BY account) FROM public.model_days WHERE day = '2019-06-08'), 'customer 1, internal 1');
SELECT pg_temp.assert_eq('the two ways of counting cost agree',
  (SELECT sum(cost_usd)::text FROM public.model_days WHERE day = '2019-06-03'),
  (SELECT sum(cost_usd)::text FROM public.customer_days WHERE day = '2019-06-03'));
SELECT pg_temp.assert_eq('what a month''s runs cost',
  (SELECT string_agg(concat_ws(' ', m ->> 'month', m ->> 'account', (m ->> 'usd')::numeric), ', ') FROM jsonb_array_elements(public.analytics_model_months()) m WHERE m ->> 'month' = '2019-06'),
  '2019-06 customer 1.030000, 2019-06 internal 0.000000');

UPDATE public.jobs SET input_data = '{"type":"generate-image","provider":"flux","resolvedModel":"flux-2"}' WHERE id = '00000000-0000-4000-8000-000000079915';
-- A second count is a later one, also of the same moment's transaction.
SELECT pg_temp.count_models();
SELECT pg_temp.assert_eq('a run is filed under the model it was resolved to, and no longer under the one asked for',
  (SELECT string_agg(model || ' ' || runs, ', ' ORDER BY model) FROM public.model_days WHERE day = '2019-06-03' AND lane = 'fal'), 'flux-2 1');

-- What a request said is nobody's to read: only what the app has.
INSERT INTO public.jobs (id, user_id, status, created_at, provider_cost, input_data) VALUES
  ('00000000-0000-4000-8000-000000079f01', '00000000-0000-4000-8000-000000079901', 'failed', '2019-06-05T08:00:00Z', 0.5, '{"type":"write to everybody","provider":"dana@example.com"}'),
  ('00000000-0000-4000-8000-000000079f02', '00000000-0000-4000-8000-000000079901', 'completed', '2019-06-05T08:00:00Z', 0.25, '{"type":"generate-image","model":"flux"}'),
  ('00000000-0000-4000-8000-000000079f03', '00000000-0000-4000-8000-000000079901', 'completed', '2019-06-05T08:00:00Z', 0.25, '{}');
SELECT public.analytics_refresh_model_days('2019-06-05', '2019-06-06', '{}', ARRAY['generate-image'], ARRAY['flux']);
SELECT pg_temp.assert_eq('a kind or a model the app does not have is another one',
  (SELECT string_agg(concat_ws(' ', kind, model, runs, cost_usd), ', ' ORDER BY kind) FROM public.model_days WHERE day = '2019-06-05' AND cost_usd > 0), 'generate-image flux 1 0.250000, other other 1 0.500000, unknown unknown 1 0.250000');
-- However plain it is, and however many accounts' runs say it.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-0000000799e1', 'af-e1@af.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000799e2', 'af-e2@af.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000799e3', 'af-e3@af.test', '{}', 'authenticated', 'authenticated');
INSERT INTO public.jobs (user_id, status, created_at, provider_cost, input_data)
SELECT ('00000000-0000-4000-8000-0000000799e' || u)::uuid, 'completed', '2017-06-05T08:00:00Z', 1, jsonb_build_object('type', k, 'provider', 'a_new.model-2')
FROM generate_series(1, 3) u, unnest(ARRAY['a-new-kind', 'two words', 'dana@example.com', 'generate-image']) k;
SELECT public.analytics_refresh_model_days('2017-06-05', '2017-06-06', '{}', ARRAY['generate-image'], ARRAY['flux']);
SELECT pg_temp.assert_eq('however plain it is, and however many say it',
  (SELECT string_agg(concat_ws(' ', kind, model, runs), ', ' ORDER BY kind, model) FROM public.model_days WHERE day = '2017-06-05'), 'generate-image other 3, other other 9');
SELECT pg_temp.assert_eq('the names there are',
  concat_ws(' ', public.analytics_names() -> 'kinds' @> '["generate-image", "other"]', public.analytics_names() -> 'kinds' ? 'a-new-kind', public.analytics_names() -> 'models' ? 'flux', public.analytics_names() -> 'models' ? 'a_new.model-2'), 't f t f');
DELETE FROM public.model_days WHERE day = '2017-06-05';

DELETE FROM public.jobs WHERE id = '00000000-0000-4000-8000-00000007991a';
SELECT public.analytics_refresh_model_days('2019-06-08', '2019-06-09');
SELECT pg_temp.assert_eq('a day with fewer runs than were counted before stays as it was',
  (SELECT sum(runs)::text FROM public.model_days WHERE day = '2019-06-08'), '2');

-- ── Who may write what is added up ──────────────────────────────────────────
SELECT pg_temp.assert_eq('a film''s model call, with what it cost, is written and read by the server alone',
  (SELECT string_agg(concat_ws(' ', r, has_table_privilege(r, 'public.llm_calls', 'SELECT'), has_table_privilege(r, 'public.llm_calls', 'INSERT'), has_table_privilege(r, 'public.llm_calls', 'UPDATE'), has_table_privilege(r, 'public.llm_calls', 'DELETE')), ', ' ORDER BY r)
   FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r), 'anon f f f f, authenticated f f f f, service_role t t t t');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  INSERT INTO public.llm_calls (user_id, role, task, model_id, cost_usd, success) VALUES ('00000000-0000-4000-8000-000000079901', 'x', 'x', 'x', 1, true);
  RAISE EXCEPTION 'ASSERT FAIL [a signed-in account wrote a model call]';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  and a signed-in account that tries is refused';
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq('what a row says it cost is never less than nothing, no number at all, or more than one can have cost',
  (SELECT string_agg(public.analytics_cost(c)::text, ' ') FROM unnest(ARRAY['NaN', '-5', '0.25', '99999', NULL]::numeric[]) c), '0 0 0.25 10000 0');

-- ── Who may ─────────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('nobody signed in may read them',
  (SELECT concat_ws(' ', has_table_privilege('authenticated', 'public.customer_days', 'SELECT'), has_table_privilege('anon', 'public.customer_days', 'SELECT'),
     has_table_privilege('authenticated', 'public.model_days', 'SELECT'), has_table_privilege('authenticated', 'public.stripe_charges', 'SELECT'),
     has_table_privilege('authenticated', 'public.analytics_deleted_runs', 'SELECT'), has_table_privilege('anon', 'public.analytics_deleted_runs', 'SELECT'),
     has_table_privilege('authenticated', 'public.analytics_run_places', 'SELECT'), has_table_privilege('anon', 'public.analytics_run_places', 'SELECT'),
     has_table_privilege('authenticated', 'public.analytics_deleted_asks', 'SELECT'), has_table_privilege('anon', 'public.analytics_deleted_asks', 'SELECT'))), 'f f f f f f f f f f');
SELECT pg_temp.assert_eq('or count them',
  (SELECT concat_ws(' ',
     has_function_privilege('authenticated', 'public.analytics_place_steps(date,date,uuid)', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.analytics_place_run_steps(uuid[],uuid)', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.analytics_refresh_customer_days(date,date,text[],text[],text[],uuid)', 'EXECUTE'),
     has_function_privilege('anon', 'public.analytics_refresh_customer_days(date,date,text[],text[],text[],uuid)', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.analytics_refresh_model_days(date,date,uuid[],text[],text[])', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.analytics_model_months()', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.analytics_counted_runs()', 'EXECUTE'),
     has_function_privilege('anon', 'public.analytics_counted_runs()', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.analytics_keep_deleted_call(uuid,timestamptz,boolean,text,text,text,numeric)', 'EXECUTE'),
     has_function_privilege('service_role', 'public.analytics_place_steps(date,date,uuid)', 'EXECUTE'),
     has_function_privilege('service_role', 'public.analytics_place_run_steps(uuid[],uuid)', 'EXECUTE'),
     has_function_privilege('service_role', 'public.analytics_refresh_customer_days(date,date,text[],text[],text[],uuid)', 'EXECUTE'))), 'f f f f f f f f f t t t');
-- What reads much has time of its own, and a plan for what it is asked; none may look anything up by a name somebody else made.
SELECT pg_temp.assert_eq('each runs as it was written to',
  (SELECT string_agg(concat_ws(' ', p.proname, array_to_string(p.proconfig, ' ')), ', ' ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname IN ('analytics_place_run_steps', 'analytics_place_steps', 'analytics_refresh_customer_days', 'analytics_refresh_model_days', 'analytics_named_runs', 'analytics_keep_deleted_run', 'analytics_keep_run_places', 'analytics_keep_film_places', 'analytics_unname_deleted_runs')),
  'analytics_keep_deleted_run search_path="", analytics_keep_film_places search_path="", analytics_keep_run_places search_path="", analytics_named_runs search_path="", analytics_place_run_steps search_path="", '
  'analytics_place_steps search_path="" statement_timeout=55s plan_cache_mode=force_custom_plan, analytics_refresh_customer_days search_path="" statement_timeout=55s plan_cache_mode=force_custom_plan, '
  'analytics_refresh_model_days search_path="" statement_timeout=55s plan_cache_mode=force_custom_plan, analytics_unname_deleted_runs search_path=""');
SELECT pg_temp.assert_eq('and a set of steps is taken for a few', (SELECT p.prorows::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'analytics_named_runs'), '10');
-- Whatever is added: every function and every table of the customer numbers.
SELECT pg_temp.assert_eq('no function of the customer numbers is anybody''s but the server''s',
  (SELECT string_agg(p.proname, ' ' ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND (p.proname LIKE 'analytics\_%' OR obj_description(p.oid, 'pg_proc') ~ 'Migration (869|870|871|872|873|874)\.')
     AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'))), NULL);
SELECT pg_temp.assert_eq('nor is any table, and each is closed to everybody by its rows too',
  (SELECT string_agg(c.relname, ' ' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r'
     AND (c.relname LIKE 'analytics\_%' OR c.relname LIKE 'stripe\_%' OR obj_description(c.oid, 'pg_class') ~ 'Migration (869|870|871|872|873|874)\.')
     AND c.relname NOT IN ('stripe_customers')
     AND (NOT c.relrowsecurity OR has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE') OR has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE'))), NULL);
SELECT pg_temp.assert_eq('and there are that many of them',
  (SELECT (count(*) >= 20)::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r' AND obj_description(c.oid, 'pg_class') ~ 'Migration (869|870|871|872|873|874)\.'), 'true');

-- ── How long it is kept ─────────────────────────────────────────────────────
INSERT INTO public.journey_events (user_id, at, name) VALUES ('00000000-0000-4000-8000-000000079901', '2019-06-07T10:00:00Z', 'login');
SELECT pg_temp.assert_eq('nothing younger than it is kept goes',
  (SELECT concat_ws(' ', r ->> 'customer_days', r ->> 'visitor_sessions', r ->> 'journey_events') FROM (SELECT public.analytics_forget_old('2021-06-01') AS r) x), '0 0 0');
CREATE TEMP TABLE old_days AS
  SELECT user_id, max(day) AS last_day, sum(runs) AS runs, sum(succeeded) AS succeeded, sum(cost_usd) AS cost_usd FROM public.customer_days WHERE day < '2019-07-01' GROUP BY user_id;
SELECT pg_temp.assert_eq('what people did goes after 25 months',
  (SELECT concat_ws(' ', (r ->> 'customer_days')::int > 0, (r ->> 'visitor_sessions')::int >= 5, (r ->> 'journey_events')::int >= 1) FROM (SELECT public.analytics_forget_old('2021-08-01') AS r) x), 't t t');
SELECT pg_temp.assert_eq('and of an account''s days one sum stays, so what it cost does not shrink as they go',
  (SELECT concat_ws(' ', (SELECT count(*) > 1 AND sum(cost_usd) > 0 FROM old_days), (SELECT count(*) FROM old_days) - count(*))
   FROM old_days o JOIN public.customer_old_days k USING (user_id) WHERE (k.last_day, k.runs, k.succeeded, k.cost_usd) = (o.last_day, o.runs, o.succeeded, o.cost_usd)), 't 0');
-- Counted again from the beginning, they are not added again; a day after them is.
INSERT INTO public.customer_days (user_id, day, runs, succeeded, cost_usd) SELECT user_id, last_day, 5, 5, 7 FROM old_days;
INSERT INTO public.customer_days (user_id, day, runs, succeeded, cost_usd) SELECT user_id, last_day + 1, 3, 2, 0.5 FROM old_days;
SELECT public.analytics_forget_old('2021-09-01');
SELECT pg_temp.assert_eq('a day that is counted again is in the sum once, and a newer one is added',
  (SELECT ((SELECT count(*) FROM old_days) - count(*))::text FROM old_days o JOIN public.customer_old_days k USING (user_id)
   WHERE (k.last_day, k.runs, k.succeeded, k.cost_usd) = (o.last_day + 1, o.runs + 3, o.succeeded + 2, o.cost_usd + 0.5)), '0');
SELECT pg_temp.assert_eq('and it goes with the account',
  (SELECT confdeltype::text FROM pg_constraint WHERE conrelid = 'public.customer_old_days'::regclass AND contype = 'f'), 'c');

-- ── A deleted run ───────────────────────────────────────────────────────────
-- Yesterday: an image and a video, a step of the video, and two failures in a row.
CREATE FUNCTION pg_temp.yesterday(p_hour integer) RETURNS timestamptz
LANGUAGE sql AS $$ SELECT (date_trunc('day', now() AT TIME ZONE 'UTC') - interval '1 day' + make_interval(hours => p_hour)) AT TIME ZONE 'UTC' $$;
CREATE FUNCTION pg_temp.count_yesterday() RETURNS void
LANGUAGE sql AS $$
  SELECT public.analytics_place_steps((pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date, (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date + 1);
  SELECT public.analytics_refresh_customer_days((pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date, (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date + 1, ARRAY['generate-image'], ARRAY['image-to-video'], '{}');
  SELECT public.analytics_refresh_model_days((pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date, (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date + 1, '{}');
$$;
CREATE FUNCTION pg_temp.of_yesterday() RETURNS text
LANGUAGE sql AS $$
  SELECT concat_ws(' | ',
    (SELECT concat_ws(' ', d.runs, d.succeeded, d.failed, d.images, d.videos, d.failed_in_a_row, d.waited_runs, d.wait_ms, d.cost_usd) FROM public.customer_days d
     WHERE d.user_id = '00000000-0000-4000-8000-000000079903' AND d.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date),
    (SELECT string_agg(concat_ws(' ', m.lane, m.kind, m.model, m.account, m.runs, m.cost_usd), ', ' ORDER BY m.kind, m.account) FROM public.model_days m
     WHERE m.model = 'deleted-run-test' AND m.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date))
$$;
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000079903', 'af-c@af.test', '{}', 'authenticated', 'authenticated');
DELETE FROM public.analytics_sync_state WHERE name = 'days:counted';
INSERT INTO public.jobs (id, user_id, status, job_type, created_at) VALUES
  ('00000000-0000-4000-8000-000000079b00', '00000000-0000-4000-8000-000000079903', 'completed', 'generate-image', pg_temp.yesterday(1));
DELETE FROM public.jobs WHERE id = '00000000-0000-4000-8000-000000079b00';
SELECT pg_temp.assert_eq('where days are not counted, nothing is kept of a deleted run',
  (SELECT count(*)::text FROM public.analytics_deleted_runs WHERE user_id = '00000000-0000-4000-8000-000000079903'), '0');
INSERT INTO public.analytics_sync_state (name) VALUES ('days:counted');
-- Refused: the row of a request is deleted again within moments. The last two did happen.
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, started_at, input_data) VALUES
  ('00000000-0000-4000-8000-000000079c01', '00000000-0000-4000-8000-000000079903', 'pending', 'generate-image', now(), NULL, '{"provider":"refused-run-test"}'),
  ('00000000-0000-4000-8000-000000079c02', '00000000-0000-4000-8000-000000079903', 'processing', 'llm-chat', now(), now(), '{"provider":"refused-run-test"}'),
  ('00000000-0000-4000-8000-000000079c03', '00000000-0000-4000-8000-000000079903', 'failed', 'generate-image', now(), NULL, '{"provider":"refused-run-test"}'),
  ('00000000-0000-4000-8000-000000079c04', '00000000-0000-4000-8000-000000079903', 'completed', 'generate-image', now(), NULL, '{"provider":"refused-run-test"}'),
  ('00000000-0000-4000-8000-000000079c05', '00000000-0000-4000-8000-000000079903', 'failed', 'generate-image', now(), now(), '{"provider":"refused-run-test"}');
SELECT pg_temp.assert_eq('what may still be refused is not counted: only what would be kept',
  (SELECT string_agg(r.status, ' ' ORDER BY r.status) FROM public.analytics_counted_runs() r WHERE r.model = 'refused-run-test'), 'completed failed');
SELECT pg_temp.assert_eq('a run in progress is, once it is too old to be refused',
  (SELECT concat_ws(' ', public.analytics_has_happened('processing', now() - interval '6 minutes', now() - interval '6 minutes'), public.analytics_has_happened('processing', now(), now()), public.analytics_has_happened('cancelled', now(), now()))), 't f t');
DELETE FROM public.jobs WHERE id::text LIKE '00000000-0000-4000-8000-000000079c0_';
SELECT pg_temp.assert_eq('a refused request is no run: only what ran is kept',
  (SELECT string_agg(r.status, ' ' ORDER BY r.status) FROM public.analytics_deleted_runs r WHERE r.model = 'refused-run-test'), 'completed failed');
DELETE FROM public.analytics_deleted_runs WHERE model = 'refused-run-test';
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, started_at, provider_cost, provider_kind, parent_job_id, input_data, error_message) VALUES
  ('00000000-0000-4000-8000-000000079b01', '00000000-0000-4000-8000-000000079903', 'completed', 'generate-image', pg_temp.yesterday(1), pg_temp.yesterday(1) + interval '4 seconds', 1, 'kie-standard', NULL, '{"type":"generate-image","provider":"deleted-run-test","prompt":"a private thing"}', NULL),
  ('00000000-0000-4000-8000-000000079b02', '00000000-0000-4000-8000-000000079903', 'completed', 'image-to-video', pg_temp.yesterday(2), NULL, 2, 'kie-standard', NULL, '{"type":"image-to-video","provider":"deleted-run-test"}', NULL),
  ('00000000-0000-4000-8000-000000079b03', '00000000-0000-4000-8000-000000079903', 'completed', 'generate-image', pg_temp.yesterday(2), NULL, 4, 'kie-standard', '00000000-0000-4000-8000-000000079b02', '{"type":"generate-image","provider":"deleted-run-test"}', NULL),
  ('00000000-0000-4000-8000-000000079b04', '00000000-0000-4000-8000-000000079903', 'failed', 'generate-image', pg_temp.yesterday(3), NULL, NULL, 'kie-standard', NULL, '{"type":"generate-image","provider":"deleted-run-test"}', 'a private error'),
  ('00000000-0000-4000-8000-000000079b05', '00000000-0000-4000-8000-000000079903', 'failed', 'generate-image', pg_temp.yesterday(4), NULL, NULL, 'kie-standard', NULL, '{"type":"generate-image","provider":"deleted-run-test"}', NULL);
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('yesterday, before anything was deleted', pg_temp.of_yesterday(),
  '4 2 2 1 1 2 1 4000 7.000000 | kie generate-image deleted-run-test customer 4 5.000000, kie image-to-video deleted-run-test customer 1 2.000000');
DELETE FROM public.jobs WHERE id IN ('00000000-0000-4000-8000-000000079b01', '00000000-0000-4000-8000-000000079b02', '00000000-0000-4000-8000-000000079b05');
SELECT pg_temp.assert_eq('a deleted run is kept, and a step that went with it',
  (SELECT string_agg(concat_ws(' ', r.kind, r.is_result, r.status, trim_scale(r.cost_usd)), ', ' ORDER BY r.created_at, r.is_result DESC) FROM public.analytics_deleted_runs r WHERE r.user_id = '00000000-0000-4000-8000-000000079903'),
  'generate-image t completed 1, image-to-video t completed 2, generate-image f completed 4, generate-image t failed 0');
SELECT pg_temp.assert_eq('with nothing of what was in it',
  (SELECT bool_or(to_jsonb(r)::text LIKE '%private%')::text FROM public.analytics_deleted_runs r), 'false');
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('and yesterday is counted as it was', pg_temp.of_yesterday(),
  '4 2 2 1 1 2 1 4000 7.000000 | kie generate-image deleted-run-test customer 4 5.000000, kie image-to-video deleted-run-test customer 1 2.000000');
-- A kind and a model of its own words, deleted before its account.
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, input_data) VALUES
  ('00000000-0000-4000-8000-000000079b06', '00000000-0000-4000-8000-000000079903', 'completed', 'generate-image', pg_temp.yesterday(5), '{"type":"write to dana@example.com","provider":"dana@example.com"}');
DELETE FROM public.jobs WHERE id = '00000000-0000-4000-8000-000000079b06';
DELETE FROM public.profiles WHERE id = '00000000-0000-4000-8000-000000079903';
SELECT pg_temp.assert_eq('what stays of an account has no word of its own: a name the days have, or another one',
  (SELECT concat_ws(' ', bool_or(to_jsonb(r)::text LIKE '%dana%'), count(*) FILTER (WHERE r.kind = 'other' AND r.model = 'other')) FROM public.analytics_deleted_runs r), 'f 1');
DELETE FROM public.analytics_deleted_runs WHERE kind = 'other';
SELECT pg_temp.assert_eq('a run that went with its account is kept without it',
  (SELECT concat_ws(' ', count(*), count(r.user_id), count(*) FILTER (WHERE r.kind = 'generate-image' AND r.status = 'failed')) FROM public.analytics_deleted_runs r WHERE r.model = 'deleted-run-test'), '5 0 2');
SELECT pg_temp.assert_eq('and only by its day',
  (SELECT bool_and(r.started_at IS NULL AND r.created_at = pg_temp.yesterday(0))::text FROM public.analytics_deleted_runs r WHERE r.model = 'deleted-run-test'), 'true');
-- One whose run and account went at the same moment: neither saw the other.
UPDATE public.analytics_deleted_runs SET user_id = '00000000-0000-4000-8000-000000079903', started_at = now() WHERE model = 'deleted-run-test' AND kind = 'image-to-video';
SELECT public.analytics_forget_old((now() AT TIME ZONE 'UTC')::date);
SELECT pg_temp.assert_eq('also one that still named an account that is gone',
  (SELECT concat_ws(' ', count(r.user_id), count(r.started_at)) FROM public.analytics_deleted_runs r WHERE r.model = 'deleted-run-test'), '0 0');
-- And what a run was part of, kept as the account went.
INSERT INTO public.analytics_run_places (run, user_id, is_result) VALUES
  ('00000000-0000-4000-8000-000000079bf1', '00000000-0000-4000-8000-000000079903', true), ('00000000-0000-4000-8000-000000079bf2', '00000000-0000-4000-8000-000000079901', true), ('00000000-0000-4000-8000-000000079bf3', NULL, true);
SELECT public.analytics_forget_old((now() AT TIME ZONE 'UTC')::date);
SELECT pg_temp.assert_eq('and what a run was part of, of one that is gone',
  (SELECT string_agg(right(p.run::text, 2), ' ' ORDER BY p.run) FROM public.analytics_run_places p WHERE p.run::text LIKE '%79bf_'), 'f2 f3');
DELETE FROM public.analytics_run_places WHERE run::text LIKE '%79bf_';
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('what it cost stays with nobody''s runs', pg_temp.of_yesterday(),
  'kie generate-image deleted-run-test none 4 5.000000, kie image-to-video deleted-run-test none 1 2.000000');
SELECT public.analytics_forget_old((now() AT TIME ZONE 'UTC')::date + 41);
SELECT pg_temp.assert_eq('until its day is counted no more',
  (SELECT count(*)::text FROM public.analytics_deleted_runs), '0');

-- ── A deleted workflow, and a film ─────────────────────────────────────────
-- Yesterday, of a fourth account: a workflow whose one run made one of its four results, a component that failed inside
-- another workflow of its, a film none of whose two results came out, and a message to the assistant.
CREATE FUNCTION pg_temp.of_the_fourth() RETURNS text
LANGUAGE sql AS $$
  SELECT concat_ws(' | ',
    (SELECT concat_ws(' ', d.asked, d.runs, d.succeeded, d.failed, d.failed_in_a_row, d.cost_usd, d.workflows) FROM public.customer_days d
     WHERE d.user_id = '00000000-0000-4000-8000-000000079904' AND d.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date),
    (SELECT string_agg(concat_ws(' ', m.kind, m.account, m.runs, m.cost_usd), ', ' ORDER BY m.kind, m.account) FROM public.model_days m
     WHERE m.model LIKE 'fourth-%' AND m.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date))
$$;
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000079904', 'af-d@af.test', '{}', 'authenticated', 'authenticated');
INSERT INTO public.projects (id, user_id, name) VALUES ('00000000-0000-4000-8000-0000000799a0', '00000000-0000-4000-8000-000000079904', 'af');
INSERT INTO public.workflows (id, project_id, user_id, name, created_at) VALUES
  ('00000000-0000-4000-8000-0000000799a1', '00000000-0000-4000-8000-0000000799a0', '00000000-0000-4000-8000-000000079904', 'one', pg_temp.yesterday(1)),
  ('00000000-0000-4000-8000-0000000799a2', '00000000-0000-4000-8000-0000000799a0', '00000000-0000-4000-8000-000000079904', 'a component', pg_temp.yesterday(1));
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, input_data) VALUES
  ('00000000-0000-4000-8000-0000000799a3', '00000000-0000-4000-8000-000000079904', 'failed', 'component', pg_temp.yesterday(3), 'web', '{"type":"component","provider":"fourth-model"}');
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status, created_at, trigger_type, is_component_execution) VALUES
  ('00000000-0000-4000-8000-0000000799a4', '00000000-0000-4000-8000-0000000799a1', '00000000-0000-4000-8000-000000079904', 'failed', pg_temp.yesterday(2), 'manual', false),
  ('00000000-0000-4000-8000-0000000799a5', '00000000-0000-4000-8000-0000000799a2', '00000000-0000-4000-8000-000000079904', 'failed', pg_temp.yesterday(3), 'app_run', true);
INSERT INTO public.pipelines (id, user_id, root_node_id, pipeline_type, activation_mode, mode, input_prompt, target_duration_seconds, format, created_at) VALUES
  ('00000000-0000-4000-8000-0000000799a6', '00000000-0000-4000-8000-000000079904', 'n', 'story_to_video', 'interactive', 'auto', 'x', 10, 'short_film', pg_temp.yesterday(4));
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, provider_cost, workflow_execution_id, pipeline_id, input_data) VALUES
  ('00000000-0000-4000-8000-0000000799b1', '00000000-0000-4000-8000-000000079904', 'completed', 'generate-image', pg_temp.yesterday(2), 'internal', 1, '00000000-0000-4000-8000-0000000799a4', NULL, '{"type":"generate-image","provider":"fourth-model"}'),
  ('00000000-0000-4000-8000-0000000799b2', '00000000-0000-4000-8000-000000079904', 'failed', 'generate-image', pg_temp.yesterday(2) + interval '1 second', 'internal', 0, '00000000-0000-4000-8000-0000000799a4', NULL, '{"type":"generate-image","provider":"fourth-model"}'),
  ('00000000-0000-4000-8000-0000000799b3', '00000000-0000-4000-8000-000000079904', 'failed', 'generate-image', pg_temp.yesterday(2) + interval '2 seconds', 'internal', 0, '00000000-0000-4000-8000-0000000799a4', NULL, '{"type":"generate-image","provider":"fourth-model"}'),
  ('00000000-0000-4000-8000-0000000799b4', '00000000-0000-4000-8000-000000079904', 'failed', 'generate-image', pg_temp.yesterday(2) + interval '3 seconds', 'internal', 0, '00000000-0000-4000-8000-0000000799a4', NULL, '{"type":"generate-image","provider":"fourth-model"}'),
  ('00000000-0000-4000-8000-0000000799b5', '00000000-0000-4000-8000-000000079904', 'completed', 'generate-image', pg_temp.yesterday(3) + interval '1 second', 'internal', 2, '00000000-0000-4000-8000-0000000799a5', NULL, '{"type":"generate-image","provider":"fourth-model"}'),
  ('00000000-0000-4000-8000-0000000799b6', '00000000-0000-4000-8000-000000079904', 'failed', 'generate-image', pg_temp.yesterday(4) + interval '1 second', 'internal', 0, NULL, '00000000-0000-4000-8000-0000000799a6', '{"type":"generate-image","provider":"fourth-model"}'),
  ('00000000-0000-4000-8000-0000000799b7', '00000000-0000-4000-8000-000000079904', 'failed', 'generate-image', pg_temp.yesterday(4) + interval '2 seconds', 'internal', 0, NULL, '00000000-0000-4000-8000-0000000799a6', '{"type":"generate-image","provider":"fourth-model"}');
INSERT INTO public.copilot_threads (id, user_id, workflow_id, user_turn_count) VALUES
  ('00000000-0000-4000-8000-0000000799c1', '00000000-0000-4000-8000-000000079904', '00000000-0000-4000-8000-0000000799a1', 1);
INSERT INTO public.copilot_turns (id, thread_id, user_id, status, model_id, cost_usd, started_at) VALUES
  ('00000000-0000-4000-8000-0000000799c2', '00000000-0000-4000-8000-0000000799c1', '00000000-0000-4000-8000-000000079904', 'completed', 'fourth-words', 4, pg_temp.yesterday(5));
INSERT INTO public.llm_calls (user_id, role, task, model_id, cost_usd, success, created_at) VALUES
  ('00000000-0000-4000-8000-000000079904', 'writer', 'script', 'fourth-words', 8, true, pg_temp.yesterday(5));
-- And one from long before, of a day that is counted no more.
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, workflow_execution_id, input_data) VALUES
  ('00000000-0000-4000-8000-0000000799b8', '00000000-0000-4000-8000-000000079904', 'completed', 'generate-image', now() - interval '36 days', 'internal', '00000000-0000-4000-8000-0000000799a4', '{"type":"generate-image"}');
SELECT pg_temp.count_yesterday();
-- Asked for: a workflow, a component and a film. In a row: the component and the film; the workflow made something.
SELECT pg_temp.assert_eq('yesterday, before anything was deleted', pg_temp.of_the_fourth(),
  '3 7 1 6 2 15.000000 2 | component customer 1 0.000000, copilot-turn customer 1 4.000000, generate-image customer 7 3.000000, pipeline-call customer 1 8.000000');
DELETE FROM public.workflows WHERE user_id = '00000000-0000-4000-8000-000000079904';
DELETE FROM public.pipelines WHERE id = '00000000-0000-4000-8000-0000000799a6';
SELECT pg_temp.assert_eq('the runs stay, and no longer say what they were part of',
  (SELECT concat_ws(' ', count(*), count(workflow_execution_id), count(pipeline_id)) FROM public.jobs WHERE user_id = '00000000-0000-4000-8000-000000079904'), '9 0 0');
SELECT pg_temp.assert_eq('what they were part of is kept where their day is counted again',
  (SELECT string_agg(right(p.run::text, 2), ' ' ORDER BY p.run) FROM public.analytics_run_places p WHERE p.user_id = '00000000-0000-4000-8000-000000079904'), 'b1 b2 b3 b4 b5 b6 b7');
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('and yesterday is counted as it was', pg_temp.of_the_fourth(),
  '3 7 1 6 2 15.000000 2 | component customer 1 0.000000, copilot-turn customer 1 4.000000, generate-image customer 7 3.000000, pipeline-call customer 1 8.000000');
DELETE FROM public.jobs WHERE id IN ('00000000-0000-4000-8000-0000000799b2', '00000000-0000-4000-8000-0000000799b5', '00000000-0000-4000-8000-0000000799b7');
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('also when the runs are deleted after it', pg_temp.of_the_fourth(),
  '3 7 1 6 2 15.000000 2 | component customer 1 0.000000, copilot-turn customer 1 4.000000, generate-image customer 7 3.000000, pipeline-call customer 1 8.000000');
SELECT pg_temp.assert_eq('what a deleted run was part of is not kept twice, and whose it is is kept',
  (SELECT concat_ws(' ', count(*), count(j.id), count(p.user_id)) FROM public.analytics_run_places p LEFT JOIN public.jobs j ON j.id = p.run WHERE j.id IS NULL OR j.user_id = '00000000-0000-4000-8000-000000079904'), '4 4 4');
DELETE FROM public.profiles WHERE id = '00000000-0000-4000-8000-000000079904';
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('with its account gone, what it cost stays with nobody''s runs', pg_temp.of_the_fourth(),
  'component none 1 0.000000, copilot-turn none 1 4.000000, generate-image none 7 3.000000, pipeline-call none 1 8.000000');
SELECT pg_temp.assert_eq('and names nobody',
  (SELECT concat_ws(' ', count(*), count(user_id), count(*) FILTER (WHERE created_at <> pg_temp.yesterday(0))) FROM public.analytics_deleted_runs WHERE model LIKE 'fourth-%'), '10 0 0');
CREATE FUNCTION pg_temp.places_of_nothing() RETURNS bigint
LANGUAGE sql AS $$ SELECT count(*) FROM public.analytics_run_places p WHERE NOT EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = p.run) $$;
SELECT pg_temp.assert_eq('nor is what its runs were part of kept, nor that it asked', (SELECT concat_ws(' ', pg_temp.places_of_nothing(), (SELECT count(*) FROM public.analytics_deleted_asks))), '0 0');

-- ── Asked for, and deleted before its day was counted ──────────────────────
-- Yesterday, of a fifth account: a workflow run through the API, one a schedule ran, a component inside a workflow with a
-- text of it that says no run and was kept as it was made, a film of its own and one a workflow started.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000079905', 'af-e@af.test', '{}', 'authenticated', 'authenticated');
INSERT INTO public.projects (id, user_id, name) VALUES ('00000000-0000-4000-8000-0000000798a0', '00000000-0000-4000-8000-000000079905', 'af');
INSERT INTO public.workflows (id, project_id, user_id, name, created_at) VALUES
  ('00000000-0000-4000-8000-0000000798a1', '00000000-0000-4000-8000-0000000798a0', '00000000-0000-4000-8000-000000079905', 'one', pg_temp.yesterday(1));
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status, created_at, trigger_type, is_component_execution, node_states) VALUES
  ('00000000-0000-4000-8000-0000000798a2', '00000000-0000-4000-8000-0000000798a1', '00000000-0000-4000-8000-000000079905', 'completed', pg_temp.yesterday(2), 'api', false, '{}'),
  ('00000000-0000-4000-8000-0000000798a3', '00000000-0000-4000-8000-0000000798a1', '00000000-0000-4000-8000-000000079905', 'completed', pg_temp.yesterday(3), 'schedule', false, '[]'),
  ('00000000-0000-4000-8000-0000000798a4', '00000000-0000-4000-8000-0000000798a1', '00000000-0000-4000-8000-000000079905', 'completed', pg_temp.yesterday(4), 'app_run', true,
   '{"n1":{"jobId":"00000000-0000-4000-8000-0000000798b4"},"n2":{"jobId":"not one"},"n3":"nothing"}');
INSERT INTO public.pipelines (id, user_id, root_node_id, pipeline_type, activation_mode, mode, input_prompt, target_duration_seconds, format, created_at, workflow_execution_id) VALUES
  ('00000000-0000-4000-8000-0000000798a5', '00000000-0000-4000-8000-000000079905', 'n', 'story_to_video', 'interactive', 'auto', 'x', 10, 'short_film', pg_temp.yesterday(5), NULL),
  ('00000000-0000-4000-8000-0000000798a6', '00000000-0000-4000-8000-000000079905', 'n', 'story_to_video', 'interactive', 'auto', 'x', 10, 'short_film', pg_temp.yesterday(5), '00000000-0000-4000-8000-0000000798a2');
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, source_detail, workflow_execution_id, input_data) VALUES
  ('00000000-0000-4000-8000-0000000798b1', '00000000-0000-4000-8000-000000079905', 'completed', 'generate-image', pg_temp.yesterday(2), 'internal', 'orchestrator', '00000000-0000-4000-8000-0000000798a2', '{"type":"generate-image","node_id":"n1"}'),
  ('00000000-0000-4000-8000-0000000798b2', '00000000-0000-4000-8000-000000079905', 'completed', 'generate-image', pg_temp.yesterday(3), 'internal', 'orchestrator', '00000000-0000-4000-8000-0000000798a3', '{"type":"generate-image","node_id":"n1"}'),
  ('00000000-0000-4000-8000-0000000798b3', '00000000-0000-4000-8000-000000079905', 'completed', 'generate-image', pg_temp.yesterday(4), 'internal', 'orchestrator', '00000000-0000-4000-8000-0000000798a4', '{"type":"generate-image","node_id":"n4"}'),
  ('00000000-0000-4000-8000-0000000798b4', '00000000-0000-4000-8000-000000079905', 'completed', 'llm-chat', pg_temp.yesterday(4) + interval '1 second', 'internal', NULL, NULL, '{"type":"llm-chat","node_id":"n1"}');
SELECT public.analytics_place_run_steps(ARRAY['00000000-0000-4000-8000-0000000798b4']::uuid[], '00000000-0000-4000-8000-0000000798a4');
DELETE FROM public.pipelines WHERE user_id = '00000000-0000-4000-8000-000000079905';
DELETE FROM public.workflows WHERE user_id = '00000000-0000-4000-8000-000000079905';
SELECT pg_temp.count_yesterday();
-- Asked: the workflow and the film of its own. Results: the workflow's and the schedule's; nothing of the component's inside.
SELECT pg_temp.assert_eq('what somebody asked for and deleted the same day was asked for; what a schedule ran was not',
  (SELECT concat_ws(' ', d.asked, d.runs, d.succeeded) FROM public.customer_days d WHERE d.user_id = '00000000-0000-4000-8000-000000079905' AND d.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date), '2 2 2');
DELETE FROM public.jobs WHERE user_id = '00000000-0000-4000-8000-000000079905';
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('also when its runs are deleted too',
  (SELECT concat_ws(' ', d.asked, d.runs, d.succeeded) FROM public.customer_days d WHERE d.user_id = '00000000-0000-4000-8000-000000079905' AND d.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date), '2 2 2');
SELECT pg_temp.assert_eq('each once', (SELECT concat_ws(' ', (SELECT count(*) FROM public.analytics_deleted_asks), pg_temp.places_of_nothing())), '2 0');
SELECT public.analytics_forget_old((now() AT TIME ZONE 'UTC')::date + 38);
SELECT pg_temp.assert_eq('for as long as its day is counted again', (SELECT count(*)::text FROM public.analytics_deleted_asks), '2');
SELECT public.analytics_forget_old((now() AT TIME ZONE 'UTC')::date + 41);
SELECT pg_temp.assert_eq('and no longer', (SELECT count(*)::text FROM public.analytics_deleted_asks), '0');
-- A run that goes as its account does asks for nothing, and stops nothing.
INSERT INTO public.workflows (id, project_id, user_id, name, created_at) VALUES
  ('00000000-0000-4000-8000-0000000798a7', '00000000-0000-4000-8000-0000000798a0', '00000000-0000-4000-8000-000000079905', 'two', pg_temp.yesterday(1));
INSERT INTO public.workflow_executions (workflow_id, user_id, status, created_at, trigger_type) VALUES
  ('00000000-0000-4000-8000-0000000798a7', '00000000-0000-4000-8000-000000079905', 'completed', pg_temp.yesterday(2), 'manual');
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000000079905';
SELECT pg_temp.assert_eq('an account takes with it that it asked', (SELECT concat_ws(' ', (SELECT count(*) FROM public.profiles WHERE id = '00000000-0000-4000-8000-000000079905'), (SELECT count(*) FROM public.analytics_deleted_asks))), '0 0');

-- ── A film that was refused, a pack of tools, and what nobody may be able to say ─────
-- Yesterday, of a tenth account: a podcast pack, whose two tools failed; calls that say they cost nothing that can be
-- added up, and far too many that each cost the most there is; and more visits than a day has time for.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000079910', 'af-j@af.test', '{}', 'authenticated', 'authenticated');
INSERT INTO public.pipelines (id, user_id, root_node_id, pipeline_type, activation_mode, mode, input_prompt, target_duration_seconds, format, created_at) VALUES
  ('00000000-0000-4000-8000-0000000794a1', '00000000-0000-4000-8000-000000079910', 'n', 'story_to_video', 'interactive', 'auto', 'x', 10, 'short_film', now()),
  ('00000000-0000-4000-8000-0000000794a2', '00000000-0000-4000-8000-000000079910', 'n', 'story_to_video', 'interactive', 'auto', 'x', 10, 'short_film', now() - interval '6 minutes');
DELETE FROM public.pipelines WHERE user_id = '00000000-0000-4000-8000-000000079910';
SELECT pg_temp.assert_eq('a film that was refused, whose row goes in the same moments, was not asked for; one that ran was',
  (SELECT count(*)::text FROM public.analytics_deleted_asks a WHERE a.user_id = '00000000-0000-4000-8000-000000079910'), '1');
DELETE FROM public.analytics_deleted_asks WHERE user_id = '00000000-0000-4000-8000-000000079910';
-- What the accounts before this one left of the day was counted with their runs in it.
DELETE FROM public.model_days WHERE day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date;
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, started_at, source, provider, input_data) VALUES
  ('00000000-0000-4000-8000-0000000794b1', '00000000-0000-4000-8000-000000079910', 'completed', 'podcast-pack', pg_temp.yesterday(2), pg_temp.yesterday(2), 'web', 'podcast-pack', '{"type":"podcast-pack"}'),
  ('00000000-0000-4000-8000-0000000794b2', '00000000-0000-4000-8000-000000079910', 'failed', 'tighten-episode', pg_temp.yesterday(2) + interval '1 second', NULL, 'internal', 'use-case', '{"type":"tighten-episode"}'),
  ('00000000-0000-4000-8000-0000000794b3', '00000000-0000-4000-8000-000000079910', 'failed', 'chapters', pg_temp.yesterday(2) + interval '2 seconds', NULL, 'internal', 'use-case', '{"type":"chapters"}');
CREATE FUNCTION pg_temp.of_the_tenth() RETURNS text
LANGUAGE sql AS $$
  SELECT concat_ws(' ', d.asked, d.runs, d.succeeded, d.failed, d.cost_usd, d.visits, d.visit_seconds) FROM public.customer_days d
  WHERE d.user_id = '00000000-0000-4000-8000-000000079910' AND d.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date
$$;
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('a pack that only starts others is what was asked for, and no result that worked: its tools are', pg_temp.of_the_tenth(), '1 2 0 2 0.000000 0 0');
DELETE FROM public.jobs WHERE id IN ('00000000-0000-4000-8000-0000000794b1', '00000000-0000-4000-8000-0000000794b2');
SELECT pg_temp.assert_eq('also once it is deleted',
  (SELECT string_agg(concat_ws(' ', r.kind, r.is_result, r.asked), ', ' ORDER BY r.kind) FROM public.analytics_deleted_runs r WHERE r.user_id = '00000000-0000-4000-8000-000000079910'), 'podcast-pack f t, tighten-episode t f');
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('and its day is counted as it was', pg_temp.of_the_tenth(), '1 2 0 2 0.000000 0 0');
INSERT INTO public.llm_calls (user_id, role, task, model_id, cost_usd, success, created_at) VALUES
  ('00000000-0000-4000-8000-000000079910', 'writer', 'script', 'no-number', 'NaN', true, pg_temp.yesterday(5)),
  ('00000000-0000-4000-8000-000000079910', 'writer', 'script', 'no-number', -100, true, pg_temp.yesterday(5)),
  ('00000000-0000-4000-8000-000000079910', 'writer', 'script', 'no-number', 0.25, true, pg_temp.yesterday(5));
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('a call that says it cost no number, or less than nothing, adds nothing to its day', pg_temp.of_the_tenth(), '1 2 0 2 0.250000 0 0');
SELECT pg_temp.assert_eq('nor to its model''s',
  (SELECT concat_ws(' ', m.runs, m.cost_usd) FROM public.model_days m WHERE m.model = 'no-number' AND m.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date), '3 0.250000');
INSERT INTO public.llm_calls (user_id, role, task, model_id, cost_usd, success, created_at)
SELECT '00000000-0000-4000-8000-000000079910', 'writer', 'script', 'no-number', 9999.999999, true, pg_temp.yesterday(5) FROM generate_series(1, 10100);
INSERT INTO public.visitor_sessions (id, visitor_id, user_id, started_at, last_seen_at, site, landing_path, channel)
SELECT gen_random_uuid(), '00000000-0000-4000-8000-0000000794c1', '00000000-0000-4000-8000-000000079910', pg_temp.yesterday(1), pg_temp.yesterday(20), 'nodaro.ai', '/', 'direct' FROM generate_series(1, 50000);
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('whoever sends more than a day can hold does not stop the count: it holds the most it can', pg_temp.of_the_tenth(), '1 2 0 2 99999999.000000 50000 2147483647');
SELECT pg_temp.assert_eq('nor the models''', (SELECT m.cost_usd::text FROM public.model_days m WHERE m.model = 'no-number' AND m.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date), '99999999.000000');
SELECT pg_temp.assert_eq('nor the week''s summary', (SELECT concat_ws(' ', w.visits, w.seconds) FROM public.analytics_week_visits(pg_temp.yesterday(0), pg_temp.yesterday(24)) w WHERE w.user_id = '00000000-0000-4000-8000-000000079910'), '50000 2147483647');
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000000079910';
DELETE FROM public.analytics_deleted_runs WHERE model = 'no-number';
DELETE FROM public.model_days WHERE model = 'no-number';

-- Where days are not counted, nothing is kept of a step either.
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, input_data) VALUES
  ('00000000-0000-4000-8000-0000000794d1', '00000000-0000-4000-8000-000000079901', 'completed', 'llm-chat', pg_temp.yesterday(1), 'internal', '{"type":"llm-chat","node_id":"n1"}');
DELETE FROM public.analytics_sync_state WHERE name = 'days:counted';
SELECT public.analytics_place_run_steps(ARRAY['00000000-0000-4000-8000-0000000794d1']::uuid[], '00000000-0000-4000-8000-0000000794d2');
SELECT pg_temp.assert_eq('where days are not counted, nothing is kept of a step', (SELECT count(*)::text FROM public.analytics_run_places p WHERE p.run = '00000000-0000-4000-8000-0000000794d1'), '0');
INSERT INTO public.analytics_sync_state (name) VALUES ('days:counted');
SELECT public.analytics_place_run_steps(ARRAY['00000000-0000-4000-8000-0000000794d1']::uuid[], '00000000-0000-4000-8000-0000000794d2');
SELECT pg_temp.assert_eq('and where they are it is', (SELECT count(*)::text FROM public.analytics_run_places p WHERE p.run = '00000000-0000-4000-8000-0000000794d1'), '1');
DELETE FROM public.jobs WHERE id = '00000000-0000-4000-8000-0000000794d1';

-- What cannot be seen inside one transaction: how the counts stand beside each other and beside what is deleted.
SELECT pg_temp.assert_eq('a run that names its steps is read once, however many there are; one model count goes at a time; and an account is held before its days',
  (SELECT concat_ws(' ', bool_or(p.proname = 'analytics_place_steps' AND p.prosrc LIKE '%named AS MATERIALIZED (%'), bool_or(p.proname = 'analytics_refresh_model_days' AND p.prosrc LIKE '%pg_advisory_xact_lock%v_at := clock_timestamp()%'),
     bool_or(p.proname = 'analytics_refresh_customer_days' AND p.prosrc LIKE '%FOR KEY SHARE OF a%' AND p.prosrc LIKE '%foreign_key_violation OR deadlock_detected%'))
   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'), 't t t');
SELECT pg_temp.assert_eq('a name of a deleted account''s run is looked for by it',
  (SELECT string_agg(i.indexname, ' ' ORDER BY i.indexname) FROM pg_indexes i WHERE i.schemaname = 'public' AND i.tablename = 'model_days' AND i.indexname LIKE 'idx%'), 'idx_model_days_kind idx_model_days_model');

-- ── What the server makes by itself ────────────────────────────────────────
-- Yesterday, of a sixth account, of whose steps nothing was kept as they were made. A schedule's workflow: a component, an episode tool that failed, two texts, the second of
-- a step that has the number of one of the component's, and a text that failed before it was said of which step it is.
-- A text of a workflow an assistant ran, which says the assistant. A post published at its time. Passed on for the person
-- using an app of ours: a picture that says the app, and one that says what it was asked with. Of something that does not
-- say so: a speech the video director asked for and a panel of a reference sheet. Inside the component: another component,
-- a list's two texts, a text of its own number, and a text that failed before it was said.
CREATE FUNCTION pg_temp.of_the_sixth() RETURNS text
LANGUAGE sql AS $$
  SELECT concat_ws(' ', d.asked, d.runs, d.succeeded, d.failed, d.failed_in_a_row) FROM public.customer_days d
  WHERE d.user_id = '00000000-0000-4000-8000-000000079906' AND d.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date
$$;
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000079906', 'af-f@af.test', '{}', 'authenticated', 'authenticated');
INSERT INTO public.projects (id, user_id, name) VALUES ('00000000-0000-4000-8000-0000000797a0', '00000000-0000-4000-8000-000000079906', 'af');
INSERT INTO public.workflows (id, project_id, user_id, name, created_at) VALUES
  ('00000000-0000-4000-8000-0000000797a1', '00000000-0000-4000-8000-0000000797a0', '00000000-0000-4000-8000-000000079906', 'one', pg_temp.yesterday(1)),
  ('00000000-0000-4000-8000-0000000797a2', '00000000-0000-4000-8000-0000000797a0', '00000000-0000-4000-8000-000000079906', 'a component', pg_temp.yesterday(1));
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, source_detail, provider, mcp_client, submission_context, input_data) VALUES
  ('00000000-0000-4000-8000-0000000797b1', '00000000-0000-4000-8000-000000079906', 'completed', 'component', pg_temp.yesterday(2) + interval '1 second', 'internal', NULL, 'component', NULL, NULL, '{"type":"component"}'),
  ('00000000-0000-4000-8000-0000000797b2', '00000000-0000-4000-8000-000000079906', 'failed', 'tighten-episode', pg_temp.yesterday(2) + interval '2 seconds', 'internal', NULL, 'use-case', NULL, NULL, '{"type":"tighten-episode"}'),
  ('00000000-0000-4000-8000-0000000797b3', '00000000-0000-4000-8000-000000079906', 'completed', 'llm-chat', pg_temp.yesterday(2) + interval '3 seconds', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat","node_id":"n9"}'),
  ('00000000-0000-4000-8000-0000000797b4', '00000000-0000-4000-8000-000000079906', 'completed', 'llm-chat', pg_temp.yesterday(3) + interval '4 seconds', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat","node_id":"n2"}'),
  ('00000000-0000-4000-8000-0000000797b5', '00000000-0000-4000-8000-000000079906', 'failed', 'llm-chat', pg_temp.yesterday(2) + interval '5 seconds', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat"}'),
  ('00000000-0000-4000-8000-0000000797b6', '00000000-0000-4000-8000-000000079906', 'completed', 'llm-chat', pg_temp.yesterday(2) + interval '6 seconds', 'mcp', 'Claude', NULL, 'Claude', NULL, '{"type":"llm-chat","node_id":"n1"}'),
  ('00000000-0000-4000-8000-0000000797b7', '00000000-0000-4000-8000-000000079906', 'completed', 'social-publish', pg_temp.yesterday(6), 'internal', 'social-publish-worker', NULL, NULL, NULL, '{"type":"social-publish","scheduled":true}'),
  ('00000000-0000-4000-8000-0000000797b8', '00000000-0000-4000-8000-000000079906', 'completed', 'generate-image', pg_temp.yesterday(6) + interval '1 second', 'internal', NULL, NULL, NULL, NULL, '{"type":"generate-image","origin":"studio"}'),
  ('00000000-0000-4000-8000-0000000797b9', '00000000-0000-4000-8000-000000079906', 'failed', 'generate-image', pg_temp.yesterday(6) + interval '2 seconds', 'internal', NULL, NULL, NULL, '{"attemptId":"x"}', '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-0000000797ba', '00000000-0000-4000-8000-000000079906', 'completed', 'text-to-speech', pg_temp.yesterday(6) + interval '3 seconds', 'internal', NULL, 'elevenlabs', NULL, NULL, '{"type":"text-to-speech"}'),
  ('00000000-0000-4000-8000-0000000797bb', '00000000-0000-4000-8000-000000079906', 'failed', 'generate-character-asset', pg_temp.yesterday(6) + interval '4 seconds', 'internal', NULL, NULL, NULL, NULL, '{"type":"generate-character-asset"}'),
  ('00000000-0000-4000-8000-0000000797c1', '00000000-0000-4000-8000-000000079906', 'completed', 'component', pg_temp.yesterday(3) + interval '1 second', 'internal', NULL, 'component', NULL, NULL, '{"type":"component"}'),
  ('00000000-0000-4000-8000-0000000797c2', '00000000-0000-4000-8000-000000079906', 'completed', 'llm-chat', pg_temp.yesterday(3) + interval '2 seconds', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat","node_id":"n2"}'),
  ('00000000-0000-4000-8000-0000000797c3', '00000000-0000-4000-8000-000000079906', 'completed', 'llm-chat', pg_temp.yesterday(3) + interval '3 seconds', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat","node_id":"n2"}'),
  ('00000000-0000-4000-8000-0000000797c4', '00000000-0000-4000-8000-000000079906', 'completed', 'llm-chat', pg_temp.yesterday(3) + interval '5 seconds', 'mcp', 'Claude', NULL, 'Claude', NULL, '{"type":"llm-chat","node_id":"n3"}'),
  ('00000000-0000-4000-8000-0000000797c5', '00000000-0000-4000-8000-000000079906', 'failed', 'llm-chat', pg_temp.yesterday(3) + interval '6 seconds', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat"}');
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status, created_at, completed_at, trigger_type, is_component_execution, node_states) VALUES
  ('00000000-0000-4000-8000-0000000797a3', '00000000-0000-4000-8000-0000000797a1', '00000000-0000-4000-8000-000000079906', 'failed', pg_temp.yesterday(2), pg_temp.yesterday(5), 'schedule', false,
   '{"n1":{"status":"completed","nodeType":"component","jobId":"00000000-0000-4000-8000-0000000797b1"},"n9":{"status":"completed","nodeType":"llm-chat","jobId":"00000000-0000-4000-8000-0000000797b3"},"n2":{"status":"completed","nodeType":"llm-chat","jobId":"00000000-0000-4000-8000-0000000797b4"}}'),
  ('00000000-0000-4000-8000-0000000797a4', '00000000-0000-4000-8000-0000000797a2', '00000000-0000-4000-8000-000000079906', 'failed', pg_temp.yesterday(3), pg_temp.yesterday(3) + interval '10 minutes', 'app_run', true,
   '{"n1":{"status":"completed","nodeType":"component","jobId":"00000000-0000-4000-8000-0000000797c1"},
     "n2":{"status":"failed","nodeType":"llm-chat","jobIds":["00000000-0000-4000-8000-0000000797c2","00000000-0000-4000-8000-0000000797c3","not one"]},
     "n3":{"status":"completed","nodeType":"llm-chat","jobId":"00000000-0000-4000-8000-0000000797c4"},
     "n4":{"status":"failed","nodeType":"llm-chat"}, "n5":"nothing"}');
SELECT pg_temp.count_yesterday();
-- Results: the component, the episode tool, the two texts, the assistant's, the post and the two pictures. Asked for and
-- in a row: the pictures, of which the second failed.
SELECT pg_temp.assert_eq('what the server makes for somebody is a result, and nothing of a component''s inside is, nor what is a step of something that does not say so',
  pg_temp.of_the_sixth(), '2 8 6 2 1');
SELECT pg_temp.assert_eq('what the inside of another run names is known by itself',
  (SELECT string_agg(right(p.run::text, 2), ' ' ORDER BY p.run) FROM public.analytics_run_places p JOIN public.jobs j ON j.id = p.run WHERE j.user_id = '00000000-0000-4000-8000-000000079906' AND NOT p.is_result AND p.attempt IS NULL), 'c1 c2 c3 c4');
SELECT public.analytics_place_steps((pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date, (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date + 1);
SELECT pg_temp.assert_eq('once', (SELECT count(*)::text FROM public.analytics_run_places p JOIN public.jobs j ON j.id = p.run WHERE j.user_id = '00000000-0000-4000-8000-000000079906'), '4');
DELETE FROM public.workflows WHERE user_id = '00000000-0000-4000-8000-000000079906';
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('its workflows gone, they are counted as they were', pg_temp.of_the_sixth(), '2 8 6 2 1');
DELETE FROM public.jobs WHERE user_id = '00000000-0000-4000-8000-000000079906';
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('and when they go too', pg_temp.of_the_sixth(), '2 8 6 2 1');
SELECT pg_temp.assert_eq('each kept as what it was',
  (SELECT concat_ws(' ', count(*), count(*) FILTER (WHERE d.is_result), count(*) FILTER (WHERE d.asked), count(d.attempt)) FROM public.analytics_deleted_runs d WHERE d.user_id = '00000000-0000-4000-8000-000000079906'), '16 8 2 2');
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000000079906';

-- Yesterday, of a seventh account: steps that were kept as they were made, of runs that still go on and name none of them.
-- Of a component asked for in the app: a text, one that failed before it was said of which step it is, another component
-- and a run that says its own parent. Of a workflow a schedule runs: a text, a picture that says nothing of itself, with a
-- run of its own, and a text that failed before it was said. A text of the inside of an episode tool. A text of a run that
-- is gone, and one that nothing was kept of.
CREATE FUNCTION pg_temp.of_the_seventh() RETURNS text
LANGUAGE sql AS $$
  SELECT concat_ws(' ', d.asked, d.runs, d.succeeded, d.failed, d.failed_in_a_row) FROM public.customer_days d
  WHERE d.user_id = '00000000-0000-4000-8000-000000079907' AND d.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date
$$;
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000079907', 'af-g@af.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000079908', 'af-h@af.test', '{}', 'authenticated', 'authenticated');
INSERT INTO public.projects (id, user_id, name) VALUES ('00000000-0000-4000-8000-0000000796a0', '00000000-0000-4000-8000-000000079907', 'af');
INSERT INTO public.workflows (id, project_id, user_id, name, created_at) VALUES
  ('00000000-0000-4000-8000-0000000796a1', '00000000-0000-4000-8000-0000000796a0', '00000000-0000-4000-8000-000000079907', 'one', pg_temp.yesterday(1));
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status, created_at, trigger_type, is_component_execution, node_states) VALUES
  ('00000000-0000-4000-8000-0000000796e1', '00000000-0000-4000-8000-0000000796a1', '00000000-0000-4000-8000-000000079907', 'running', pg_temp.yesterday(3), 'app_run', true, '{"n1":{"status":"running"}}'),
  ('00000000-0000-4000-8000-0000000796e2', '00000000-0000-4000-8000-0000000796a1', '00000000-0000-4000-8000-000000079907', 'running', pg_temp.yesterday(4), 'schedule', false, '{}'),
  ('00000000-0000-4000-8000-0000000796e3', '00000000-0000-4000-8000-0000000796a1', '00000000-0000-4000-8000-000000079907', 'running', pg_temp.yesterday(5), 'use_case', false, '{}');
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, provider, parent_job_id, input_data) VALUES
  ('00000000-0000-4000-8000-000007960000', '00000000-0000-4000-8000-000000079907', 'completed', 'component', pg_temp.yesterday(3), 'web', 'component', NULL, '{"type":"component"}'),
  ('00000000-0000-4000-8000-000007960001', '00000000-0000-4000-8000-000000079907', 'completed', 'llm-chat', pg_temp.yesterday(3) + interval '1 minute', 'internal', NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  ('00000000-0000-4000-8000-000007960002', '00000000-0000-4000-8000-000000079907', 'failed', 'llm-chat', pg_temp.yesterday(3) + interval '2 minutes', 'internal', NULL, NULL, '{"type":"llm-chat"}'),
  ('00000000-0000-4000-8000-000007960003', '00000000-0000-4000-8000-000000079907', 'failed', 'component', pg_temp.yesterday(3) + interval '3 minutes', 'internal', 'component', NULL, '{"type":"component"}'),
  ('00000000-0000-4000-8000-000007960004', '00000000-0000-4000-8000-000000079907', 'completed', 'llm-chat', pg_temp.yesterday(3) + interval '4 minutes', 'internal', NULL, '00000000-0000-4000-8000-000007960001', '{"type":"llm-chat"}'),
  ('00000000-0000-4000-8000-000007960005', '00000000-0000-4000-8000-000000079907', 'completed', 'llm-chat', pg_temp.yesterday(4) + interval '1 minute', 'mcp', NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  ('00000000-0000-4000-8000-000007960006', '00000000-0000-4000-8000-000000079907', 'completed', 'generate-image', pg_temp.yesterday(4) + interval '2 minutes', 'internal', NULL, NULL, '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000007960007', '00000000-0000-4000-8000-000000079907', 'completed', 'llm-chat', pg_temp.yesterday(4) + interval '3 minutes', 'internal', NULL, '00000000-0000-4000-8000-000007960006', '{"type":"llm-chat"}'),
  ('00000000-0000-4000-8000-000007960008', '00000000-0000-4000-8000-000000079907', 'failed', 'llm-chat', pg_temp.yesterday(4) + interval '4 minutes', 'internal', NULL, NULL, '{"type":"llm-chat"}'),
  ('00000000-0000-4000-8000-000007960009', '00000000-0000-4000-8000-000000079907', 'failed', 'llm-chat', pg_temp.yesterday(5), 'internal', NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  ('00000000-0000-4000-8000-000007960010', '00000000-0000-4000-8000-000000079908', 'completed', 'llm-chat', pg_temp.yesterday(5), 'internal', NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  ('00000000-0000-4000-8000-000007960011', '00000000-0000-4000-8000-000000079907', 'failed', 'llm-chat', pg_temp.yesterday(5), 'internal', NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  ('00000000-0000-4000-8000-000007960012', '00000000-0000-4000-8000-000000079907', 'failed', 'llm-chat', pg_temp.yesterday(5), 'internal', NULL, NULL, '{"type":"llm-chat","node_id":"n1"}');
CREATE FUNCTION pg_temp.places_of_the_seventh() RETURNS text
LANGUAGE sql AS $$
  SELECT string_agg(concat_ws(' ', right(p.run::text, 2), p.is_result, right(p.attempt::text, 2)), ', ' ORDER BY p.run) FROM public.analytics_run_places p
  WHERE p.user_id = '00000000-0000-4000-8000-000000079907'
$$;
SELECT public.analytics_place_run_steps(ARRAY['00000000-0000-4000-8000-000007960001', '00000000-0000-4000-8000-000007960002', '00000000-0000-4000-8000-000007960003', '00000000-0000-4000-8000-000007960004']::uuid[], '00000000-0000-4000-8000-0000000796e1');
-- One of another account, one that is not there, and one twice.
SELECT public.analytics_place_run_steps(ARRAY['00000000-0000-4000-8000-000007960005', '00000000-0000-4000-8000-000007960006', '00000000-0000-4000-8000-000007960007', '00000000-0000-4000-8000-000007960008', '00000000-0000-4000-8000-000007960010', '00000000-0000-4000-8000-000007960099', '00000000-0000-4000-8000-000007960005']::uuid[], '00000000-0000-4000-8000-0000000796e2');
SELECT public.analytics_place_run_steps(ARRAY['00000000-0000-4000-8000-000007960001']::uuid[], '00000000-0000-4000-8000-0000000796e2');
SELECT public.analytics_place_run_steps(ARRAY['00000000-0000-4000-8000-000007960011']::uuid[], '00000000-0000-4000-8000-0000000796ff');
SELECT public.analytics_place_run_steps(ARRAY[]::uuid[], '00000000-0000-4000-8000-0000000796e1');
SELECT public.analytics_place_run_steps(ARRAY['00000000-0000-4000-8000-000007960012']::uuid[], '00000000-0000-4000-8000-0000000796e3');
SELECT pg_temp.assert_eq('a step is kept as it is made: no result of the inside of another run or of one that is gone, one of any other, and its run is the attempt',
  pg_temp.places_of_the_seventh(), '01 f e1, 02 f e1, 03 f e1, 04 f e1, 05 t e2, 06 t e2, 07 f e2, 08 t e2, 11 f ff, 12 f e3');
SELECT pg_temp.assert_eq('of the same account alone', (SELECT count(*)::text FROM public.analytics_run_places p WHERE p.run = '00000000-0000-4000-8000-000007960010'), '0');
SELECT pg_temp.count_yesterday();
-- Results: the component, the text, the picture and the failed text of the schedule's, and the one nothing was kept of. In
-- a row: none, since the schedule's run made something, and a step of nothing is no attempt.
SELECT pg_temp.assert_eq('while its run still goes on and names none of them, a step is counted as what it is', pg_temp.of_the_seventh(), '1 5 3 2 0');
-- Whatever goes first.
DELETE FROM public.jobs WHERE id IN ('00000000-0000-4000-8000-000007960001', '00000000-0000-4000-8000-000007960005');
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('a step that is deleted was what it was', pg_temp.of_the_seventh(), '1 5 3 2 0');
DELETE FROM public.workflows WHERE user_id = '00000000-0000-4000-8000-000000079907';
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('also with the run it was a step of', pg_temp.of_the_seventh(), '1 5 3 2 0');
DELETE FROM public.jobs WHERE id IN ('00000000-0000-4000-8000-000007960002', '00000000-0000-4000-8000-000007960006', '00000000-0000-4000-8000-000007960008');
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('and when it is deleted after it', pg_temp.of_the_seventh(), '1 5 3 2 0');
SELECT pg_temp.assert_eq('each kept once', concat_ws(' | ', pg_temp.places_of_the_seventh(), pg_temp.places_of_nothing(),
  (SELECT string_agg(concat_ws(' ', d.kind, d.status, d.is_result, right(d.attempt::text, 2)), ', ' ORDER BY d.created_at) FROM public.analytics_deleted_runs d WHERE d.user_id = '00000000-0000-4000-8000-000000079907')),
  -- A run goes with its parent.
  '03 f e1, 11 f ff, 12 f e3 | 0 | llm-chat completed f e1, llm-chat failed f e1, llm-chat completed f e1, llm-chat completed t e2, generate-image completed t e2, llm-chat completed f e2, llm-chat failed t e2');
-- As long as what people did, and with its account.
UPDATE public.analytics_run_places SET kept_at = now() - interval '761 days' WHERE run = '00000000-0000-4000-8000-000007960003';
UPDATE public.analytics_run_places SET kept_at = now() - interval '764 days' WHERE run = '00000000-0000-4000-8000-000007960011';
SELECT public.analytics_forget_old((now() AT TIME ZONE 'UTC')::date);
SELECT pg_temp.assert_eq('what a run was part of is kept for as long as what people did', pg_temp.places_of_the_seventh(), '03 f e1, 12 f e3');
INSERT INTO public.analytics_run_places (run, user_id, is_result) VALUES ('00000000-0000-4000-8000-0000079600ff', '00000000-0000-4000-8000-000000079907', false), ('00000000-0000-4000-8000-0000079600fe', '00000000-0000-4000-8000-000000079908', false);
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000000079907';
SELECT pg_temp.assert_eq('and goes with its account, also of a run that is not there any more',
  (SELECT string_agg(right(p.run::text, 2), ' ') FROM public.analytics_run_places p WHERE p.run::text LIKE '%0000796%'), 'fe');
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000000079908';

-- Yesterday, of an eighth account, of whose steps nothing was kept: a component's run that began the day before, and one
-- that began after. A third names an episode tool in it. The first names a text of its own, and what nothing should make of a component's: a text of a ninth
-- account, a run that says its workflow, one that says its film, one that says its parent, one that was asked for, one that
-- says no step and one that was kept as another run's. The second names a text of the day, and the ninth's own run one of
-- its own. One text is named by none.
CREATE FUNCTION pg_temp.of_the_eighth() RETURNS text
LANGUAGE sql AS $$
  SELECT concat_ws(' ', d.asked, d.runs) FROM public.customer_days d
  WHERE d.user_id = '00000000-0000-4000-8000-000000079908' AND d.day = (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date
$$;
CREATE FUNCTION pg_temp.places() RETURNS text
LANGUAGE sql AS $$ SELECT string_agg(concat_ws(' ', right(p.run::text, 2), p.is_result, right(p.user_id::text, 1)), ', ' ORDER BY p.run) FROM public.analytics_run_places p WHERE p.run::text LIKE '%00079500__' $$;
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000079908', 'af-h@af.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000079909', 'af-i@af.test', '{}', 'authenticated', 'authenticated');
INSERT INTO public.projects (id, user_id, name) VALUES
  ('00000000-0000-4000-8000-0000000795a0', '00000000-0000-4000-8000-000000079908', 'af'), ('00000000-0000-4000-8000-0000000795a1', '00000000-0000-4000-8000-000000079909', 'af');
INSERT INTO public.workflows (id, project_id, user_id, name, created_at) VALUES
  ('00000000-0000-4000-8000-0000000795a2', '00000000-0000-4000-8000-0000000795a0', '00000000-0000-4000-8000-000000079908', 'one', pg_temp.yesterday(1)),
  ('00000000-0000-4000-8000-0000000795a3', '00000000-0000-4000-8000-0000000795a1', '00000000-0000-4000-8000-000000079909', 'two', pg_temp.yesterday(1));
INSERT INTO public.workflow_executions (id, workflow_id, user_id, status, created_at, trigger_type, is_component_execution, node_states) VALUES
  ('00000000-0000-4000-8000-0000000795e1', '00000000-0000-4000-8000-0000000795a2', '00000000-0000-4000-8000-000000079908', 'completed', pg_temp.yesterday(0) - interval '10 minutes', 'app_run', true,
   (SELECT jsonb_object_agg('n' || n, jsonb_build_object('status', 'completed', 'jobId', '00000000-0000-4000-8000-00000795000' || n)) FROM generate_series(1, 8) n)),
  ('00000000-0000-4000-8000-0000000795e2', '00000000-0000-4000-8000-0000000795a2', '00000000-0000-4000-8000-000000079908', 'completed', pg_temp.yesterday(24), 'app_run', true, '{"n1":{"status":"completed","jobId":"00000000-0000-4000-8000-000007950009"}}'),
  ('00000000-0000-4000-8000-0000000795e5', '00000000-0000-4000-8000-0000000795a2', '00000000-0000-4000-8000-000000079908', 'completed', pg_temp.yesterday(0), 'app_run', true, '{"n1":{"status":"completed","jobId":"00000000-0000-4000-8000-000007950012"}}'),
  ('00000000-0000-4000-8000-0000000795e3', '00000000-0000-4000-8000-0000000795a2', '00000000-0000-4000-8000-000000079908', 'completed', pg_temp.yesterday(1), 'manual', false, '{}'),
  ('00000000-0000-4000-8000-0000000795e4', '00000000-0000-4000-8000-0000000795a3', '00000000-0000-4000-8000-000000079909', 'completed', pg_temp.yesterday(1), 'use_case', false, '{"n1":{"status":"completed","jobIds":["00000000-0000-4000-8000-000007950010"]}}');
INSERT INTO public.pipelines (id, user_id, root_node_id, pipeline_type, activation_mode, mode, input_prompt, target_duration_seconds, format, created_at) VALUES
  ('00000000-0000-4000-8000-0000000795f1', '00000000-0000-4000-8000-000000079908', 'n', 'story_to_video', 'interactive', 'auto', 'x', 10, 'short_film', pg_temp.yesterday(1));
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, source, source_detail, workflow_execution_id, pipeline_id, parent_job_id, input_data, provider)
SELECT v.id::uuid, v.user_id::uuid, 'completed', 'llm-chat', pg_temp.yesterday(0) + make_interval(mins => v.n), v.source, v.detail, v.execution::uuid, v.film::uuid, v.parent::uuid, v.input::jsonb, v.input::jsonb ->> 'provider'
FROM (VALUES
  (1, '00000000-0000-4000-8000-000007950001', '00000000-0000-4000-8000-000000079908', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  (2, '00000000-0000-4000-8000-000007950002', '00000000-0000-4000-8000-000000079909', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  (3, '00000000-0000-4000-8000-000007950003', '00000000-0000-4000-8000-000000079908', 'mcp', 'Claude', '00000000-0000-4000-8000-0000000795e3', NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  (4, '00000000-0000-4000-8000-000007950004', '00000000-0000-4000-8000-000000079908', 'internal', 'pipeline:script', NULL, '00000000-0000-4000-8000-0000000795f1', NULL, '{"type":"llm-chat","node_id":"n1"}'),
  (5, '00000000-0000-4000-8000-000007950005', '00000000-0000-4000-8000-000000079908', 'internal', NULL, NULL, NULL, '00000000-0000-4000-8000-000007950003', '{"type":"llm-chat","node_id":"n1"}'),
  (6, '00000000-0000-4000-8000-000007950006', '00000000-0000-4000-8000-000000079908', 'web', 'app.test', NULL, NULL, NULL, '{"type":"component","provider":"component"}'),
  (7, '00000000-0000-4000-8000-000007950007', '00000000-0000-4000-8000-000000079908', 'internal', 'social-publish-worker', NULL, NULL, NULL, '{"type":"social-publish"}'),
  (8, '00000000-0000-4000-8000-000007950008', '00000000-0000-4000-8000-000000079908', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  (9, '00000000-0000-4000-8000-000007950009', '00000000-0000-4000-8000-000000079908', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  (10, '00000000-0000-4000-8000-000007950010', '00000000-0000-4000-8000-000000079909', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  (11, '00000000-0000-4000-8000-000007950011', '00000000-0000-4000-8000-000000079908', 'internal', NULL, NULL, NULL, NULL, '{"type":"llm-chat","node_id":"n1"}'),
  (12, '00000000-0000-4000-8000-000007950012', '00000000-0000-4000-8000-000000079908', 'internal', NULL, NULL, NULL, NULL, '{"type":"tighten-episode","provider":"use-case"}')
) v(n, id, user_id, source, detail, execution, film, parent, input);
SELECT public.analytics_place_run_steps(ARRAY['00000000-0000-4000-8000-000007950008']::uuid[], '00000000-0000-4000-8000-0000000795e3');
SELECT public.analytics_place_steps((pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date + 1, (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date + 2);
SELECT public.analytics_place_steps((pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date - 1, (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date);
SELECT pg_temp.assert_eq('a range says of its own runs alone, of none after it and of none before it', pg_temp.places(), '08 t 8');
SELECT public.analytics_place_steps((pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date, (pg_temp.yesterday(0) AT TIME ZONE 'UTC')::date + 1, '00000000-0000-4000-8000-000000079908');
SELECT pg_temp.assert_eq('a step that is named is one of the same account''s, of a run that had begun, that nobody asked for, that says no run itself and was not kept',
  pg_temp.places(), '01 f 8, 08 t 8, 12 f 8');
SELECT pg_temp.count_yesterday();
SELECT pg_temp.assert_eq('of everybody, each account''s own', pg_temp.places(), '01 f 8, 08 t 8, 10 f 9, 12 f 8');
-- Results: what says its workflow, what says its film, what was asked for, the post, the workflow's step that was kept, and
-- the two texts that no run had named. Asked for: that one, the workflow and the film.
SELECT pg_temp.assert_eq('and all the others are counted as they are', pg_temp.of_the_eighth(), '3 7');
DELETE FROM auth.users WHERE id IN ('00000000-0000-4000-8000-000000079908', '00000000-0000-4000-8000-000000079909');

SELECT pg_temp.assert_eq('the runs a run names: each once, by itself or in a list, and nothing else that is said there',
  (SELECT string_agg(coalesce(right(n.run::text, 2), 'nothing'), ' ' ORDER BY n.run) FROM public.analytics_named_runs('{"a":{"jobId":"00000000-0000-4000-8000-000000000001","jobIds":["00000000-0000-4000-8000-000000000001","00000000-0000-4000-8000-000000000002","x",5,null]},"b":{"jobId":null},"c":"nothing","d":[1],"e":{"jobIds":"00000000-0000-4000-8000-000000000003"}}') AS n(run)), '01 02');
SELECT pg_temp.assert_eq('and none where it says nothing', (SELECT count(*)::text FROM (SELECT public.analytics_named_runs(NULL) UNION ALL SELECT public.analytics_named_runs('[]') UNION ALL SELECT public.analytics_named_runs('"x"')) n), '0');

-- ── The triggers ────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('each on its table, and no other of the customer numbers''',
  (SELECT string_agg(concat_ws(' ', t.tgrelid::regclass, t.tgname), ', ' ORDER BY t.tgname COLLATE "C") FROM pg_trigger t WHERE t.tgname LIKE 'trg\_analytics\_%' AND NOT t.tgisinternal),
  'profiles trg_analytics_clear_segment, profiles trg_analytics_drop_numbers_keys, llm_calls trg_analytics_keep_deleted_model_call, jobs trg_analytics_keep_deleted_run, copilot_turns trg_analytics_keep_deleted_turn, pipelines trg_analytics_keep_film_places, workflow_executions trg_analytics_keep_run_places, profiles trg_analytics_unname_deleted_runs');
SELECT pg_temp.assert_eq('for as long as a day is counted again, and a run''s own or a film''s for longer than that',
  (SELECT string_agg(concat_ws(' ', t.tgrelid::regclass, substring(pg_get_triggerdef(t.oid) FROM '''(\d+ days)''')), ', ' ORDER BY t.tgname COLLATE "C") FROM pg_trigger t
   WHERE t.tgname IN ('trg_analytics_keep_deleted_run', 'trg_analytics_keep_run_places', 'trg_analytics_keep_film_places')), 'jobs 35 days, pipelines 70 days, workflow_executions 70 days');

-- A key for an assistant goes with the role of whoever made it, and does not come back with it.
CREATE FUNCTION pg_temp.keys() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(concat_ws(' ', right(k.owner_id::text, 1), k.ends_with), ', ' ORDER BY k.ends_with), 'none') FROM public.numbers_keys k WHERE k.owner_id::text LIKE '00000000-0000-4000-8000-0000007960%'
$$;
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role)
  SELECT ('00000000-0000-4000-8000-00000079600' || n)::uuid, 'keys-' || n || '@af.test', '{}', 'authenticated', 'authenticated' FROM generate_series(1, 3) n;
CREATE FUNCTION pg_temp.is_now(p_n integer, p_role text) RETURNS void LANGUAGE sql AS $$ UPDATE public.profiles SET role = p_role WHERE id = ('00000000-0000-4000-8000-00000079600' || p_n)::uuid $$;
SELECT pg_temp.is_now(1, 'admin');
SELECT pg_temp.is_now(2, 'super_admin');
SELECT pg_temp.is_now(3, 'admin');
INSERT INTO public.numbers_keys (owner_id, key_hash, ends_with)
  SELECT ('00000000-0000-4000-8000-00000079600' || n)::uuid, md5(n || 'x') || md5(n || 'y'), 'key' || n FROM generate_series(1, 3) n;
UPDATE public.profiles SET full_name = 'Another name', role = role WHERE id::text LIKE '00000000-0000-4000-8000-0000007960%';
SELECT pg_temp.is_now(2, 'admin');
SELECT pg_temp.assert_eq('a key stays while whoever made it is an admin, of any kind', pg_temp.keys(), '1 key1, 2 key2, 3 key3');
SELECT pg_temp.is_now(1, 'user');
SELECT pg_temp.assert_eq('and goes when they are one no more, and nobody else''s with it', pg_temp.keys(), '2 key2, 3 key3');
SELECT pg_temp.is_now(1, 'admin');
SELECT pg_temp.assert_eq('it does not come back with the role', pg_temp.keys(), '2 key2, 3 key3');
SELECT pg_temp.is_now(1, 'user');
INSERT INTO public.numbers_keys (owner_id, key_hash, ends_with) VALUES ('00000000-0000-4000-8000-000000796001', md5('late') || md5('later'), 'late');
SELECT pg_temp.is_now(1, 'admin');
SELECT pg_temp.assert_eq('nor does one that was made as it went', pg_temp.keys(), '2 key2, 3 key3');
DELETE FROM public.profiles WHERE id = '00000000-0000-4000-8000-000000796003';
SELECT pg_temp.assert_eq('and it goes with the account', pg_temp.keys(), '2 key2');

-- A deleted account's days go with it, and what the mailing tool was told of it is taken back.
INSERT INTO public.customer_segments (user_id, sent) VALUES ('00000000-0000-4000-8000-000000079902', '{"customerStage":"active"}');
UPDATE public.profiles SET email = ' AF-B@af.test' WHERE id = '00000000-0000-4000-8000-000000079902';
DELETE FROM public.profiles WHERE id = '00000000-0000-4000-8000-000000079902';
SELECT pg_temp.assert_eq('a deleted account''s days go',
  (SELECT count(*)::text FROM public.customer_days WHERE user_id = '00000000-0000-4000-8000-000000079902'), '0');
SELECT pg_temp.assert_eq('the address of one that was told of waits to be cleared, and no other account''s does',
  (SELECT string_agg(c.email, ' ') FROM public.segment_clears c), 'af-b@af.test');
SELECT public.analytics_forget_old((now() AT TIME ZONE 'UTC')::date + 29);
SELECT pg_temp.assert_eq('for a month', (SELECT count(*)::text FROM public.segment_clears), '1');
SELECT public.analytics_forget_old((now() AT TIME ZONE 'UTC')::date + 32);
SELECT pg_temp.assert_eq('and no longer', (SELECT count(*)::text FROM public.segment_clears), '0');
SELECT pg_temp.assert_eq('and nobody signed in may read it',
  concat_ws(' ', has_table_privilege('authenticated', 'public.segment_clears', 'SELECT'), has_table_privilege('anon', 'public.segment_clears', 'SELECT')), 'f f');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
