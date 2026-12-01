-- ============================================================================
-- Behavioral proof: the account funnel (migration 891).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000088901 upward).
--
-- What it pins, for the accounts that signed up in a range (internal ones left
-- out), counted within N days of signing up and ever:
--   the free credits - granted (the sign-up grant line), withheld, offer shown
--                      but not taken;
--   first generation - the first thing the account asked for itself, by 871's
--                      rule: a run of its own, a workflow run by hand or an
--                      app's, a film no workflow started, a deleted ask or run
--                      (a sub-step, a component's run, a scheduled run and a
--                      film a workflow started are not);
--   checkout          - a live checkout (a test-mode one is not counted; one
--                      from before the live mark is);
--   paid              - a payment, live or backfilled from the credit ledger;
--                      revenue counts only the payments the sources table
--                      counts (797), not a ledger backfill;
--   the product an account signed up on (its earliest non-default project);
--   the week of sign-up (Monday, Israel time), the weeks widened to whole ones;
--   the accounts whose window has not ended yet (unfinished);
--   from when each journey step is written at all;
--   a window of N times 24 hours, whatever the session's time zone;
--   no one in the range, and no list of internal accounts;
--   an account that signed up before the range is in no count;
--   and that nobody but the server may ask.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/funnel-accounts.behavior.sql mig-test:/tmp/t.sql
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

-- A: took the credits, opened a checkout, paid, all in its first days; its only run in them is a sub-step.
-- B: its credits were withheld; ran a generation on its first day; signed up the week after.
-- C: was shown the offer twice and did not take it; opened a test-mode checkout.
-- D: one of ours.
-- E: paid on its twelfth day, ran a generation on its tenth.
-- Z: signed up before the range, paid inside it.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000088901', 'fa-a@fa.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000088902', 'fa-b@fa.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000088903', 'fa-c@fa.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000088904', 'fa-d@fa.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000088905', 'fa-e@fa.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000088906', 'fa-z@fa.test', '{}', 'authenticated', 'authenticated');
UPDATE public.profiles SET created_at = '2026-11-03T12:00:00Z', role = 'user' WHERE id = '00000000-0000-4000-8000-000000088901';
UPDATE public.profiles SET created_at = '2026-11-10T12:00:00Z', free_grant_state = 'withheld' WHERE id = '00000000-0000-4000-8000-000000088902';
UPDATE public.profiles SET created_at = '2026-11-05T12:00:00Z', welcome_offer_shown_count = 2 WHERE id = '00000000-0000-4000-8000-000000088903';
UPDATE public.profiles SET created_at = '2026-11-06T12:00:00Z', role = 'admin' WHERE id = '00000000-0000-4000-8000-000000088904';
UPDATE public.profiles SET created_at = '2026-11-04T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000088905';
UPDATE public.profiles SET created_at = '2026-10-20T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000088906';

-- Their earliest non-default projects: A on recast, C on the app itself; the others have none.
INSERT INTO public.projects (user_id, name, is_default, app_slug, created_at) VALUES
  ('00000000-0000-4000-8000-000000088901', 'fa first', false, 'recast', '2026-11-03T12:05:00Z'),
  ('00000000-0000-4000-8000-000000088901', 'fa later', false, 'studio', '2026-11-04T12:05:00Z'),
  ('00000000-0000-4000-8000-000000088901', 'fa default', true, NULL, '2026-11-03T12:00:01Z'),
  ('00000000-0000-4000-8000-000000088903', 'fa native', false, NULL, '2026-11-05T12:05:00Z');

INSERT INTO public.credit_transactions (user_id, amount, credit_type, source, balance_after, created_at) VALUES
  ('00000000-0000-4000-8000-000000088901', 300, 'topup', 'signup_grant', 300, '2026-11-04T12:00:00Z'),
  ('00000000-0000-4000-8000-000000088904', 300, 'topup', 'signup_grant', 300, '2026-11-06T13:00:00Z');

