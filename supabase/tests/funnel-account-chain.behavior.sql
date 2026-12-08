-- ============================================================================
-- Behavioral proof: the account funnel as one chain (migration 911).
--
-- Runs AFTER the whole migration chain, as `postgres`, in a transaction that
-- rolls back. Its own uuid range (...-000000091101 upward).
--
-- What it pins, for the accounts that signed up in a range:
--   the chain          - each step is the first of its kind at or after the step
--                        before it: credits, then a generation, then the
--                        pricing, then a live checkout, then a payment;
--   a step out of order - the pricing opened before anything was made does not
--                        carry the account on, and a second look after does;
--   a generation before the grant - the first one after the grant is found;
--   an account with no grant is in no step of the chain, whatever it did;
--   the window          - a step after N days is in `chain_ever` only;
--   each step on its own (`own`) stays 891's reading;
--   as of an earlier moment - only the accounts and the steps of by then;
--   one rule for a first generation: funnel_first_asked() from sign-up is
--                        funnel_account_facts().generated_at for every account;
--   and that nobody but the server may ask.
--
-- Run locally (throwaway container, same image as CI):
--   docker run -d --rm --name mig-test -e POSTGRES_PASSWORD=postgres -p 5433:5432 supabase/postgres:15.8.1.085
--   DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres node backend/scripts/run-migrations.mjs
--   docker cp supabase/tests/funnel-account-chain.behavior.sql mig-test:/tmp/t.sql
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

