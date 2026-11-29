-- jobs.llm_billing (migration 552) is SERVER-ONLY: the metered LLM billing
-- ledger carries the provider's dollar cost and the serving lanes. The job's
-- owner reads output_data through the API and must not read this: it never
-- rides in output_data, and no browser role may select either column (867).
-- Run against the migrated disposable database, never the shared cloud project.
\set ON_ERROR_STOP on
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role) VALUES
 ('00000000-0000-4000-8000-000000549101', 'ledger-owner@test.invalid', '{}', 'authenticated', 'authenticated');

SET LOCAL ROLE service_role;
INSERT INTO public.jobs (id, user_id, job_type, status, credits, output_data, llm_billing) VALUES
 ('f0000000-0000-4000-8000-000000549101', '00000000-0000-4000-8000-000000549101', 'llm-chat', 'completed', 27,
  '{"text":"the answer"}', '{"costUsd":0.048,"source":"kie-stated","calls":1,"lanes":["kie"]}');
DO $$ BEGIN
  -- The service role (settle, sweep, admin tooling) reads and writes it.
  IF (SELECT (llm_billing->>'calls')::int FROM public.jobs WHERE id = 'f0000000-0000-4000-8000-000000549101') IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'ASSERT FAIL: service role cannot read the ledger';
  END IF;
  BEGIN
    UPDATE public.jobs SET llm_billing = '[]' WHERE id = 'f0000000-0000-4000-8000-000000549101';
    RAISE EXCEPTION 'ASSERT FAIL: a non-object ledger was stored';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
RESET ROLE;

DO $$ BEGIN
  IF has_column_privilege('authenticated', 'public.jobs', 'llm_billing', 'SELECT') THEN
    RAISE EXCEPTION 'ASSERT FAIL: authenticated holds SELECT on jobs.llm_billing';
  END IF;
  IF has_column_privilege('anon', 'public.jobs', 'llm_billing', 'SELECT') THEN
    RAISE EXCEPTION 'ASSERT FAIL: anon holds SELECT on jobs.llm_billing';
  END IF;
  -- The columns browser roles read (867) are still readable: the revoke is that narrow.
  IF NOT (has_column_privilege('authenticated', 'public.jobs', 'id', 'SELECT')
          AND has_column_privilege('authenticated', 'public.jobs', 'user_id', 'SELECT')
          AND has_column_privilege('authenticated', 'public.jobs', 'status', 'SELECT')) THEN
    RAISE EXCEPTION 'ASSERT FAIL: a Realtime column (id, user_id, status) is no longer readable';
  END IF;
END $$;

-- The output the API hands the owner (read as the server reads it) carries no ledger.
SET LOCAL ROLE service_role;
DO $$
DECLARE v_out jsonb;
BEGIN
  SELECT output_data INTO v_out FROM public.jobs WHERE id = 'f0000000-0000-4000-8000-000000549101';
  IF v_out IS NULL OR v_out ? 'billing' OR v_out ? 'llm_billing' OR v_out::text LIKE '%costUsd%' THEN
    RAISE EXCEPTION 'ASSERT FAIL: the job''s output carries a ledger: %', v_out;
  END IF;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000549101","role":"authenticated"}';
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-000000549101';
DO $$
BEGIN
  -- The owner sees their own job (its status) ...
  IF (SELECT status FROM public.jobs WHERE id = 'f0000000-0000-4000-8000-000000549101') IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'ASSERT FAIL: the owner cannot see their own job';
  END IF;
  -- ... cannot select its output (the API serves it) ...
  BEGIN
    PERFORM output_data FROM public.jobs WHERE id = 'f0000000-0000-4000-8000-000000549101';
    RAISE EXCEPTION 'ASSERT FAIL: the owner selected jobs.output_data';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- ... and cannot select the ledger column itself, even on their own row.
  BEGIN
    PERFORM llm_billing FROM public.jobs WHERE id = 'f0000000-0000-4000-8000-000000549101';
    RAISE EXCEPTION 'ASSERT FAIL: the owner selected jobs.llm_billing';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'ALL BEHAVIOR ASSERTIONS PASSED'; END $$;
ROLLBACK;