INSERT INTO public.journey_events (user_id, at, name, props, once_key) VALUES
  ('00000000-0000-4000-8000-000000088901', '2026-11-05T12:00:00Z', 'checkout_started', '{"livemode":true}', 'fa:checkout:a'),
  ('00000000-0000-4000-8000-000000088901', '2026-11-06T12:00:00Z', 'paid', '{"amount":29,"currency":"usd"}', 'paid:fa_pi_a'),
  -- A payment backfilled from the credit ledger: a paid step, but no revenue of its own.
  ('00000000-0000-4000-8000-000000088901', '2026-11-06T12:00:01Z', 'paid', '{"amount":100,"currency":"usd","backfilled":true}', 'paid:ledger:fa-a'),
  ('00000000-0000-4000-8000-000000088903', '2026-11-06T12:00:00Z', 'checkout_started', '{"livemode":false}', 'fa:checkout:c'),
  ('00000000-0000-4000-8000-000000088904', '2026-11-07T12:00:00Z', 'checkout_started', '{}', 'fa:checkout:d'),
  ('00000000-0000-4000-8000-000000088904', '2026-11-07T13:00:00Z', 'paid', '{"amount":500,"currency":"usd"}', 'paid:fa_pi_d'),
  ('00000000-0000-4000-8000-000000088905', '2026-11-16T12:00:00Z', 'paid', '{"amount":49,"currency":"eur"}', 'paid:fa_pi_e'),
  ('00000000-0000-4000-8000-000000088906', '2026-11-05T12:00:00Z', 'paid', '{"amount":900,"currency":"usd"}', 'paid:fa_pi_z');

-- A's sub-step on its first day: A did not ask for it. The run it belongs to was asked for on day nine.
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, started_at, provider_kind, parent_job_id, input_data) VALUES
  ('00000000-0000-4000-8000-000000088911', '00000000-0000-4000-8000-000000088901', 'completed', 'generate-image', '2026-11-12T12:00:00Z', '2026-11-12T12:00:01Z', 'kie-standard', NULL, '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000088912', '00000000-0000-4000-8000-000000088901', 'completed', 'generate-image', '2026-11-04T12:00:00Z', '2026-11-04T12:00:01Z', 'kie-standard', '00000000-0000-4000-8000-000000088911', '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000088913', '00000000-0000-4000-8000-000000088902', 'completed', 'generate-image', '2026-11-11T12:00:00Z', '2026-11-11T12:00:01Z', 'kie-standard', NULL, '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000088914', '00000000-0000-4000-8000-000000088905', 'completed', 'generate-image', '2026-11-14T12:00:00Z', '2026-11-14T12:00:01Z', 'kie-standard', NULL, '{"type":"generate-image"}');