-- A: the whole way, in order.
-- B: opened the pricing before it made anything and never again; then a checkout and a payment.
-- C: opened the pricing before it made anything, and again after.
-- D: made something before its grant, and again after it.
-- E: no grant; ran a workflow by hand and paid.
-- F: took the credits; started a film on its ninth day.
INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
  ('00000000-0000-4000-8000-000000091101', 'fc-a@fc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000091102', 'fc-b@fc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000091103', 'fc-c@fc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000091104', 'fc-d@fc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000091105', 'fc-e@fc.test', '{}', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000091106', 'fc-f@fc.test', '{}', 'authenticated', 'authenticated');
UPDATE public.profiles SET created_at = '2024-03-05T12:00:00Z' WHERE id = '00000000-0000-4000-8000-000000091101';
UPDATE public.profiles SET created_at = '2024-03-06T08:00:00Z' WHERE id = '00000000-0000-4000-8000-000000091102';
UPDATE public.profiles SET created_at = '2024-03-07T08:00:00Z' WHERE id = '00000000-0000-4000-8000-000000091103';
UPDATE public.profiles SET created_at = '2024-03-08T08:00:00Z' WHERE id = '00000000-0000-4000-8000-000000091104';
UPDATE public.profiles SET created_at = '2024-03-09T08:00:00Z' WHERE id = '00000000-0000-4000-8000-000000091105';
UPDATE public.profiles SET created_at = '2024-03-10T08:00:00Z' WHERE id = '00000000-0000-4000-8000-000000091106';

INSERT INTO public.credit_transactions (user_id, amount, credit_type, source, balance_after, created_at) VALUES
  ('00000000-0000-4000-8000-000000091101', 300, 'topup', 'signup_grant', 300, '2024-03-05T13:00:00Z'),
  ('00000000-0000-4000-8000-000000091102', 300, 'topup', 'signup_grant', 300, '2024-03-06T09:00:00Z'),
  ('00000000-0000-4000-8000-000000091103', 300, 'topup', 'signup_grant', 300, '2024-03-07T09:00:00Z'),
  ('00000000-0000-4000-8000-000000091104', 300, 'topup', 'signup_grant', 300, '2024-03-08T10:00:00Z'),
  ('00000000-0000-4000-8000-000000091106', 300, 'topup', 'signup_grant', 300, '2024-03-10T09:00:00Z');

INSERT INTO public.jobs (id, user_id, status, job_type, created_at, started_at, provider_kind, parent_job_id, input_data) VALUES
  ('00000000-0000-4000-8000-000000091111', '00000000-0000-4000-8000-000000091101', 'completed', 'generate-image', '2024-03-05T14:00:00Z', '2024-03-05T14:00:01Z', 'kie-standard', NULL, '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000091112', '00000000-0000-4000-8000-000000091102', 'completed', 'generate-image', '2024-03-06T11:00:00Z', '2024-03-06T11:00:01Z', 'kie-standard', NULL, '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000091113', '00000000-0000-4000-8000-000000091103', 'completed', 'generate-image', '2024-03-07T10:00:00Z', '2024-03-07T10:00:01Z', 'kie-standard', NULL, '{"type":"generate-image"}'),
  -- D: one before its grant (10:00), one after.
  ('00000000-0000-4000-8000-000000091114', '00000000-0000-4000-8000-000000091104', 'completed', 'generate-image', '2024-03-08T09:00:00Z', '2024-03-08T09:00:01Z', 'kie-standard', NULL, '{"type":"generate-image"}'),
  ('00000000-0000-4000-8000-000000091115', '00000000-0000-4000-8000-000000091104', 'completed', 'generate-image', '2024-03-08T11:00:00Z', '2024-03-08T11:00:01Z', 'kie-standard', NULL, '{"type":"generate-image"}');
INSERT INTO public.workflow_executions (id, user_id, inline_graph, trigger_type, is_component_execution, created_at) VALUES
  ('00000000-0000-4000-8000-000000091121', '00000000-0000-4000-8000-000000091105', '{}', 'manual', NULL, '2024-03-09T09:00:00Z');
INSERT INTO public.pipelines (user_id, root_node_id, pipeline_type, activation_mode, mode, input_prompt, target_duration_seconds, format, created_at) VALUES
  ('00000000-0000-4000-8000-000000091106', 'fc-root', 'story_to_video', 'interactive', 'guided', 'fc', 30, 'reel', '2024-03-19T10:00:00Z');

INSERT INTO public.journey_events (user_id, at, name, props, once_key) VALUES
  ('00000000-0000-4000-8000-000000091101', '2024-03-05T15:00:00Z', 'pricing_opened', '{}', 'fc:pricing:a'),
  ('00000000-0000-4000-8000-000000091101', '2024-03-06T10:00:00Z', 'checkout_started', '{"livemode":true}', 'fc:checkout:a'),
  ('00000000-0000-4000-8000-000000091101', '2024-03-06T12:00:00Z', 'paid', '{"amount":29,"currency":"usd"}', 'paid:fc_pi_a'),
  ('00000000-0000-4000-8000-000000091102', '2024-03-06T10:00:00Z', 'pricing_opened', '{}', 'fc:pricing:b'),
  ('00000000-0000-4000-8000-000000091102', '2024-03-06T12:00:00Z', 'checkout_started', '{"livemode":true}', 'fc:checkout:b'),
  ('00000000-0000-4000-8000-000000091102', '2024-03-06T13:00:00Z', 'paid', '{"amount":29,"currency":"usd"}', 'paid:fc_pi_b'),
  ('00000000-0000-4000-8000-000000091103', '2024-03-07T09:30:00Z', 'pricing_opened', '{}', 'fc:pricing:c1'),
  ('00000000-0000-4000-8000-000000091103', '2024-03-07T11:00:00Z', 'pricing_opened', '{}', 'fc:pricing:c2'),
  ('00000000-0000-4000-8000-000000091105', '2024-03-09T10:00:00Z', 'paid', '{"amount":29,"currency":"usd"}', 'paid:fc_pi_e');

CREATE FUNCTION pg_temp.c(p_as_of timestamptz DEFAULT NULL, p_days integer DEFAULT 7) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.funnel_account_chain('2024-03-04T00:00:00Z', '2024-03-18T00:00:00Z', p_days, '{}', NULL, p_as_of)
$$;

CREATE FUNCTION pg_temp.steps(p jsonb) RETURNS text
LANGUAGE sql AS $$
  SELECT concat_ws(' ', p ->> 'credits_granted', p ->> 'first_generation', p ->> 'pricing_opened', p ->> 'checkout_started', p ->> 'paid')
$$;

-- ── The chain ───────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('signed up: the six', pg_temp.c() ->> 'signed_up', '6');
SELECT pg_temp.assert_eq('in order: credits, then a generation (D by its second, not E without a grant, not F on day nine), then the pricing (C by its second look, not B before it made anything), then checkout, then paid',
  pg_temp.steps(pg_temp.c() -> 'chain'), '5 4 2 1 1');
SELECT pg_temp.assert_eq('ever: F''s film on its ninth day',
  pg_temp.steps(pg_temp.c() -> 'chain_ever'), '5 5 2 1 1');
SELECT pg_temp.assert_eq('each step on its own: B''s pricing, checkout and payment, E''s generation and payment',
  pg_temp.steps(pg_temp.c() -> 'own'), '5 5 3 2 3');
SELECT pg_temp.assert_eq('each step on its own is what funnel_accounts() answers',
  pg_temp.steps(pg_temp.c() -> 'own'),
  pg_temp.steps(public.funnel_accounts('2024-03-04T00:00:00Z', '2024-03-18T00:00:00Z', 7)));
SELECT pg_temp.assert_eq('a range long past has no account still in its window', pg_temp.c() ->> 'unfinished', '0');

-- ── A shorter window ────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('within one day: A''s payment, 24 hours to the minute after it signed up, is outside it',
  pg_temp.steps(pg_temp.c(NULL, 1) -> 'chain'), '5 4 2 1 0');

-- ── As of an earlier moment ─────────────────────────────────────────────────
-- 6 March 11:30: only A and B had signed up; A had opened its checkout and not paid; B had made
-- something and had opened the pricing only before that.
SELECT pg_temp.assert_eq('as of then: the accounts of by then, the steps of by then, both still in their window',
  concat_ws(' | ', pg_temp.c('2024-03-06T11:30:00Z') ->> 'signed_up',
                   pg_temp.steps(pg_temp.c('2024-03-06T11:30:00Z') -> 'chain'),
                   pg_temp.steps(pg_temp.c('2024-03-06T11:30:00Z') -> 'chain_ever'),
                   pg_temp.steps(pg_temp.c('2024-03-06T11:30:00Z') -> 'own'),
                   pg_temp.c('2024-03-06T11:30:00Z') ->> 'unfinished'),
  '2 | 2 2 1 1 0 | 2 2 1 1 0 | 2 2 2 1 0 | 2');
SELECT pg_temp.assert_eq('as of a moment after everything is as of now',
  pg_temp.c('2025-01-01T00:00:00Z')::text, pg_temp.c()::text);

-- ── By product, and ours ────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('an account of ours is left out, and a product nobody signed up on has no one',
  concat_ws(' ',
    public.funnel_account_chain('2024-03-04T00:00:00Z', '2024-03-18T00:00:00Z', 7, ARRAY['00000000-0000-4000-8000-000000091101']::uuid[]) ->> 'signed_up',
    public.funnel_account_chain('2024-03-04T00:00:00Z', '2024-03-18T00:00:00Z', 7, '{}', 'recast') ->> 'signed_up',
    public.funnel_account_chain('2024-03-04T00:00:00Z', '2024-03-18T00:00:00Z', 7, NULL, 'unknown') ->> 'signed_up'), '5 0 6');

-- ── One rule for a first generation ─────────────────────────────────────────
SELECT pg_temp.assert_eq('from sign-up, funnel_first_asked() is funnel_account_facts().generated_at for every account',
  (SELECT concat_ws(' ', count(*), count(*) FILTER (WHERE f.generated_at IS NOT NULL),
                    count(*) FILTER (WHERE public.funnel_first_asked(f.user_id, f.created_at) IS DISTINCT FROM f.generated_at))
   FROM public.funnel_account_facts('2024-03-04T00:00:00Z', '2024-03-18T00:00:00Z', 7) f), '6 6 0');
SELECT pg_temp.assert_eq('after the grant: D''s second run',
  to_char(public.funnel_first_asked('00000000-0000-4000-8000-000000091104', '2024-03-08T10:00:00Z') AT TIME ZONE 'UTC', 'MM-DD HH24:MI'), '03-08 11:00');

-- ── No one ──────────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('a range nobody signed up in: every count 0',
  public.funnel_account_chain('2001-01-01T00:00:00Z', '2001-02-01T00:00:00Z', 7)::text,
  '{"own": {"paid": 0, "pricing_opened": 0, "credits_granted": 0, "checkout_started": 0, "first_generation": 0}, "chain": {"paid": 0, "pricing_opened": 0, "credits_granted": 0, "checkout_started": 0, "first_generation": 0}, "signed_up": 0, "chain_ever": {"paid": 0, "pricing_opened": 0, "credits_granted": 0, "checkout_started": 0, "first_generation": 0}, "unfinished": 0}');

-- ── Who may ─────────────────────────────────────────────────────────────────
SELECT pg_temp.assert_eq('nobody but the server may ask',
  (SELECT concat_ws(' ',
     has_function_privilege('authenticated', 'public.funnel_account_chain(timestamptz,timestamptz,integer,uuid[],text,timestamptz)', 'EXECUTE'),
     has_function_privilege('anon', 'public.funnel_account_chain(timestamptz,timestamptz,integer,uuid[],text,timestamptz)', 'EXECUTE'),
     has_function_privilege('service_role', 'public.funnel_account_chain(timestamptz,timestamptz,integer,uuid[],text,timestamptz)', 'EXECUTE'),
     has_function_privilege('authenticated', 'public.funnel_first_asked(uuid,timestamptz)', 'EXECUTE'),
     has_function_privilege('anon', 'public.funnel_first_asked(uuid,timestamptz)', 'EXECUTE'),
     has_function_privilege('service_role', 'public.funnel_first_asked(uuid,timestamptz)', 'EXECUTE'))), 'f f t f f t');

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