CREATE FUNCTION pg_temp.f(p_product text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.funnel_accounts('2026-11-02T00:00:00Z', '2026-11-16T00:00:00Z', 7, ARRAY['00000000-0000-4000-8000-000000088904']::uuid[], p_product)
$$;

CREATE FUNCTION pg_temp.steps(p jsonb) RETURNS text
LANGUAGE sql AS $$
  SELECT concat_ws(' ', p ->> 'credits_granted', p ->> 'credits_withheld', p ->> 'offer_not_taken', p ->> 'first_generation',
                   p ->> 'pricing_opened', p ->> 'checkout_started', p ->> 'paid')
$$;

-- ── Within seven days ───────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('signed up: the four of the range, not ours, not one from before', pg_temp.f() ->> 'signed_up', '4');
SELECT pg_temp.assert_eq('granted, withheld, not taken, first generation, pricing, checkout, paid',
  pg_temp.steps(pg_temp.f()), '1 1 1 1 0 1 1');
SELECT pg_temp.assert_eq('a test-mode checkout and a sub-step count for nothing',
  concat_ws(' ', pg_temp.f() ->> 'checkout_started', pg_temp.f() ->> 'first_generation'), '1 1');
SELECT pg_temp.assert_eq('revenue: the live payments of the window only, not the ledger backfill, not from before the range',
  (pg_temp.f() -> 'revenue')::text, '[{"amount": 29, "currency": "usd"}]');

-- ── Ever ────────────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('ever: the same, and A''s run on day nine, E''s run on day ten and payment on day twelve',
  pg_temp.steps(pg_temp.f() -> 'ever'), '1 1 1 3 0 1 2');
SELECT pg_temp.assert_eq('ever has no signed_up of its own', coalesce(pg_temp.f() #>> '{ever,signed_up}', 'none'), 'none');

-- F: its only payment is one backfilled from the credit ledger: it paid, but adds no revenue.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000088907', 'fa-f@fa.test', '{}', 'authenticated', 'authenticated');
UPDATE public.profiles SET created_at = '2026-11-07T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000088907';
INSERT INTO public.journey_events (user_id, at, name, props, once_key) VALUES
  ('00000000-0000-4000-8000-000000088907', '2026-11-08T12:00:00Z', 'paid', '{"amount":70,"currency":"usd","backfilled":true}', 'paid:ledger:fa-f');
SELECT pg_temp.assert_eq('a payment backfilled from the ledger is a payment, with no revenue of its own',
  concat_ws(' ', pg_temp.f() ->> 'signed_up', pg_temp.f() ->> 'paid', pg_temp.f() #>> '{ever,paid}', (pg_temp.f() -> 'revenue')::text),
  '5 2 3 [{"amount": 29, "currency": "usd"}]');
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000000088907';

-- ── By product ──────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('the products of the range: the earliest non-default project, the app for one without a slug',
  (pg_temp.f() -> 'products')::text, '["app", "recast", "unknown"]');
SELECT pg_temp.assert_eq('only who signed up on recast',
  concat_ws(' ', pg_temp.f('recast') ->> 'signed_up', pg_temp.f('recast') ->> 'paid', pg_temp.f('app') ->> 'signed_up', pg_temp.f('unknown') ->> 'signed_up'), '1 1 1 2');
SELECT pg_temp.assert_eq('the products stay the whole range''s under a filter',
  (pg_temp.f('recast') -> 'products')::text, '["app", "recast", "unknown"]');

-- ── A shorter window ────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('within one day: A''s grant on its first day is not inside it',
  (public.funnel_accounts('2026-11-02T00:00:00Z', '2026-11-16T00:00:00Z', 1, ARRAY['00000000-0000-4000-8000-000000088904']::uuid[]) ->> 'credits_granted'), '0');

-- ── By week ─────────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('each sign-up week, Monday in Israel time: week, signed up, granted, first generation, checkout, paid',
  (SELECT string_agg(concat_ws(' ', w ->> 'week', w ->> 'signed_up', w ->> 'credits_granted', w ->> 'first_generation', w ->> 'checkout_started', w ->> 'paid'), ' | ' ORDER BY w ->> 'week')
   FROM jsonb_array_elements(public.funnel_account_weeks('2026-11-02T00:00:00Z', '2026-11-16T00:00:00Z', 7, ARRAY['00000000-0000-4000-8000-000000088904']::uuid[])) w),
  '2026-11-02 3 1 0 1 1 | 2026-11-09 1 0 1 0 0');
-- A range from a Wednesday still gives that whole week: A (Tuesday) is in its row, not in the funnel.
SELECT pg_temp.assert_eq('whole weeks: a range from a Wednesday counts that week''s Monday and Tuesday sign-ups',
  concat_ws(' | ',
    public.funnel_accounts('2026-11-04T00:00:00Z', '2026-11-16T00:00:00Z', 7, ARRAY['00000000-0000-4000-8000-000000088904']::uuid[]) ->> 'signed_up',
    (SELECT string_agg(concat_ws(' ', w ->> 'week', w ->> 'signed_up'), ' | ' ORDER BY w ->> 'week')
     FROM jsonb_array_elements(public.funnel_account_weeks('2026-11-04T00:00:00Z', '2026-11-16T00:00:00Z', 7, ARRAY['00000000-0000-4000-8000-000000088904']::uuid[])) w)),
  '3 | 2026-11-02 3 | 2026-11-09 1');
-- A range that ends at midnight on a Monday in Israel ends there: no empty week after it.
SELECT pg_temp.assert_eq('whole weeks: a range ending on a Monday in Israel adds no week',
  (SELECT string_agg(concat_ws(' ', w ->> 'week', w ->> 'signed_up'), ' | ' ORDER BY w ->> 'week')
   FROM jsonb_array_elements(public.funnel_account_weeks('2026-11-04T00:00:00Z', '2026-11-08T22:00:00Z', 7, ARRAY['00000000-0000-4000-8000-000000088904']::uuid[])) w),
  '2026-11-02 3');

-- Sunday 22:30 UTC is already Monday in Israel.
UPDATE public.profiles SET created_at = '2026-11-08T22:30:00Z' WHERE id = '00000000-0000-4000-8000-000000088903';
SELECT pg_temp.assert_eq('the week turns at midnight in Israel, not in UTC',
  (SELECT string_agg(concat_ws(' ', w ->> 'week', w ->> 'signed_up'), ' | ' ORDER BY w ->> 'week')
   FROM jsonb_array_elements(public.funnel_account_weeks('2026-11-02T00:00:00Z', '2026-11-16T00:00:00Z', 7, ARRAY['00000000-0000-4000-8000-000000088904']::uuid[])) w),
  '2026-11-02 2 | 2026-11-09 2');

-- ── A checkout from before the live mark ────────────────────────────────────
-- A row written before checkouts carried livemode has none: it is counted.
INSERT INTO public.journey_events (user_id, at, name, props, once_key) VALUES
  ('00000000-0000-4000-8000-000000088902', '2026-11-11T12:00:00Z', 'checkout_started', '{}', 'fa:checkout:b');
SELECT pg_temp.assert_eq('a checkout with no live mark is counted',
  concat_ws(' ', pg_temp.f() ->> 'checkout_started', pg_temp.f() #>> '{ever,checkout_started}'), '2 2');
DELETE FROM public.journey_events WHERE once_key = 'fa:checkout:b';

-- ── A run whose job was deleted ─────────────────────────────────────────────
-- C (signed up late on 8 November) asked for a run the next day and the job was deleted since: it was still asked for.
INSERT INTO public.analytics_deleted_runs (user_id, created_at, status, job_type, is_result, asked, lane, kind, model)
VALUES ('00000000-0000-4000-8000-000000088903', '2026-11-09T12:00:00Z', 'completed', 'generate-image', true, true, 'provider', 'generate-image', 'flux');
SELECT pg_temp.assert_eq('a deleted run that was asked for is a first generation',
  concat_ws(' ', pg_temp.f() ->> 'first_generation', pg_temp.f() #>> '{ever,first_generation}'), '2 4');
DELETE FROM public.analytics_deleted_runs WHERE user_id = '00000000-0000-4000-8000-000000088903';

-- ── The window is N times 24 hours ──────────────────────────────────────────
-- Israel's clocks went back on 25 October 2026. Z signed up on the 20th at noon UTC: its seven
-- days end on the 27th at noon UTC, not an hour later as seven calendar days in Israel would.
SET LOCAL TIME ZONE 'Asia/Jerusalem';
INSERT INTO public.journey_events (user_id, at, name, props, once_key) VALUES
  ('00000000-0000-4000-8000-000000088906', '2026-10-27T12:30:00Z', 'checkout_started', '{"livemode":true}', 'fa:checkout:z');
SELECT pg_temp.assert_eq('a clock change does not stretch the window',
  concat_ws(' ', (public.funnel_accounts('2026-10-19T00:00:00Z', '2026-10-21T00:00:00Z', 7) ->> 'checkout_started'),
                 (public.funnel_accounts('2026-10-19T00:00:00Z', '2026-10-21T00:00:00Z', 7) #>> '{ever,checkout_started}')), '0 1');
DELETE FROM public.journey_events WHERE once_key = 'fa:checkout:z';
SET LOCAL TIME ZONE 'UTC';

-- ── What counts as a first generation (871's asked) ─────────────────────────
-- W signed up on 3 November. Its own run on day five; on day one a component's run and a scheduled
-- one, and a film a workflow started: none of those three was asked for by W.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000088908', 'fa-w@fa.test', '{}', 'authenticated', 'authenticated');
UPDATE public.profiles SET created_at = '2026-11-03T00:00:00Z' WHERE id = '00000000-0000-4000-8000-000000088908';
INSERT INTO public.jobs (id, user_id, status, job_type, created_at, started_at, provider_kind, input_data) VALUES
  ('00000000-0000-4000-8000-000000088921', '00000000-0000-4000-8000-000000088908', 'completed', 'generate-image', '2026-11-08T00:00:00Z', '2026-11-08T00:00:01Z', 'kie-standard', '{"type":"generate-image"}');
INSERT INTO public.workflow_executions (id, user_id, inline_graph, trigger_type, is_component_execution, created_at) VALUES
  ('00000000-0000-4000-8000-000000088931', '00000000-0000-4000-8000-000000088908', '{}', 'manual', true, '2026-11-03T06:00:00Z'),
  ('00000000-0000-4000-8000-000000088932', '00000000-0000-4000-8000-000000088908', '{}', 'schedule', false, '2026-11-03T07:00:00Z');
INSERT INTO public.pipelines (user_id, root_node_id, pipeline_type, activation_mode, mode, input_prompt, target_duration_seconds, format, workflow_execution_id, created_at) VALUES
  ('00000000-0000-4000-8000-000000088908', 'fa-root', 'story_to_video', 'programmatic', 'auto', 'fa', 30, 'reel', '00000000-0000-4000-8000-000000088932', '2026-11-03T08:00:00Z');

CREATE FUNCTION pg_temp.w_generated() RETURNS text
LANGUAGE sql AS $$
  SELECT to_char(f.generated_at AT TIME ZONE 'UTC', 'MM-DD HH24:MI')
  FROM public.funnel_account_facts('2026-11-02T00:00:00Z', '2026-11-16T00:00:00Z', 7) f
  WHERE f.user_id = '00000000-0000-4000-8000-000000088908'
$$;

SELECT pg_temp.assert_eq('a component run, a scheduled run and a film a workflow started are not a first generation',
  pg_temp.w_generated(), '11-08 00:00');
INSERT INTO public.workflow_executions (id, user_id, inline_graph, trigger_type, is_component_execution, created_at) VALUES
  ('00000000-0000-4000-8000-000000088933', '00000000-0000-4000-8000-000000088908', '{}', 'app_run', false, '2026-11-06T00:00:00Z');
SELECT pg_temp.assert_eq('an app run counts as a first generation', pg_temp.w_generated(), '11-06 00:00');
INSERT INTO public.workflow_executions (id, user_id, inline_graph, trigger_type, is_component_execution, created_at) VALUES
  ('00000000-0000-4000-8000-000000088934', '00000000-0000-4000-8000-000000088908', '{}', 'manual', NULL, '2026-11-05T00:00:00Z');
SELECT pg_temp.assert_eq('a workflow run by hand counts as a first generation', pg_temp.w_generated(), '11-05 00:00');
INSERT INTO public.pipelines (user_id, root_node_id, pipeline_type, activation_mode, mode, input_prompt, target_duration_seconds, format, created_at) VALUES
  ('00000000-0000-4000-8000-000000088908', 'fa-root', 'story_to_video', 'interactive', 'guided', 'fa', 30, 'reel', '2026-11-04T00:00:00Z');
SELECT pg_temp.assert_eq('a film no workflow started counts as a first generation', pg_temp.w_generated(), '11-04 00:00');
INSERT INTO public.analytics_deleted_asks (user_id, asked_at) VALUES ('00000000-0000-4000-8000-000000088908', '2026-11-03T12:00:00Z');
SELECT pg_temp.assert_eq('a deleted ask counts as a first generation', pg_temp.w_generated(), '11-03 12:00');
INSERT INTO public.analytics_deleted_runs (user_id, created_at, status, job_type, is_result, asked, lane, kind, model) VALUES
  ('00000000-0000-4000-8000-000000088908', '2026-11-03T02:00:00Z', 'completed', 'generate-image', true, false, 'provider', 'generate-image', 'flux'),
  ('00000000-0000-4000-8000-000000088908', '2026-11-03T03:00:00Z', 'completed', 'generate-image', true, true, 'provider', 'generate-image', 'flux');
SELECT pg_temp.assert_eq('a deleted run counts only when it was asked for', pg_temp.w_generated(), '11-03 03:00');
DELETE FROM public.analytics_deleted_runs WHERE user_id = '00000000-0000-4000-8000-000000088908';
DELETE FROM public.analytics_deleted_asks WHERE user_id = '00000000-0000-4000-8000-000000088908';
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000000088908';

-- ── Accounts whose window has not ended ─────────────────────────────────────
-- V signed up two days ago: its seven days are not over, so its steps can still grow.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000088909', 'fa-v@fa.test', '{}', 'authenticated', 'authenticated');
UPDATE public.profiles SET created_at = now() - interval '2 days' WHERE id = '00000000-0000-4000-8000-000000088909';
SELECT pg_temp.assert_eq('unfinished: the accounts whose window has not ended, none in a range long past',
  concat_ws(' ',
    public.funnel_accounts(now() - interval '3 days', now(), 7) ->> 'signed_up',
    public.funnel_accounts(now() - interval '3 days', now(), 7) ->> 'unfinished',
    public.funnel_accounts(now() - interval '3 days', now(), 1) ->> 'unfinished',
    pg_temp.f() ->> 'unfinished'), '1 1 0 0');
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000000088909';

-- ── From when each journey step is written ──────────────────────────────────
-- The first row of each kind, whoever wrote it; revenue from the first live payment (not a ledger backfill).
-- No 'pricing_opened' row can be written yet (journey_events_name_check), so it has no date.
DELETE FROM public.journey_events
WHERE name IN ('pricing_opened', 'checkout_started', 'paid')
  AND (user_id IS NULL OR user_id::text NOT LIKE '00000000-0000-4000-8000-0000000889%');
INSERT INTO public.journey_events (user_id, at, name, props, once_key) VALUES
  ('00000000-0000-4000-8000-000000088901', '2026-10-01T12:00:00Z', 'paid', '{"amount":100,"currency":"usd","backfilled":true}', 'paid:ledger:fa-early');
SELECT pg_temp.assert_eq('since: no pricing step yet, the first checkout, the first payment of any kind, the first live payment',
  (SELECT concat_ws(' ', coalesce(s ->> 'pricing_opened', 'none'),
     to_char((s ->> 'checkout_started')::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'),
     to_char((s ->> 'paid')::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'),
     to_char((s ->> 'revenue')::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'))
   FROM public.funnel_steps_since() s),
  'none 2026-11-05 12:00 2026-10-01 12:00 2026-11-05 12:00');
DELETE FROM public.journey_events WHERE once_key = 'paid:ledger:fa-early';

-- ── No one, and no list of ours ─────────────────────────────────────────────
SELECT pg_temp.assert_eq('a range nobody signed up in: every count 0, no revenue, no products, no weeks',
  concat_ws(' | ', public.funnel_accounts('2001-01-01T00:00:00Z', '2001-02-01T00:00:00Z', 7)::text,
                   public.funnel_account_weeks('2001-01-01T00:00:00Z', '2001-02-01T00:00:00Z', 7)::text),
  '{"ever": {"paid": 0, "pricing_opened": 0, "credits_granted": 0, "offer_not_taken": 0, "checkout_started": 0, "credits_withheld": 0, "first_generation": 0}, "paid": 0, "revenue": [], "products": [], "signed_up": 0, "unfinished": 0, "pricing_opened": 0, "credits_granted": 0, "offer_not_taken": 0, "checkout_started": 0, "credits_withheld": 0, "first_generation": 0} | []');
-- D, ours, is counted in both: nothing says it is ours.
SELECT pg_temp.assert_eq('no list of our accounts is an empty one',
  concat_ws(' ', public.funnel_accounts('2026-11-02T00:00:00Z', '2026-11-16T00:00:00Z', 7, NULL) ->> 'signed_up',
                 public.funnel_accounts('2026-11-02T00:00:00Z', '2026-11-16T00:00:00Z', 7, '{}') ->> 'signed_up',
                 (SELECT sum((w ->> 'signed_up')::int) FROM jsonb_array_elements(public.funnel_account_weeks('2026-11-02T00:00:00Z', '2026-11-16T00:00:00Z', 7, NULL)) w)), '5 5 5');

-- ── Who may ─────────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('nobody but the server may ask',
  (SELECT concat_ws(' ',
     has_function_privilege('authenticated', 'public.funnel_accounts(timestamptz,timestamptz,integer,uuid[],text)', 'EXECUTE'),
     has_function_privilege('anon', 'public.funnel_accounts(timestamptz,timestamptz,integer,uuid[],text)', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.funnel_account_weeks(timestamptz,timestamptz,integer,uuid[])', 'EXECUTE'),
     has_function_privilege('anon', 'public.funnel_account_weeks(timestamptz,timestamptz,integer,uuid[])', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.funnel_account_facts(timestamptz,timestamptz,integer,uuid[])', 'EXECUTE'),
     has_function_privilege('service_role', 'public.funnel_accounts(timestamptz,timestamptz,integer,uuid[],text)', 'EXECUTE'),
     has_function_privilege('service_role', 'public.funnel_account_weeks(timestamptz,timestamptz,integer,uuid[])', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.funnel_steps_since()', 'EXECUTE'),
     has_function_privilege('anon', 'public.funnel_steps_since()', 'EXECUTE'),
     has_function_privilege('service_role', 'public.funnel_steps_since()', 'EXECUTE'))), 'f f f f f t t f f t');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
